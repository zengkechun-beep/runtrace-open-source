/**
 * 电子奖牌业务服务：自动生成、奖牌墙数据、奖牌详情、真实奖牌照片管理。
 *
 * 设计要点：
 * 1. 奖牌展示内容（赛事名称 / 日期 / 项目 / 成绩 / 城市）全部由完赛记录实时派生，
 *    medals 表只保存模板标识与照片路径，因此「修改成绩 → 奖牌同步」不需要写第二份数据；
 * 2. 一条完赛记录最多一枚奖牌（medals.record_id 唯一），生成逻辑幂等，可安全重复调用；
 * 3. 软删除成绩时奖牌不展示（奖牌墙只读取未删除成绩），恢复后自动重新出现；
 * 4. 永久删除成绩由数据库外键 ON DELETE CASCADE 清理奖牌行；
 * 5. 照片只保存本地文件路径，复制与删除统一走 FileManager，失败时不假装成功。
 */

import { DatabaseError, DatabaseValidationError, ERROR_CODES } from '../../db/utils/errors.js'
import { joinPath } from '../../db/utils/paths.js'
import { nowIso } from '../../db/utils/time.js'
import { isUuid } from '../../db/utils/uuid.js'
import { formatDistance, formatDuration } from './record-form.js'
import {
  MEDAL_TEMPLATE,
  MEDAL_TEXT_LIMITS,
  buildMedalCode,
  buildMedalView,
  clampMedalText
} from './medal-design.js'

/** 奖牌墙一次最多读取的成绩条数（本地数据量小，一次性取回即可） */
export const MEDAL_WALL_LIMIT = 500

/** 私有目录内保存奖牌照片的子目录名 */
export const MEDAL_PHOTO_DIR_NAME = 'medals'

/** 私有目录内暂存相册临时文件的子目录名 */
export const MEDAL_UPLOAD_DIR_NAME = 'medal-upload'

/** 奖牌照片可选扩展名（用于生成稳定的文件名） */
const IMAGE_EXTENSIONS = ['.png', '.jpg', '.jpeg', '.webp', '.heic']

/**
 * 奖牌照片目录（相对 FileManager 的私有根目录）。
 * @param {object} fileManager FileManager 实例
 * @returns {string} 目录路径
 */
export function medalPhotoDirectory(fileManager) {
  const root = fileManager && fileManager.privateRoot ? fileManager.privateRoot : '_doc'
  return joinPath(root, MEDAL_PHOTO_DIR_NAME)
}

/**
 * 相册临时文件暂存目录。
 * @param {object} fileManager FileManager 实例
 * @returns {string} 目录路径
 */
export function medalUploadDirectory(fileManager) {
  const root = fileManager && fileManager.privateRoot ? fileManager.privateRoot : '_doc'
  return joinPath(root, MEDAL_UPLOAD_DIR_NAME)
}

/**
 * 生成一枚奖牌（幂等）。
 *
 * 如果该成绩已经有奖牌，直接返回已有奖牌；不存在时插入一条新的奖牌记录。
 * 并发调用时若数据库因唯一约束拒绝插入，会重新读取已存在的奖牌而不是抛错。
 *
 * @param {object} repositories Repository 集合
 * @param {string} recordId 成绩 ID
 * @returns {Promise<object>} 奖牌
 */
export async function ensureMedalForRecord(repositories, recordId) {
  assertRepositories(repositories)
  const record = await repositories.raceRecords.requireRecord(recordId)
  return ensureMedalForActiveRecord(repositories, record)
}

/**
 * 为一批完赛记录补齐奖牌，返回按 record_id 索引的 Map（含本次新建的数量）。
 *
 * @param {object} repositories Repository 集合
 * @param {Array<object>} records 完赛记录
 * @returns {Promise<{medalsByRecord: Map<string, object>, created: Array<object>}>} 结果
 */
export async function ensureMedalCoverage(repositories, records) {
  assertRepositories(repositories)
  const candidates = Array.isArray(records) ? records.filter((record) => record && record.id) : []
  // 历史数据可能残留非 UUID 主键（例如早期手工写入的行），
  // medals.record_id 受 UUID 校验约束，这类成绩无法生成奖牌，直接跳过而不是让整页失败。
  const list = candidates.filter((record) => isUuid(record.id))
  const skipped = candidates.length - list.length
  const medalsByRecord = new Map()
  const created = []
  if (list.length === 0) {
    return { medalsByRecord, created, skipped }
  }

  const existing = await repositories.medals.findByRecords(list.map((record) => record.id))
  for (const medal of existing) {
    medalsByRecord.set(medal.record_id, medal)
  }

  for (const record of list) {
    if (medalsByRecord.has(record.id)) {
      continue
    }
    const medal = await ensureMedalForActiveRecord(repositories, record)
    medalsByRecord.set(record.id, medal)
    created.push(medal)
  }

  return { medalsByRecord, created, skipped }
}

/**
 * 奖牌墙数据。
 *
 * @param {object} repositories Repository 集合
 * @param {object} [options]
 * @param {string|number|null} [options.year] 年份筛选（为空表示全部年份）
 * @param {number} [options.limit] 最多读取的成绩条数
 * @returns {Promise<object>} 奖牌墙数据
 */
export async function loadMedalWall(
  repositories,
  { year = null, limit = MEDAL_WALL_LIMIT } = {}
) {
  assertRepositories(repositories)

  const records = await repositories.raceRecords.listRecords({ limit })
  const { medalsByRecord, created, skipped } = await ensureMedalCoverage(repositories, records)

  const usable = records.filter((record) => record && record.id && isUuid(record.id))
  const allCards = usable.map((record) => toMedalCard(record, medalsByRecord.get(record.id) || null))
  const years = collectYears(allCards)
  const selectedYear = pickYear(years, year)
  const medals = selectedYear ? allCards.filter((card) => card.year === selectedYear) : allCards

  return {
    medals,
    total: allCards.length,
    yearTotal: medals.length,
    marathonCount: countByProfile(allCards, 'marathon'),
    halfCount: countByProfile(allCards, 'half_marathon'),
    otherCount: allCards.length - countByProfile(allCards, 'marathon') - countByProfile(allCards, 'half_marathon'),
    years,
    year: selectedYear,
    hasMedals: allCards.length > 0,
    createdCount: created.length,
    skippedCount: skipped
  }
}

/**
 * 奖牌详情（奖牌 + 对应完赛记录）。
 *
 * @param {object} repositories Repository 集合
 * @param {string} recordId 成绩 ID
 * @returns {Promise<{record: object, medal: object, card: object}>} 详情
 */
export async function loadMedalDetail(repositories, recordId) {
  assertRepositories(repositories)
  const record = await repositories.raceRecords.requireRecord(recordId)
  const medal = await ensureMedalForActiveRecord(repositories, record)
  return { record, medal, card: toMedalCard(record, medal) }
}

/**
 * 保存真实奖牌照片（首次上传或替换）。
 *
 * 顺序：复制文件到私有目录 → 更新数据库路径 → 删除被替换的旧文件。
 * 复制失败直接抛错（数据库不变），旧文件删除失败只记入 cleanup，不影响新照片。
 *
 * @param {object} repositories Repository 集合
 * @param {object} options
 * @param {string} options.recordId 成绩 ID
 * @param {string} options.sourcePath 源文件路径（必须位于 App 私有目录内）
 * @param {string} [options.preferredName] 期望文件名
 * @param {boolean} [options.deleteSource] 复制成功后是否删除源文件（暂存文件用）
 * @returns {Promise<{medal: object, photoPath: string, cleanup: object, card: object}>} 结果
 */
export async function saveMedalPhoto(
  repositories,
  { recordId, sourcePath, preferredName, deleteSource = false } = {}
) {
  assertRepositories(repositories)
  const fileManager = requireFileManager(repositories)
  if (typeof sourcePath !== 'string' || sourcePath.trim() === '') {
    throw new DatabaseValidationError('请选择一张奖牌照片', { field: 'sourcePath' })
  }

  const record = await repositories.raceRecords.requireRecord(recordId)
  const medal = await ensureMedalForActiveRecord(repositories, record)
  const extension = pickImageExtension(sourcePath)
  const fileName =
    typeof preferredName === 'string' && preferredName.trim() !== ''
      ? preferredName.trim()
      : `${buildMedalCode(record)}${extension}`

  const imported = await fileManager.importFile(sourcePath, medalPhotoDirectory(fileManager), {
    preferredName: fileName
  })
  const updated = await repositories.medals.updateMedal(medal.id, {
    real_medal_photo_path: imported.path
  })

  let cleanup = { deleted: [], failed: [] }
  if (medal.real_medal_photo_path && medal.real_medal_photo_path !== imported.path) {
    cleanup = await fileManager.deleteMany([medal.real_medal_photo_path])
  }
  if (deleteSource) {
    const sourceCleanup = await fileManager.deleteMany([sourcePath])
    cleanup = {
      deleted: cleanup.deleted.concat(sourceCleanup.deleted),
      failed: cleanup.failed.concat(sourceCleanup.failed)
    }
  }

  return {
    medal: updated,
    photoPath: imported.path,
    cleanup,
    card: toMedalCard(record, updated)
  }
}

/**
 * 删除真实奖牌照片（不影响完赛记录与奖牌本身）。
 *
 * 顺序：先把数据库路径清空 → 再删文件。
 * 如果文件删除失败，会把数据库路径写回去并抛错，让用户看到「照片还在、可以重试」，
 * 而不是留下一条指向已删除文件的记录。
 *
 * @param {object} repositories Repository 集合
 * @param {object} options
 * @param {string} options.recordId 成绩 ID
 * @returns {Promise<{medal: object, removed: boolean, cleanup: object, card: object}>} 结果
 */
export async function removeMedalPhoto(repositories, { recordId } = {}) {
  assertRepositories(repositories)
  const fileManager = requireFileManager(repositories)
  const medal = await repositories.medals.findByRecord(recordId)
  if (!medal) {
    throw new DatabaseValidationError(`该成绩还没有电子奖牌：${String(recordId)}`, {
      field: 'record_id',
      code: ERROR_CODES.NOT_FOUND
    })
  }
  const record = await repositories.raceRecords.requireRecord(recordId)
  const previousPath = medal.real_medal_photo_path
  if (!previousPath) {
    return { medal, removed: false, cleanup: { deleted: [], failed: [] }, card: toMedalCard(record, medal) }
  }

  const cleared = await repositories.medals.updateMedal(medal.id, { real_medal_photo_path: null })
  const cleanup = await fileManager.deleteMany([previousPath])

  if (cleanup.failed.length > 0) {
    await repositories.medals.updateMedal(medal.id, { real_medal_photo_path: previousPath })
    const failure = cleanup.failed[0]
    throw new DatabaseError(`奖牌照片删除失败：${failure.message}`, {
      code: ERROR_CODES.FILE_OPERATION_FAILED,
      details: { path: failure.path }
    })
  }

  return { medal: cleared, removed: true, cleanup, card: toMedalCard(record, cleared) }
}

/**
 * 把完赛记录 + 奖牌整理成奖牌墙卡片（纯格式化）。
 *
 * @param {object} record 完赛记录
 * @param {object} [medal] 奖牌行
 * @returns {object} 卡片数据
 */
export function toMedalCard(record, medal = null) {
  const view = buildMedalView(record, medal)
  const distance = formatDistance(record.distance_km)
  return {
    ...view,
    eventNameShort: clampMedalText(view.eventNameShort, MEDAL_TEXT_LIMITS.eventName),
    timeText: formatDuration(record.finish_time_seconds) || '—',
    distanceText: distance ? `${distance} km` : '—',
    recordPath: `/pages/running/record-detail?id=${record.id}`
  }
}

/**
 * 年份列表（降序，只保留能识别的年份）。
 * @param {Array<object>} cards 奖牌卡片
 * @returns {string[]} 年份
 */
function collectYears(cards) {
  const years = new Set()
  for (const card of cards) {
    if (card.year) {
      years.add(card.year)
    }
  }
  return Array.from(years).sort().reverse()
}

/**
 * 选定要展示的年份。
 * @param {string[]} years 可用年份
 * @param {*} preferred 用户选择
 * @returns {string|null} 年份
 */
function pickYear(years, preferred) {
  if (preferred === null || preferred === undefined || preferred === '' || preferred === 'all') {
    return null
  }
  const value = String(preferred)
  return years.includes(value) ? value : null
}

/**
 * 按项目档位计数。
 * @param {Array<object>} cards 卡片
 * @param {string} profileKey 档位
 * @returns {number} 数量
 */
function countByProfile(cards, profileKey) {
  return cards.filter((card) => card.profileKey === profileKey).length
}

/**
 * 取图片扩展名（无法识别时默认 .jpg）。
 * @param {string} path 文件路径
 * @returns {string} 扩展名（含点）
 */
function pickImageExtension(path) {
  const text = String(path || '')
  const dot = text.lastIndexOf('.')
  const extension = dot >= 0 ? text.slice(dot).toLowerCase() : ''
  return IMAGE_EXTENSIONS.includes(extension) ? extension : '.jpg'
}

/**
 * 为一条未删除的成绩生成奖牌（内部使用）。
 * @param {object} repositories Repository 集合
 * @param {object} record 成绩
 * @returns {Promise<object>} 奖牌
 */
async function ensureMedalForActiveRecord(repositories, record) {
  const existing = await repositories.medals.findByRecord(record.id)
  if (existing) {
    return existing
  }
  try {
    return await repositories.medals.createMedal({
      record_id: record.id,
      medal_name: clampMedalText(record.event_name || '完赛奖牌', 24),
      design_template: MEDAL_TEMPLATE.name,
      design_version: MEDAL_TEMPLATE.version,
      generated_at: nowIso()
    })
  } catch (error) {
    // 并发创建时唯一约束会拒绝第二次插入：此时已有奖牌，直接返回它
    if (error && error.code === ERROR_CODES.UNIQUE_CONSTRAINT) {
      const again = await repositories.medals.findByRecord(record.id)
      if (again) {
        return again
      }
    }
    throw error
  }
}

/**
 * 校验 Repository 集合。
 * @param {object} repositories Repository 集合
 * @returns {void}
 */
function assertRepositories(repositories) {
  if (!repositories || !repositories.medals || !repositories.raceRecords) {
    throw new DatabaseValidationError('奖牌服务需要 repositories（包含 medals 与 raceRecords）', {
      field: 'repositories'
    })
  }
}

/**
 * 取 FileManager（照片操作必需）。
 * @param {object} repositories Repository 集合
 * @returns {object} FileManager
 */
function requireFileManager(repositories) {
  const fileManager = repositories.medals.fileManager
  if (!fileManager || typeof fileManager.importFile !== 'function') {
    throw new DatabaseError('当前环境不支持本地文件操作，无法保存奖牌照片', {
      code: ERROR_CODES.FILE_OPERATION_FAILED
    })
  }
  return fileManager
}

export default {
  MEDAL_WALL_LIMIT,
  MEDAL_PHOTO_DIR_NAME,
  MEDAL_UPLOAD_DIR_NAME,
  medalPhotoDirectory,
  medalUploadDirectory,
  ensureMedalForRecord,
  ensureMedalCoverage,
  loadMedalWall,
  loadMedalDetail,
  saveMedalPhoto,
  removeMedalPhoto,
  toMedalCard
}
