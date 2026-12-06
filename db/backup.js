/**
 * 升级前备份与备份恢复。
 *
 * 关键原则：
 * 1. 备份只在“已有数据库需要升级”时创建，首次建库不备份。
 * 2. 备份用驱动提供的文件操作完成（生产端 plus.io、测试端 Node fs），
 *    不在本文件里直接使用 Node API，保证生产代码可以被 uni-app 打包。
 * 3. 备份成功不能只看文件存在：必须用独立 SQLite 连接打开，
 *    校验 user_version、12 张表、18 个索引、12 条外键与文件完整性。
 * 4. 备份失败或校验失败时不得继续升级。
 * 5. 只保留最近 N 份有效备份（默认 3），清理失败只记录警告，不影响升级。
 * 6. 恢复前先备份当前数据库；恢复失败要回到恢复前的数据库，不能报告成功。
 *
 * 已知限制（必须如实告知，不得当作已完成）：
 * - App 端“先删除目标文件再复制备份文件”不是原子操作，极端情况下（复制过程中进程被杀）
 *   可能留下不完整的数据库文件；此时需要用户重新触发恢复，或使用保留的备份文件手动恢复。
 *   plus.io 的 copyTo / remove 在真机上的具体行为尚未验证。
 */

import { DB_CONFIG } from './config.js'
import { Database } from './database.js'
import { createPlusSqliteDriver } from './driver/plus-sqlite-driver.js'
import { assertSchemaIntegrity } from './integrity.js'
import { clearActiveDatabase, getActiveDatabase, setActiveDatabase } from './connection-registry.js'
import { nowIso } from './utils/time.js'
import { baseName, joinPath, parentDirectory } from './utils/paths.js'
import { DatabaseError, ERROR_CODES, describeError } from './utils/errors.js'

/** 备份文件名格式：runtrace-v<版本>-<UTC 时间戳>.db */
export const BACKUP_FILE_PATTERN = /^runtrace-v(\d+)-(\d{8}T\d{9}Z)\.db$/

/** 恢复前保留的当前数据库副本前缀 */
export const PRESERVE_FILE_PREFIX = 'runtrace-preserve-'

/**
 * 生成备份文件名。
 *
 * @param {number} version 备份时的数据库版本
 * @param {Date} [date] 备份时间，默认当前时间
 * @returns {string} 文件名，例如 runtrace-v1-20261116T213540123Z.db
 */
export function buildBackupFileName(version, date = new Date()) {
  if (typeof version !== 'number' || !Number.isInteger(version) || version < 0) {
    throw new DatabaseError(`备份版本号不合法：${String(version)}`, {
      code: ERROR_CODES.INVALID_ARGUMENT
    })
  }
  const stamp = nowIso(date).replace(/[-:.]/g, '')
  return `runtrace-v${version}-${stamp}.db`
}

/**
 * 解析备份文件名中的版本与时间戳。
 * @param {string} fileName 文件名
 * @returns {{ version: number, stamp: string }|null} 解析结果，非备份文件返回 null
 */
export function parseBackupFileName(fileName) {
  const match = BACKUP_FILE_PATTERN.exec(String(fileName || ''))
  if (!match) {
    return null
  }
  return { version: Number(match[1]), stamp: match[2] }
}

/**
 * 决定使用哪个驱动工厂。
 * @param {object} options
 * @param {Function|null} options.driverFactory 显式传入的工厂
 * @param {import('./database.js').Database|null} options.db 现有数据库（复用其工厂）
 * @returns {(options: object) => object} 驱动工厂
 */
function resolveDriverFactory({ driverFactory, db }) {
  if (typeof driverFactory === 'function') {
    return driverFactory
  }
  if (db && typeof db.driverFactory === 'function') {
    return db.driverFactory
  }
  return (options) => createPlusSqliteDriver(options)
}

/**
 * 创建并打开一个指向指定文件的临时 Database（用于校验备份文件）。
 *
 * @param {object} options
 * @param {string} options.path 文件路径
 * @param {object} options.config 数据库配置
 * @param {Function} options.driverFactory 驱动工厂
 * @param {object} [options.logger] 日志对象
 * @returns {Promise<Database>} 已打开的实例
 */
async function openFileDatabase({ path, config, driverFactory, logger }) {
  const driver = driverFactory({ name: `${config.name}-verify`, path })
  const db = new Database({
    driver,
    config: { ...config, path },
    driverFactory,
    logger
  })
  await db.open()
  return db
}

/**
 * 校验一个备份文件是否可用。
 *
 * 校验内容：文件存在且大小 > 0 → 能用真实 SQLite 打开 → 版本在支持范围内 →
 * 12 张表 / 18 个索引 / 12 条外键 / 外键开启 / foreign_key_check 通过 → quick_check = ok。
 *
 * @param {string} backupPath 备份文件路径
 * @param {object} [options]
 * @param {object} [options.config] 数据库配置，默认 DB_CONFIG
 * @param {Function|null} [options.driverFactory] 驱动工厂
 * @param {number|null} [options.expectedVersion] 期望的 user_version；为 null 时只要求 1 <= 版本 <= 支持版本
 * @param {object} [options.logger] 日志对象
 * @returns {Promise<{ path: string, size: number, userVersion: number, tables: string[], indexes: string[] }>} 校验结果
 * @throws {DatabaseError} code = DB_BACKUP_FAILED
 */
export async function validateBackupFile(
  backupPath,
  { config = DB_CONFIG, driverFactory = null, expectedVersion = null, logger = console } = {}
) {
  const factory = resolveDriverFactory({ driverFactory, db: null })
  const statDriver = factory({ name: `${config.name}-stat`, path: backupPath })

  const stat = await statDriver.fileStat(backupPath)
  if (!stat.exists || stat.isDirectory) {
    throw new DatabaseError(`备份文件不存在：${backupPath}`, {
      code: ERROR_CODES.BACKUP_FAILED,
      details: { path: backupPath }
    })
  }
  if (!(stat.size > 0)) {
    throw new DatabaseError(`备份文件为空：${backupPath}`, {
      code: ERROR_CODES.BACKUP_FAILED,
      details: { path: backupPath, size: stat.size }
    })
  }

  let db = null
  try {
    db = await openFileDatabase({ path: backupPath, config, driverFactory: factory, logger })
    const userVersion = await db.getUserVersion()

    if (expectedVersion !== null) {
      if (userVersion !== expectedVersion) {
        throw new DatabaseError(
          `备份文件的 user_version 是 ${userVersion}，期望 ${expectedVersion}`,
          {
            code: ERROR_CODES.BACKUP_FAILED,
            details: { path: backupPath, userVersion, expectedVersion }
          }
        )
      }
    } else if (userVersion < 1 || userVersion > config.schemaVersion) {
      throw new DatabaseError(
        `备份文件版本 V${userVersion} 不受当前 App 支持（支持范围 V1 ~ V${config.schemaVersion}）`,
        {
          code: ERROR_CODES.BACKUP_FAILED,
          details: { path: backupPath, userVersion, supported: config.schemaVersion }
        }
      )
    }

    const state = await assertSchemaIntegrity(db, {
      expectedVersion: userVersion,
      checkForeignKeys: true,
      quickCheck: true
    })

    return {
      path: backupPath,
      size: stat.size,
      userVersion,
      tables: state.tables,
      indexes: state.indexes.map((index) => index.name)
    }
  } catch (error) {
    if (error instanceof DatabaseError && error.code === ERROR_CODES.BACKUP_FAILED) {
      throw error
    }
    throw new DatabaseError(`备份文件校验失败（${backupPath}）：${describeError(error)}`, {
      code: ERROR_CODES.BACKUP_FAILED,
      cause: error,
      details: { path: backupPath, size: stat.size }
    })
  } finally {
    if (db) {
      try {
        await db.close()
      } catch (closeError) {
        logger.warn?.(`[RunTrace] 关闭备份校验连接失败：${describeError(closeError)}`)
      }
    }
  }
}

/**
 * 创建升级前备份并完成校验。
 *
 * @param {object} options
 * @param {import('./database.js').Database} options.db 当前数据库实例
 * @param {object} [options.config] 数据库配置，默认 DB_CONFIG
 * @param {Function|null} [options.driverFactory] 驱动工厂
 * @param {number|null} [options.version] 备份对应的数据库版本，默认读取 user_version
 * @param {boolean} [options.prune] 是否清理旧备份，默认 true
 * @param {object} [options.logger] 日志对象
 * @returns {Promise<{ path: string, size: number, version: number, createdAt: string }>} 备份信息
 * @throws {DatabaseError} code = DB_BACKUP_FAILED
 */
export async function createBackup({
  db,
  config = DB_CONFIG,
  driverFactory = null,
  version = null,
  prune = true,
  logger = console
} = {}) {
  if (!db || typeof db.getUserVersion !== 'function') {
    throw new DatabaseError('createBackup 需要一个已打开的 Database 实例', {
      code: ERROR_CODES.BACKUP_FAILED
    })
  }

  const factory = resolveDriverFactory({ driverFactory, db })
  const backupVersion = version === null ? await db.getUserVersion() : version
  const backupPath = joinPath(config.backupDir, buildBackupFileName(backupVersion))
  const driver = db.driver || factory({ name: config.name, path: config.path })

  const wasOpen = await db.isOpen()
  if (wasOpen) {
    await db.close()
  }

  try {
    await driver.ensureDir(config.backupDir)
    await driver.copyFile(config.path, backupPath)
  } catch (error) {
    throw new DatabaseError(`创建备份文件失败：${describeError(error)}`, {
      code: ERROR_CODES.BACKUP_FAILED,
      cause: error,
      details: { path: backupPath, source: config.path }
    })
  } finally {
    if (wasOpen) {
      await db.open()
    }
  }

  let validation
  try {
    validation = await validateBackupFile(backupPath, {
      config,
      driverFactory: factory,
      expectedVersion: backupVersion,
      logger
    })
  } catch (error) {
    // 校验不通过的备份必须删除，避免后续被当成可用备份
    try {
      await driver.deleteFile(backupPath)
    } catch (deleteError) {
      logger.warn?.(`[RunTrace] 删除无效备份文件失败：${describeError(deleteError)}`)
    }
    throw error
  }

  if (prune) {
    await pruneBackups({
      config,
      driver,
      keep: config.backupKeep,
      protect: [backupPath],
      logger
    })
  }

  return {
    path: backupPath,
    size: validation.size,
    version: backupVersion,
    createdAt: nowIso()
  }
}

/**
 * 清理旧备份，只保留最近的 N 份。
 *
 * - 按文件名中的时间戳倒序（时间戳是定长 UTC，字典序即时间序）。
 * - 刚创建的备份即使不在前 N 份也不会被删除。
 * - 删除失败只记录警告，不抛出（清理失败不能导致升级失败）。
 *
 * @param {object} options
 * @param {object} [options.config] 数据库配置，默认 DB_CONFIG
 * @param {object|null} [options.driver] 已创建的驱动（用于文件操作）
 * @param {Function|null} [options.driverFactory] 驱动工厂
 * @param {number} [options.keep] 保留数量，默认 config.backupKeep
 * @param {string[]} [options.protect] 必须保留的文件路径
 * @param {object} [options.logger] 日志对象
 * @returns {Promise<{ kept: string[], removed: string[], failed: Array<{ path: string, error: string }> }>} 清理结果
 */
export async function pruneBackups({
  config = DB_CONFIG,
  driver = null,
  driverFactory = null,
  keep = config.backupKeep,
  protect = [],
  logger = console
} = {}) {
  const factory = resolveDriverFactory({ driverFactory, db: null })
  const fileDriver = driver || factory({ name: `${config.name}-prune`, path: config.path })

  if (typeof keep !== 'number' || !Number.isInteger(keep) || keep < 1) {
    throw new DatabaseError(`备份保留数量必须是正整数，实际：${String(keep)}`, {
      code: ERROR_CODES.INVALID_ARGUMENT
    })
  }

  let entries
  try {
    entries = await fileDriver.listDir(config.backupDir)
  } catch (error) {
    logger.warn?.(`[RunTrace] 读取备份目录失败，跳过清理：${describeError(error)}`)
    return { kept: [], removed: [], failed: [] }
  }

  const candidates = entries
    .filter((entry) => !entry.isDirectory && parseBackupFileName(entry.name))
    .sort((left, right) => right.name.localeCompare(left.name))

  const keptEntries = candidates.slice(0, keep)
  const keptNames = new Set(keptEntries.map((entry) => entry.name))
  const protectedNames = new Set(protect.map((item) => baseName(item)))

  const removed = []
  const failed = []

  for (const entry of candidates.slice(keep)) {
    if (keptNames.has(entry.name) || protectedNames.has(entry.name)) {
      continue
    }
    try {
      await fileDriver.deleteFile(entry.path)
      removed.push(entry.name)
    } catch (error) {
      const message = describeError(error)
      failed.push({ path: entry.name, error: message })
      logger.warn?.(`[RunTrace] 删除旧备份失败（不影响升级）：${entry.name} - ${message}`)
    }
  }

  return { kept: keptEntries.map((entry) => entry.name), removed, failed }
}

/**
 * 用备份文件恢复数据库。
 *
 * 流程：
 * 1. 校验备份文件（可打开、版本受支持、结构完整）。
 * 2. 若当前数据库已打开则关闭（不能覆盖正在使用的文件）。
 * 3. 备份当前数据库到 runtrace-preserve-<时间戳>.db 并校验可打开。
 * 4. 删除当前数据库文件，把备份文件复制过去。
 * 5. 重新打开并做完整结构校验；失败则用第 3 步的副本回滚并重新打开原数据库。
 *
 * @param {string} backupPath 备份文件路径
 * @param {object} [options]
 * @param {object} [options.config] 数据库配置，默认 DB_CONFIG
 * @param {object|null} [options.driver] 指向目标数据库的驱动（不传则用工厂创建）
 * @param {Function|null} [options.driverFactory] 驱动工厂
 * @param {object} [options.logger] 日志对象
 * @returns {Promise<import('./database.js').Database>} 恢复后已打开的数据库实例
 * @throws {DatabaseError} code = DB_RESTORE_FAILED / DB_BACKUP_FAILED
 */
export async function restoreDatabase(
  backupPath,
  { config = DB_CONFIG, driver = null, driverFactory = null, logger = console } = {}
) {
  if (typeof backupPath !== 'string' || backupPath.trim() === '') {
    throw new DatabaseError('恢复需要一个备份文件路径', {
      code: ERROR_CODES.RESTORE_FAILED
    })
  }

  const factory = resolveDriverFactory({ driverFactory, db: getActiveDatabase() })

  // 1. 校验备份（含版本范围与结构完整性）
  const validation = await validateBackupFile(backupPath, {
    config,
    driverFactory: factory,
    expectedVersion: null,
    logger
  })

  const targetDriver = driver || factory({ name: config.name, path: config.path })

  // 2. 关闭当前数据库
  const active = getActiveDatabase()
  if (active) {
    try {
      await active.close()
    } catch (error) {
      logger.warn?.(`[RunTrace] 恢复前关闭当前数据库失败：${describeError(error)}`)
    }
    clearActiveDatabase(active)
  }
  if (await targetDriver.isOpen()) {
    await targetDriver.close()
  }

  // 3. 备份当前数据库
  let preservePath = null
  const targetExists = await targetDriver.fileExists(config.path)
  if (targetExists) {
    const stamp = nowIso().replace(/[-:.]/g, '')
    preservePath = joinPath(config.backupDir, `${PRESERVE_FILE_PREFIX}${stamp}.db`)
    try {
      await targetDriver.ensureDir(config.backupDir)
      await targetDriver.copyFile(config.path, preservePath)
      await validateBackupFile(preservePath, {
        config,
        driverFactory: factory,
        expectedVersion: null,
        logger
      })
    } catch (error) {
      throw new DatabaseError(`恢复前备份当前数据库失败，已中止恢复：${describeError(error)}`, {
        code: ERROR_CODES.RESTORE_FAILED,
        cause: error,
        details: { backupPath, preservePath }
      })
    }
  }

  // 4. 替换数据库文件
  try {
    if (targetExists) {
      await targetDriver.deleteFile(config.path)
    }
    // SQLite 的 -journal / -wal / -shm 是上一次连接的残留；换上新库前必须清掉，
    // 否则新库会被当成「有热日志」而打不开（实测报 `Not Open`）。
    await removeSidecarFiles(targetDriver, config.path)
    await targetDriver.ensureDir(parentDirectory(config.path))
    await targetDriver.copyFile(backupPath, config.path)
  } catch (error) {
    if (preservePath) {
      await recoverFromPreserve(targetDriver, preservePath, config, logger)
    }
    throw new DatabaseError(`恢复数据库失败：${describeError(error)}`, {
      code: ERROR_CODES.RESTORE_FAILED,
      cause: error,
      details: { backupPath, preservePath }
    })
  }

  // 5. 重新打开并校验
  const restored = new Database({
    driver: targetDriver,
    config,
    driverFactory: factory,
    logger
  })

  try {
    await restored.open()
    await assertSchemaIntegrity(restored, {
      expectedVersion: validation.userVersion,
      checkForeignKeys: true,
      quickCheck: true
    })
  } catch (error) {
    try {
      await restored.close()
    } catch (closeError) {
      logger.warn?.(`[RunTrace] 恢复校验失败后关闭连接失败：${describeError(closeError)}`)
    }

    if (preservePath) {
      await recoverFromPreserve(targetDriver, preservePath, config, logger)
    }

    throw new DatabaseError(
      `恢复后的数据库校验未通过，已回滚到恢复前的数据库：${describeError(error)}`,
      {
        code: ERROR_CODES.RESTORE_FAILED,
        cause: error,
        details: { backupPath, preservePath }
      }
    )
  }

  setActiveDatabase(restored)
  return restored
}

/**
 * 删除数据库文件的 SQLite 附属文件（-journal / -wal / -shm）。
 *
 * 这些文件属于「上一次连接」，换库或回滚时必须先清掉：
 * 0 字节的 `-journal` 也会让 SQLite 认为存在热日志，导致新库打不开。
 *
 * @param {object} driver 数据库驱动
 * @param {string} dbPath 数据库路径
 * @returns {Promise<void>}
 */
async function removeSidecarFiles(driver, dbPath) {
  for (const suffix of ['-journal', '-wal', '-shm']) {
    const sidecar = `${dbPath}${suffix}`
    try {
      if (await driver.fileExists(sidecar)) {
        await driver.deleteFile(sidecar)
      }
    } catch {
      // 附属文件删不掉不致命，继续走后面的打开校验
    }
  }
}

/**
 * 用保留副本回滚数据库文件并重新打开。
 *
 * @param {object} driver 目标数据库驱动
 * @param {string} preservePath 保留副本路径
 * @param {object} config 数据库配置
 * @param {object} logger 日志对象
 * @returns {Promise<void>}
 */
async function recoverFromPreserve(driver, preservePath, config, logger) {
  try {
    if (await driver.fileExists(config.path)) {
      await driver.deleteFile(config.path)
    }
    await removeSidecarFiles(driver, config.path)
    await driver.copyFile(preservePath, config.path)
    if (!(await driver.isOpen())) {
      await driver.open()
    }
  } catch (error) {
    logger.error(`[RunTrace] 用保留副本回滚数据库失败，需要人工恢复：${describeError(error)}`)
  }
}

export default {
  buildBackupFileName,
  parseBackupFileName,
  validateBackupFile,
  createBackup,
  pruneBackups,
  restoreDatabase
}
