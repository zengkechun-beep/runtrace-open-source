/**
 * 完整本地备份：把数据库与所有个人图片打成一个 ZIP 包。
 *
 * 设计要点：
 * 1. 数据库快照用 `VACUUM INTO` 生成：它在读事务里写出一份独立、一致的文件，
 *    不需要关库，也不会被并发写入打断；驱动不支持时回退到
 *    「wal checkpoint + 复制 db 文件」，并在日志里说明退化（见 createDatabaseSnapshot）；
 * 2. 只备份“用户自己产生且无法重建”的文件：奖牌真实照片、相册照片、完赛证书；
 *    电子奖牌图案可由成绩重新生成，不写入包内；
 * 3. 清单里记录每个文件的大小与 SHA-256，恢复前逐条比对；
 * 4. 打包完成后立刻回读校验，避免“写成功了但文件坏了”这种最坏情况。
 */

import {
  BACKUP_DATABASE_ENTRY,
  BACKUP_DIRECTORIES,
  BACKUP_FILE_EXTENSION,
  BACKUP_FILE_PREFIX,
  BACKUP_MANIFEST_NAME,
  BACKUP_ROOT,
  BACKUP_WORK_DIR
} from './backup-config.js'
import {
  buildManifest,
  isExpectedEntryPath,
  parseManifest,
  serializeManifest,
  toArchiveEntryPath
} from './manifest.js'
import { createZip, readZip } from './zip-archive.js'
import { sha256Hex } from '../../db/utils/hash.js'
import { utf8Decode, utf8Encode } from '../../db/utils/binary.js'
import { nowIso } from '../../db/utils/time.js'
import {
  DatabaseError,
  DatabaseValidationError,
  ERROR_CODES
} from '../../db/utils/errors.js'
import { joinPath } from '../../db/utils/paths.js'
import { toSqlLiteral } from '../../db/utils/sql-literal.js'
import { validateBackupFile } from '../../db/backup.js'

/** 备份时的文件收集上限（与 BaseRepository 的分页上限一致），避免一次扫描过多记录。 */
const MEDIA_SCAN_LIMIT = 1000

/**
 * 取文件管理器（repository 上挂着同一个实例）。
 * @param {object} repositories 仓库集合
 * @returns {object} FileManager
 */
export function requireFileManager(repositories) {
  const fileManager =
    (repositories && repositories.medals && repositories.medals.fileManager) || null
  if (!fileManager) {
    throw new DatabaseValidationError('当前环境不支持本地文件操作，无法完成备份', {
      code: ERROR_CODES.UNSUPPORTED_ENV
    })
  }
  return fileManager
}

/**
 * 备份目录（`_doc/backup`）。
 * @param {object} fileManager FileManager
 * @returns {string} 目录路径
 */
export function backupDirectory(fileManager) {
  return joinPath(fileManager.privateRoot, BACKUP_WORK_DIR)
}

/**
 * 生成备份文件名：`RunTrace_Backup_20261119-190000.zip`。
 * @param {Date} [date] 时间
 * @returns {string} 文件名
 */
export function buildArchiveFileName(date = new Date()) {
  const pad = (value) => String(value).padStart(2, '0')
  const stamp =
    `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}` +
    `-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`
  return `${BACKUP_FILE_PREFIX}_${stamp}${BACKUP_FILE_EXTENSION}`
}

/**
 * 从文件名解析备份时间（失败返回 null）。
 * @param {string} fileName 文件名
 * @returns {string|null} ISO 时间
 */
export function parseArchiveFileName(fileName) {
  const match = /^RunTrace_Backup_(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})(\d{2})\.zip$/.exec(
    String(fileName || '')
  )
  if (!match) {
    return null
  }
  const [, year, month, day, hour, minute, second] = match
  const numbers = [year, month, day, hour, minute, second].map((value) => Number(value))
  const [y, mo, d, h, mi, s] = numbers
  if (
    mo < 1 ||
    mo > 12 ||
    d < 1 ||
    d > 31 ||
    h > 23 ||
    mi > 59 ||
    s > 59 ||
    y < 2000 ||
    y > 2999
  ) {
    return null
  }
  return `${year}-${month}-${day}T${hour}:${minute}:${second}.000Z`
}

/**
 * 收集需要备份的个人文件（只要路径存在）。
 *
 * @param {object} repositories 仓库集合
 * @param {object} fileManager FileManager
 * @returns {Promise<Array<{ entryPath: string, localPath: string, category: string, size: number }>>}
 */
async function collectMediaFiles(repositories, fileManager) {
  const [medals, photos, certificates] = await Promise.all([
    repositories.medals.findAll({ limit: MEDIA_SCAN_LIMIT }),
    repositories.photos.findAll({ limit: MEDIA_SCAN_LIMIT }),
    repositories.certificates.findAll({ limit: MEDIA_SCAN_LIMIT })
  ])

  const candidates = []
  for (const medal of medals) {
    if (medal.real_medal_photo_path) {
      candidates.push({ localPath: medal.real_medal_photo_path, category: BACKUP_DIRECTORIES.medals })
    }
  }
  for (const photo of photos) {
    if (photo.file_path) {
      candidates.push({ localPath: photo.file_path, category: BACKUP_DIRECTORIES.albums })
    }
  }
  for (const certificate of certificates) {
    if (certificate.file_path) {
      candidates.push({ localPath: certificate.file_path, category: BACKUP_DIRECTORIES.certificates })
    }
  }

  const seen = new Set()
  const files = []
  for (const candidate of candidates) {
    const entryPath = toArchiveEntryPath(candidate.localPath, candidate.category)
    if (seen.has(entryPath)) {
      continue
    }
    seen.add(entryPath)
    if (!(await fileManager.exists(candidate.localPath))) {
      // 记录存在但文件缺失：不阻断备份，交给页面的“数据自检”去暴露
      continue
    }
    const stat = await fileManager.stat(candidate.localPath)
    files.push({
      entryPath,
      localPath: candidate.localPath,
      category: candidate.category,
      size: Number(stat && stat.size ? stat.size : 0)
    })
  }
  return files
}

/**
 * 统计备份概况。
 * @param {object} repositories 仓库集合
 * @param {number} medalPhotos 有真实照片的奖牌数量
 * @returns {Promise<object>} counts
 */
async function collectCounts(repositories, medalPhotos) {
  const [records, medals, albums, photos, certificates, favorites, relations] = await Promise.all([
    repositories.raceRecords.countRuns(),
    repositories.medals.count({}),
    repositories.albums.count({}),
    repositories.photos.count({}),
    repositories.certificates.count({}),
    repositories.userEvents.countByStatus ? repositories.userEvents.countByStatus('favorite') : 0,
    repositories.userEvents.count({})
  ])

  return {
    records,
    medals,
    medalPhotos,
    albums,
    photos,
    certificates,
    favorites,
    relations
  }
}

/**
 * 生成数据库的一致性快照文件。
 *
 * 优先 `VACUUM INTO`：SQLite 会在读事务里写出一份独立的完整数据库，
 * 不依赖连接是否关闭，也不会被同时进行的写入切成半新半旧的状态。
 * 驱动/环境不支持时（旧版 SQLite、权限问题）回退为
 * 「wal_checkpoint(TRUNCATE) + 复制 db 文件」，并记录退化日志。
 *
 * @param {object} options
 * @param {object} options.db Database 实例
 * @param {object} options.fileManager FileManager
 * @param {object} options.config 数据库配置
 * @param {string} options.snapshotPath 快照文件路径（私有目录内）
 * @param {Function|null} [options.driverFactory] 驱动工厂（用于独立校验）
 * @param {object} [options.logger] 日志
 * @returns {Promise<{ path: string, mode: string, size: number }>}
 */
async function createDatabaseSnapshot({
  db,
  fileManager,
  config,
  snapshotPath,
  driverFactory,
  logger
}) {
  await fileManager.deleteFile(snapshotPath).catch(() => {})

  let mode = 'vacuum-into'
  try {
    const absolute = typeof db.driver?.absolutePath === 'function'
      ? db.driver.absolutePath(snapshotPath)
      : snapshotPath
    await db.run(`VACUUM INTO ${toSqlLiteral(absolute)}`)
  } catch (error) {
    mode = 'copy-after-checkpoint'
    logger?.warn?.(
      `[RunTrace] VACUUM INTO 快照失败，回退为复制数据库文件：${error && error.message ? error.message : error}`
    )
    try {
      await db.run('PRAGMA wal_checkpoint(TRUNCATE)')
    } catch {
      // 非 WAL 模式或驱动不支持时忽略：此时没有 -wal 文件需要合并
    }
    await fileManager.copyFile(config.path, snapshotPath)
  }

  const size = await fileManager.fileSize(snapshotPath)
  if (!size || size <= 0) {
    throw new DatabaseError('数据库快照为空，已中止备份', {
      code: ERROR_CODES.BACKUP_FAILED,
      details: { snapshotPath, mode }
    })
  }

  // 用独立连接校验快照：能打开、表与索引齐全、外键与完整性都通过，才算可用。
  // driverFactory 必须与当前连接同类型（Node 测试是 node:sqlite、App 是 plus.sqlite），
  // 否则默认会退回 plus 工厂，在 Node 下连文件是否存在都判断错。
  await validateBackupFile(snapshotPath, {
    config,
    driverFactory: driverFactory || db.driverFactory || null,
    expectedVersion: await db.getUserVersion(),
    logger
  })

  return { path: snapshotPath, mode, size }
}

/**
 * 创建完整备份包。
 *
 * @param {object} options
 * @param {object} options.repositories 仓库集合
 * @param {object} options.db Database 实例
 * @param {object} options.config 数据库配置
 * @param {Function} options.driverFactory 驱动工厂（用于独立连接校验）
 * @param {object} [options.logger] 日志
 * @returns {Promise<{ path: string, fileName: string, size: number, manifest: object }>}
 */
export async function createFullBackup({ repositories, db, config, driverFactory, logger }) {
  const fileManager = requireFileManager(repositories)
  const directory = backupDirectory(fileManager)
  await fileManager.ensureDirectory(directory)

  const createdAt = nowIso()
  const databaseVersion = await db.getUserVersion()
  const medalRows = await repositories.medals.findAll({ limit: MEDIA_SCAN_LIMIT })
  const medalPhotos = medalRows.filter((row) => !!row.real_medal_photo_path).length
  const counts = await collectCounts(repositories, medalPhotos)
  const mediaFiles = await collectMediaFiles(repositories, fileManager)

  const entries = []
  const manifestFiles = []

  // 数据库：用一致性快照取字节（不直接读可能被并发写入改动的 db 文件）
  const databasePath = db.path
  if (!(await fileManager.exists(databasePath))) {
    throw new DatabaseError('数据库文件不存在，无法备份', {
      code: ERROR_CODES.FILE_OPERATION_FAILED,
      details: { path: databasePath }
    })
  }
  const stamp = createdAt.replace(/[-:.]/g, '')
  const snapshotPath = joinPath(directory, `snapshot-${stamp}.db`)
  let snapshot
  try {
    snapshot = await createDatabaseSnapshot({
      db,
      fileManager,
      config,
      snapshotPath,
      driverFactory,
      logger
    })
    const databaseBytes = await fileManager.readFile(snapshotPath)
    entries.push({ name: BACKUP_DATABASE_ENTRY, data: databaseBytes })
    manifestFiles.push({
      path: BACKUP_DATABASE_ENTRY,
      size: databaseBytes.length,
      sha256: sha256Hex(databaseBytes),
      category: BACKUP_DIRECTORIES.database
    })
  } finally {
    await fileManager.deleteFile(snapshotPath).catch(() => {})
  }
  logger?.info?.(`[RunTrace] 数据库快照方式：${snapshot.mode}（${snapshot.size} 字节）`)

  for (const file of mediaFiles) {
    const bytes = await fileManager.readFile(file.localPath)
    entries.push({ name: file.entryPath, data: bytes })
    manifestFiles.push({
      path: file.entryPath,
      size: bytes.length,
      sha256: sha256Hex(bytes),
      category: file.category
    })
  }

  const manifest = buildManifest({
    counts,
    databaseVersion,
    files: manifestFiles,
    createdAt
  })
  entries.unshift({
    name: `${BACKUP_ROOT}/${BACKUP_MANIFEST_NAME}`,
    data: utf8Encode(serializeManifest(manifest))
  })

  const archiveBytes = createZip(entries, { now: new Date(createdAt) })
  const fileName = buildArchiveFileName(new Date(createdAt))
  const targetPath = joinPath(directory, fileName)

  // 先写临时文件，校验通过后再改名，避免留下半截包
  const tempPath = `${targetPath}.tmp`
  try {
    await fileManager.writeFile(tempPath, archiveBytes)
  } catch (error) {
    await fileManager.deleteFile(tempPath).catch(() => {})
    throw error
  }

  const written = await fileManager.readFile(tempPath)
  if (written.length !== archiveBytes.length) {
    await fileManager.deleteFile(tempPath).catch(() => {})
    throw new DatabaseError('备份文件写入不完整，已中止', {
      code: ERROR_CODES.FILE_OPERATION_FAILED,
      details: { expected: archiveBytes.length, actual: written.length }
    })
  }

  const verify = readZip(written)
  if (verify.problems.length > 0) {
    await fileManager.deleteFile(tempPath).catch(() => {})
    throw new DatabaseError(`备份包自检未通过：${verify.problems[0]}`, {
      code: ERROR_CODES.FILE_OPERATION_FAILED
    })
  }

  await fileManager.moveFile(tempPath, targetPath)

  if (logger && typeof logger.info === 'function') {
    logger.info(`[RunTrace] 完整备份已生成：${fileName}（${archiveBytes.length} 字节）`)
  }

  return { path: targetPath, fileName, size: archiveBytes.length, manifest }
}

/**
 * 读取并校验一个备份包（恢复前的第一步）。
 *
 * @param {object} options
 * @param {object} options.fileManager FileManager
 * @param {string} options.path 备份包路径
 * @returns {Promise<{ ok: boolean, problems: string[], manifest?: object, entries?: Map<string, Uint8Array>, size: number }>}
 */
export async function inspectArchive({ fileManager, path }) {
  const problems = []
  if (!(await fileManager.exists(path))) {
    return { ok: false, problems: [`备份文件不存在：${path}`], size: 0 }
  }

  const bytes = await fileManager.readFile(path)
  const zip = readZip(bytes)
  problems.push(...zip.problems)

  const manifestText = zip.entries.get(`${BACKUP_ROOT}/${BACKUP_MANIFEST_NAME}`)
  const parsed = manifestText ? parseManifestText(manifestText) : null
  if (!parsed) {
    problems.push('备份包缺少清单文件 manifest.json')
  } else {
    problems.push(...parsed.problems)
  }

  if (!zip.entries.has(BACKUP_DATABASE_ENTRY)) {
    problems.push('备份包中缺少数据库文件')
  }

  if (parsed && parsed.manifest) {
    for (const file of parsed.manifest.files) {
      const payload = zip.entries.get(file.path)
      if (!payload) {
        problems.push(`备份包中缺少文件：${file.path}`)
        continue
      }
      if (payload.length !== Number(file.size)) {
        problems.push(`文件大小不一致：${file.path}`)
        continue
      }
      if (sha256Hex(payload) !== file.sha256) {
        problems.push(`文件校验值不匹配：${file.path}`)
      }
    }
  }

  return {
    ok: problems.length === 0,
    problems,
    manifest: parsed ? parsed.manifest : null,
    entries: zip.entries,
    size: bytes.length
  }
}

/**
 * 解析 manifest 文本。
 * @param {Uint8Array} payload manifest 字节
 * @returns {{ ok: boolean, manifest?: object, problems: string[] }}
 */
function parseManifestText(payload) {
  return parseManifest(utf8Decode(payload))
}

export default {
  createFullBackup,
  inspectArchive,
  requireFileManager,
  backupDirectory,
  buildArchiveFileName,
  parseArchiveFileName,
  isExpectedEntryPath
}
