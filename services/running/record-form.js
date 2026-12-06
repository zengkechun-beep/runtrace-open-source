/**
 * 完赛成绩表单逻辑（纯函数，不依赖 DOM、不访问数据库）。
 *
 * 页面只负责收集字符串，所有校验与格式转换都在这里完成：
 * - 成绩时间统一转换成整数秒（finish_time_seconds 等列是整数，不允许存 '03:45:20'）。
 * - 日期统一为 YYYY-MM-DD。
 * - 手动录入未收录赛事时 event_id / category_id 保持为空，但赛事快照字段必须有值。
 */

import { DatabaseValidationError } from '../../db/utils/errors.js'
import { isDateOnly } from '../../db/utils/time.js'

/** 全马距离区间（与 Repository 保持一致，供表单提示使用） */
export const MARATHON_RANGE = Object.freeze({ min: 42, max: 43 })
/** 半马距离区间 */
export const HALF_RANGE = Object.freeze({ min: 21, max: 22 })

/** 允许输入的成绩时间格式：H:MM:SS / HH:MM:SS（分钟、秒必须两位，0-59） */
const DURATION_PATTERN = /^(\d{1,2}):([0-5]\d):([0-5]\d)$/

/**
 * 把 'HH:MM:SS' 解析为整数秒。
 *
 * @param {*} text 用户输入
 * @param {object} [options]
 * @param {string} [options.field] 字段名（用于错误定位）
 * @param {string} [options.label] 字段中文名（用于错误提示）
 * @param {boolean} [options.required] 是否必填
 * @returns {number|null} 秒数；可选项为空时返回 null
 * @throws {DatabaseValidationError} 格式或数值不合法
 */
export function parseDurationToSeconds(text, { field = 'duration', label = '成绩', required = false } = {}) {
  const value = text === null || text === undefined ? '' : String(text).trim()

  if (value === '') {
    if (required) {
      throw new DatabaseValidationError(`${label}不能为空`, { field })
    }
    return null
  }

  const matched = DURATION_PATTERN.exec(value)
  if (!matched) {
    throw new DatabaseValidationError(`${label}格式应为 HH:MM:SS，例如 03:45:20`, { field })
  }

  const hours = Number(matched[1])
  const minutes = Number(matched[2])
  const seconds = Number(matched[3])
  const total = hours * 3600 + minutes * 60 + seconds

  if (total <= 0) {
    throw new DatabaseValidationError(`${label}必须大于 0`, { field })
  }

  return total
}

/**
 * 把整数秒格式化为 'HH:MM:SS'。
 *
 * @param {number|null|undefined} seconds 秒数
 * @returns {string} 格式化结果；空值返回空字符串
 */
export function formatDuration(seconds) {
  if (seconds === null || seconds === undefined || seconds === '') {
    return ''
  }
  const total = Number(seconds)
  if (!Number.isFinite(total) || total < 0) {
    return ''
  }
  const hours = Math.floor(total / 3600)
  const minutes = Math.floor((total % 3600) / 60)
  const rest = Math.floor(total % 60)
  const pad = (value) => String(value).padStart(2, '0')
  return `${pad(hours)}:${pad(minutes)}:${pad(rest)}`
}

/**
 * 把距离格式化为适合展示的字符串（去掉多余的 0）。
 * @param {number|null|undefined} distance 公里数
 * @returns {string} 例如 42.195 / 21.1
 */
export function formatDistance(distance) {
  if (distance === null || distance === undefined || distance === '') {
    return ''
  }
  const value = Number(distance)
  if (!Number.isFinite(value)) {
    return ''
  }
  return String(Number(value.toFixed(3)))
}

/**
 * 解析可选的排名（数据库约束要求 ≥ 1）。
 * @param {*} value 输入
 * @param {object} options
 * @param {string} options.field 字段名
 * @param {string} options.label 中文名
 * @returns {number|null} 排名
 */
export function parseOptionalRank(value, { field, label }) {
  const text = value === null || value === undefined ? '' : String(value).trim()
  if (text === '') {
    return null
  }
  if (!/^\d+$/.test(text)) {
    throw new DatabaseValidationError(`${label}必须是整数`, { field })
  }
  const rank = Number(text)
  if (rank <= 0) {
    throw new DatabaseValidationError(`${label}必须是大于 0 的整数`, { field })
  }
  return rank
}

/**
 * 解析小于号限制的文本字段。
 * @param {*} value 输入
 * @param {object} options
 * @param {string} options.field 字段名
 * @param {string} options.label 中文名
 * @param {boolean} [options.required] 是否必填
 * @param {number} [options.maxLength] 最大长度
 * @returns {string|null} 处理后的文本
 */
export function parseOptionalText(value, { field, label, required = false, maxLength = 0 }) {
  const text = value === null || value === undefined ? '' : String(value).trim()
  if (text === '') {
    if (required) {
      throw new DatabaseValidationError(`${label}不能为空`, { field })
    }
    return null
  }
  if (maxLength > 0 && text.length > maxLength) {
    throw new DatabaseValidationError(`${label}不能超过 ${maxLength} 个字符`, { field })
  }
  return text
}

/**
 * 校验并转换表单为 Repository 需要的字段对象。
 *
 * 手动录入（赛事库没有对应比赛）时 event_id / category_id 为 null，
 * 依赖 race_records 的赛事快照字段（event_name / province / city / project_name）。
 *
 * @param {object} form 表单原始字符串
 * @returns {object} 可直接传给 RaceRecordRepository 的字段
 * @throws {DatabaseValidationError} 校验失败
 */
export function buildRecordInput(form = {}) {
  const eventId = parseOptionalText(form.event_id, {
    field: 'event_id',
    label: '关联赛事'
  })
  const categoryId = parseOptionalText(form.category_id, {
    field: 'category_id',
    label: '比赛项目'
  })

  if (categoryId && !eventId) {
    throw new DatabaseValidationError('选择比赛项目时必须同时关联赛事', { field: 'category_id' })
  }

  const eventName = parseOptionalText(form.event_name, {
    field: 'event_name',
    label: '赛事名称',
    required: true,
    maxLength: 200
  })
  const province = parseOptionalText(form.province, {
    field: 'province',
    label: '赛事省份',
    maxLength: 64
  })
  const city = parseOptionalText(form.city, {
    field: 'city',
    label: '赛事城市',
    required: true,
    maxLength: 64
  })
  const projectName = parseOptionalText(form.project_name, {
    field: 'project_name',
    label: '参赛项目',
    required: true,
    maxLength: 64
  })

  const raceDate = form.race_date === null || form.race_date === undefined ? '' : String(form.race_date).trim()
  if (raceDate === '') {
    throw new DatabaseValidationError('比赛日期不能为空', { field: 'race_date' })
  }
  if (!isDateOnly(raceDate)) {
    throw new DatabaseValidationError('比赛日期必须是合法日期（YYYY-MM-DD）', { field: 'race_date' })
  }

  const distanceText = form.distance_km === null || form.distance_km === undefined ? '' : String(form.distance_km).trim()
  if (distanceText === '') {
    throw new DatabaseValidationError('比赛距离不能为空', { field: 'distance_km' })
  }
  if (!/^\d+(\.\d+)?$/.test(distanceText)) {
    throw new DatabaseValidationError('比赛距离必须是数字（公里）', { field: 'distance_km' })
  }
  const distance = Number(distanceText)
  if (!Number.isFinite(distance) || distance <= 0) {
    throw new DatabaseValidationError('比赛距离必须大于 0', { field: 'distance_km' })
  }
  if (distance > 1000) {
    throw new DatabaseValidationError('比赛距离不合理（应小于 1000 公里）', { field: 'distance_km' })
  }

  const finishTimeSeconds = parseDurationToSeconds(form.finish_time, {
    field: 'finish_time_seconds',
    label: '完赛成绩',
    required: true
  })
  const netTimeSeconds = parseDurationToSeconds(form.net_time, {
    field: 'net_time_seconds',
    label: '净计时'
  })
  const gunTimeSeconds = parseDurationToSeconds(form.gun_time, {
    field: 'gun_time_seconds',
    label: '枪声成绩'
  })

  const overallRank = parseOptionalRank(form.overall_rank, {
    field: 'overall_rank',
    label: '总排名'
  })
  const genderRank = parseOptionalRank(form.gender_rank, {
    field: 'gender_rank',
    label: '性别排名'
  })
  const bibNumber = parseOptionalText(form.bib_number, {
    field: 'bib_number',
    label: '号码布',
    maxLength: 32
  })
  const notes = parseOptionalText(form.notes, {
    field: 'notes',
    label: '备注',
    maxLength: 2000
  })

  return {
    event_id: eventId,
    category_id: categoryId,
    event_name: eventName,
    province,
    city,
    race_date: raceDate,
    project_name: projectName,
    distance_km: distance,
    finish_time_seconds: finishTimeSeconds,
    net_time_seconds: netTimeSeconds,
    gun_time_seconds: gunTimeSeconds,
    overall_rank: overallRank,
    gender_rank: genderRank,
    bib_number: bibNumber,
    notes,
    source_type: form.source_type === 'imported' ? 'imported' : 'manual'
  }
}

/**
 * 把数据库中的成绩转换为编辑表单（字符串绑定）。
 * @param {object} record 成绩
 * @returns {object} 表单
 */
export function recordToForm(record = {}) {
  return {
    event_id: record.event_id || '',
    category_id: record.category_id || '',
    event_name: record.event_name || '',
    province: record.province || '',
    city: record.city || '',
    race_date: record.race_date || '',
    project_name: record.project_name || '',
    distance_km: formatDistance(record.distance_km),
    finish_time: formatDuration(record.finish_time_seconds),
    net_time: formatDuration(record.net_time_seconds),
    gun_time: formatDuration(record.gun_time_seconds),
    overall_rank:
      record.overall_rank === null || record.overall_rank === undefined
        ? ''
        : String(record.overall_rank),
    gender_rank:
      record.gender_rank === null || record.gender_rank === undefined
        ? ''
        : String(record.gender_rank),
    bib_number: record.bib_number || '',
    notes: record.notes || ''
  }
}

/**
 * 表单默认值（新增成绩时使用）。
 * @returns {object} 表单
 */
export function createEmptyForm() {
  return {
    event_id: '',
    category_id: '',
    event_name: '',
    province: '',
    city: '',
    race_date: '',
    project_name: '',
    distance_km: '',
    finish_time: '',
    net_time: '',
    gun_time: '',
    overall_rank: '',
    gender_rank: '',
    bib_number: '',
    notes: ''
  }
}
