/**
 * 完赛成绩业务服务：列表、详情、新增、修改、删除、恢复、历史。
 *
 * 页面只调用这里，所有数据库访问都经过 Repository（不拼 SQL、不建连接）。
 */

import { parseJson } from '../../db/utils/json.js'
import { buildRecordInput, formatDistance, formatDuration } from './record-form.js'
import { ensureMedalForRecord } from './medal-service.js'
import { ensureAlbumForRecord } from './album-service.js'
import { cityAliases, provinceAliases } from './region-names.js'

/** 成绩字段的中文名（用于详情页与历史记录展示） */
export const RECORD_FIELD_LABELS = Object.freeze({
  event_name: '赛事名称',
  race_date: '比赛日期',
  province: '省份',
  city: '城市',
  project_name: '参赛项目',
  distance_km: '比赛距离',
  finish_time_seconds: '完赛成绩',
  net_time_seconds: '净计时',
  gun_time_seconds: '枪声成绩',
  overall_rank: '总排名',
  gender_rank: '性别排名',
  bib_number: '号码布',
  notes: '备注',
  event_id: '关联赛事',
  category_id: '比赛项目 ID'
})

/** 历史记录比较时忽略的字段 */
const IGNORED_FIELDS = new Set(['id', 'created_at', 'updated_at', 'deleted_at', 'source_type'])

/**
 * 列表查询（按比赛日期倒序，分页）。
 *
 * 支持地区筛选：传入省份 / 城市标准名即可，内部转成别名列表后在 SQL 层过滤
 * （包含「快照为空时回落到关联赛事」与中英文写法归一化），不会把全部成绩取回前端过滤。
 *
 * @param {object} repositories Repository 集合
 * @param {object} [options]
 * @param {number} [options.limit] 每页条数
 * @param {number} [options.offset] 跳过条数
 * @param {string} [options.province] 省份标准名
 * @param {string} [options.city] 城市标准名
 * @param {string|number} [options.year] 年份（YYYY）
 * @param {string} [options.projectName] 项目名
 * @param {string} [options.eventId] 赛事 ID
 * @returns {Promise<Array<object>>} 成绩列表
 */
export async function listRecords(
  repositories,
  { limit = 20, offset = 0, province, city, year, projectName, eventId } = {}
) {
  const filters = { limit, offset }
  if (year !== undefined && year !== null && year !== '') {
    filters.year = year
  }
  if (projectName) {
    filters.projectName = projectName
  }
  if (eventId) {
    filters.eventId = eventId
  }
  if (province) {
    filters.provinceIn = provinceAliases(province)
  }
  if (city) {
    filters.cityIn = cityAliases(city)
  }
  return repositories.raceRecords.listRecords(filters)
}

/**
 * 地区筛选描述（用于列表页展示当前筛选条件）。
 * @param {object} [options]
 * @param {string} [options.province] 省份
 * @param {string} [options.city] 城市
 * @returns {string} 展示文本（无筛选时返回 ''）
 */
export function describeRegionFilter({ province, city } = {}) {
  if (city) {
    return city
  }
  if (province) {
    return province
  }
  return ''
}

/**
 * 已删除成绩列表（回收站）。
 * @param {object} repositories Repository 集合
 * @param {object} [options]
 * @param {number} [options.limit] 每页条数
 * @param {number} [options.offset] 跳过条数
 * @returns {Promise<Array<object>>} 已删除成绩
 */
export async function listDeletedRecords(repositories, { limit = 50, offset = 0 } = {}) {
  return repositories.raceRecords.findDeletedRecords({ limit, offset })
}

/**
 * 成绩详情 + 修改历史（历史按修改时间倒序，已解析出变化字段）。
 * @param {object} repositories Repository 集合
 * @param {string} id 成绩 ID
 * @returns {Promise<{record: object, history: Array<object>}>} 详情
 */
export async function loadRecordDetail(repositories, id) {
  const record = await repositories.raceRecords.requireRecord(id)
  const rows = await repositories.raceRecordHistory.findByRecord(id, { order: 'DESC' })

  const history = rows.map((row) => {
    const before = parseJson(row.old_data, { field: 'old_data' })
    const after = parseJson(row.new_data, { field: 'new_data' })
    return {
      id: row.id,
      modifiedAt: row.modified_at,
      changes: diffRecords(before, after)
    }
  })

  return { record, history }
}

/**
 * 新增成绩（表单校验 + 时间转换 + 写库，并自动生成对应的电子奖牌）。
 *
 * 奖牌生成失败不应该让成绩保存失败：成绩已经写库，奖牌会在下次打开奖牌墙时补齐
 * （loadMedalWall 内部会做幂等补齐），所以这里失败只记录日志，不抛给页面。
 *
 * @param {object} repositories Repository 集合
 * @param {object} form 表单
 * @returns {Promise<object>} 创建后的成绩
 */
export async function createRecord(repositories, form) {
  const input = buildRecordInput(form)
  const record = await repositories.raceRecords.createRecord(input)
  try {
    await ensureMedalForRecord(repositories, record.id)
  } catch (error) {
    if (repositories && repositories.logger && typeof repositories.logger.warn === 'function') {
      repositories.logger.warn(`[RunTrace] 电子奖牌生成失败，将在奖牌墙补齐：${error && error.message}`)
    }
  }
  try {
    await ensureAlbumForRecord(repositories, record)
  } catch (error) {
    if (repositories && repositories.logger && typeof repositories.logger.warn === 'function') {
      repositories.logger.warn(`[RunTrace] 赛事相册创建失败，将在相册页补齐：${error && error.message}`)
    }
  }
  return record
}

/**
 * 修改成绩（同一事务内写入修改历史，任一步失败整体回滚）。
 * @param {object} repositories Repository 集合
 * @param {string} id 成绩 ID
 * @param {object} form 表单
 * @returns {Promise<object>} 更新后的成绩
 */
export async function updateRecord(repositories, id, form) {
  const input = buildRecordInput(form)
  return repositories.raceRecords.updateRecord(id, input)
}

/**
 * 软删除成绩（历史记录保留）。
 * @param {object} repositories Repository 集合
 * @param {string} id 成绩 ID
 * @returns {Promise<object>} 删除后的成绩
 */
export async function deleteRecord(repositories, id) {
  return repositories.raceRecords.softDeleteRecord(id)
}

/**
 * 恢复成绩。
 * @param {object} repositories Repository 集合
 * @param {string} id 成绩 ID
 * @returns {Promise<object>} 恢复后的成绩
 */
export async function restoreRecord(repositories, id) {
  return repositories.raceRecords.restoreRecord(id)
}

/**
 * 比较修改前后的成绩，返回变化字段列表。
 * @param {object} before 修改前
 * @param {object} after 修改后
 * @returns {Array<{field: string, label: string, before: string, after: string}>} 变化
 */
export function diffRecords(before = {}, after = {}) {
  const fields = new Set([...Object.keys(before), ...Object.keys(after)])
  const changes = []

  for (const field of fields) {
    if (IGNORED_FIELDS.has(field)) {
      continue
    }
    const beforeText = formatFieldValue(field, before[field])
    const afterText = formatFieldValue(field, after[field])
    if (beforeText !== afterText) {
      changes.push({
        field,
        label: RECORD_FIELD_LABELS[field] || field,
        before: beforeText,
        after: afterText
      })
    }
  }

  return changes
}

/**
 * 按字段类型格式化展示值。
 * @param {string} field 字段名
 * @param {*} value 值
 * @returns {string} 展示文本
 */
export function formatFieldValue(field, value) {
  if (value === null || value === undefined || value === '') {
    return '—'
  }
  if (field === 'distance_km') {
    const distance = formatDistance(value)
    return distance ? `${distance} km` : '—'
  }
  if (field.endsWith('_seconds')) {
    const duration = formatDuration(value)
    return duration || '—'
  }
  return String(value)
}
