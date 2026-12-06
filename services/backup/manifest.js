/**
 * 备份包清单（manifest.json）的构造与校验。
 *
 * 清单是恢复前的“合同”：里面写清楚包里每个文件的路径、大小与校验值。
 * 恢复前必须逐条比对，任何不一致都视为备份损坏，绝不“尽力恢复”。
 */

import {
  BACKUP_APP_VERSION,
  BACKUP_CHECKSUM_ALGORITHM,
  BACKUP_DATABASE_ENTRY,
  BACKUP_DIRECTORIES,
  BACKUP_FORMAT_VERSION,
  BACKUP_MANIFEST_NAME,
  BACKUP_ROOT
} from './backup-config.js'
import { nowIso } from '../../db/utils/time.js'

/** 数据概况里统计的字段，顺序固定，便于页面直接渲染。 */
export const MANIFEST_COUNT_FIELDS = [
  { key: 'records', label: '完赛成绩' },
  { key: 'medals', label: '电子奖牌' },
  { key: 'medalPhotos', label: '奖牌照片' },
  { key: 'albums', label: '赛事相册' },
  { key: 'photos', label: '相册照片' },
  { key: 'certificates', label: '完赛证书' },
  { key: 'favorites', label: '收藏赛事' },
  { key: 'relations', label: '参赛关系' }
]

/**
 * 构造 manifest 对象。
 *
 * @param {object} input
 * @param {object} input.counts 数据概况
 * @param {number} input.databaseVersion 数据库 user_version
 * @param {Array<{ path: string, size: number, sha256: string, category: string }>} input.files 文件清单
 * @param {string} [input.createdAt] 备份创建时间
 * @param {string} [input.appVersion] 应用版本
 * @returns {object} manifest
 */
export function buildManifest({ counts, databaseVersion, files, createdAt, appVersion }) {
  const list = Array.isArray(files) ? files : []
  return {
    backup_format_version: BACKUP_FORMAT_VERSION,
    app_version: appVersion || BACKUP_APP_VERSION,
    database_version: databaseVersion,
    backup_created_at: createdAt || nowIso(),
    checksum_algorithm: BACKUP_CHECKSUM_ALGORITHM,
    counts: { ...(counts || {}) },
    total_size: list.reduce((sum, file) => sum + (file.size || 0), 0),
    files: list.map((file) => ({
      path: file.path,
      size: file.size,
      sha256: file.sha256,
      category: file.category
    }))
  }
}

/**
 * 序列化 manifest（2 空格缩进，便于用户解压后直接阅读）。
 * @param {object} manifest manifest 对象
 * @returns {string} JSON 字符串
 */
export function serializeManifest(manifest) {
  return `${JSON.stringify(manifest, null, 2)}\n`
}

/**
 * 解析并校验 manifest 结构。
 *
 * @param {string} text manifest 文本
 * @returns {{ ok: boolean, manifest?: object, problems: string[] }}
 */
export function parseManifest(text) {
  const problems = []
  if (typeof text !== 'string' || text.trim() === '') {
    return { ok: false, problems: ['备份包缺少清单文件'] }
  }

  let manifest
  try {
    manifest = JSON.parse(text)
  } catch (error) {
    return { ok: false, problems: ['备份清单不是合法的 JSON'] }
  }

  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) {
    return { ok: false, problems: ['备份清单结构不正确'] }
  }

  const formatVersion = Number(manifest.backup_format_version)
  if (!Number.isFinite(formatVersion) || formatVersion <= 0) {
    problems.push('备份清单缺少 backup_format_version')
  } else if (formatVersion > BACKUP_FORMAT_VERSION) {
    problems.push(
      `备份文件版本过高（格式 V${formatVersion}），当前 App 仅支持 V${BACKUP_FORMAT_VERSION}，请升级 App 后再恢复`
    )
  }

  if (!manifest.backup_created_at) {
    problems.push('备份清单缺少 backup_created_at')
  }
  if (manifest.checksum_algorithm && manifest.checksum_algorithm !== BACKUP_CHECKSUM_ALGORITHM) {
    problems.push(`不支持的校验算法：${manifest.checksum_algorithm}`)
  }
  if (!Array.isArray(manifest.files) || manifest.files.length === 0) {
    problems.push('备份清单缺少文件列表')
  } else {
    for (const file of manifest.files) {
      if (!file || typeof file.path !== 'string' || !file.path) {
        problems.push('备份清单中存在缺少路径的文件条目')
        break
      }
      if (!Number.isFinite(Number(file.size)) || Number(file.size) < 0) {
        problems.push(`文件 ${file.path} 的大小不合法`)
        break
      }
      if (typeof file.sha256 !== 'string' || file.sha256.length !== 64) {
        problems.push(`文件 ${file.path} 缺少有效的校验值`)
        break
      }
      if (!isExpectedEntryPath(file.path)) {
        problems.push(`文件 ${file.path} 不在允许的备份目录内`)
        break
      }
    }
  }

  if (
    Array.isArray(manifest.files) &&
    !manifest.files.some((file) => file && file.path === BACKUP_DATABASE_ENTRY)
  ) {
    problems.push('备份清单中没有数据库文件')
  }

  if (problems.length > 0) {
    return { ok: false, problems }
  }
  return { ok: true, manifest, problems }
}

/**
 * 判断条目路径是否落在允许的备份目录内（防止出现 `../` 之类的越界路径）。
 * @param {string} entryPath 条目路径
 * @returns {boolean} 是否合法
 */
export function isExpectedEntryPath(entryPath) {
  if (typeof entryPath !== 'string' || entryPath.indexOf('..') >= 0) {
    return false
  }
  if (entryPath === `${BACKUP_ROOT}/${BACKUP_MANIFEST_NAME}`) {
    return true
  }
  const allowed = Object.values(BACKUP_DIRECTORIES)
  return allowed.some((directory) => {
    const prefix = `${BACKUP_ROOT}/${directory}/`
    return entryPath.startsWith(prefix) && entryPath.length > prefix.length
  })
}

/**
 * 把私有目录下的文件路径映射成备份包内的条目路径。
 *
 * @param {string} filePath 形如 `_doc/albums/x.png`
 * @param {string} category `medals` | `albums` | `certificates`
 * @returns {string} 形如 `RunTrace_Backup/albums/x.png`
 */
export function toArchiveEntryPath(filePath, category) {
  const normalized = String(filePath || '').replace(/\\/g, '/')
  const index = normalized.lastIndexOf('/')
  const name = index >= 0 ? normalized.slice(index + 1) : normalized
  return `${BACKUP_ROOT}/${category}/${name}`
}

/**
 * 从条目路径还原「分类 + 文件名」。
 *
 * 这里不直接拼 `_doc/...`：测试与 App 的私有根可能不同（测试用临时目录），
 * 由调用方用 FileManager 的 privateRoot 组合出真实路径，路径安全校验才有意义。
 *
 * @param {string} entryPath 条目路径
 * @returns {{ category: string, name: string } | null}
 */
export function toPrivatePath(entryPath) {
  if (!isExpectedEntryPath(entryPath)) {
    return null
  }
  const relative = entryPath.slice(BACKUP_ROOT.length + 1)
  const slash = relative.indexOf('/')
  if (slash <= 0) {
    return null
  }
  const category = relative.slice(0, slash)
  const name = relative.slice(slash + 1)
  if (!name || Object.prototype.hasOwnProperty.call(BACKUP_DIRECTORIES, category) === false) {
    return null
  }
  if (category === BACKUP_DIRECTORIES.database) {
    return null
  }
  return { category, name }
}

/**
 * 生成人类可读的数据概况（页面展示用）。
 * @param {object} counts manifest.counts
 * @returns {Array<{ key: string, label: string, value: number }>}
 */
export function describeCounts(counts) {
  const source = counts || {}
  return MANIFEST_COUNT_FIELDS.map((field) => ({
    key: field.key,
    label: field.label,
    value: Number(source[field.key] || 0)
  }))
}

export default {
  buildManifest,
  serializeManifest,
  parseManifest,
  isExpectedEntryPath,
  toArchiveEntryPath,
  toPrivatePath,
  describeCounts
}
