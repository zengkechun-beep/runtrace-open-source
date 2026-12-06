/**
 * 数据库统一初始化入口。
 *
 * initDatabase() 做完整件事：
 * 1. 检查运行环境（App 端必须有 plus.sqlite；测试环境必须显式传入驱动）。
 * 2. 读取集中配置（db/config.js）。
 * 3. 确保目录存在并打开 runtrace.db（驱动负责开启并校验外键约束）。
 * 4. 预检 user_version 与已有表：版本为 0 却有表、或版本高于 App 支持版本时明确报错。
 * 5. 按版本顺序执行迁移（首次建库执行 V1；已有数据库升级前自动备份）。
 * 6. 校验 12 张表 / 18 个索引 / 12 条外键 / 外键开启 / foreign_key_check / user_version。
 *
 * 重复调用是安全的：已打开的同一实例会被复用并重新校验结构，
 * 不会重复建表、不会破坏数据，也不会产生异常。
 *
 * 失败时一定抛出明确错误，并且关闭连接，绝不返回“看起来正常但不可用”的对象。
 */

import { DB_CONFIG } from './config.js'
import { Database } from './database.js'
import { PlusSqliteDriver, createPlusSqliteDriver } from './driver/plus-sqlite-driver.js'
import { assertSchemaIntegrity, collectSchemaState } from './integrity.js'
import { runMigrations } from './migration/migration-runner.js'
import { MIGRATIONS, validateMigrationRegistry } from './migration/index.js'
import { createBackup } from './backup.js'
import { clearActiveDatabase, getActiveDatabase, setActiveDatabase } from './connection-registry.js'
import { parentDirectory } from './utils/paths.js'
import {
  DatabaseError,
  DatabaseMigrationError,
  DatabaseOpenError,
  ERROR_CODES,
  describeError
} from './utils/errors.js'

/**
 * 初始化数据库（首次建库、升级、校验）。
 *
 * @param {object} [options]
 * @param {object|null} [options.driver] 已创建的驱动（测试环境必传；不传则使用 plus.sqlite 驱动）
 * @param {Function|null} [options.driverFactory] 驱动工厂（备份校验 / 恢复时创建同类型驱动）
 * @param {object} [options.config] 数据库配置，默认 DB_CONFIG
 * @param {ReadonlyArray<object>} [options.migrations] 迁移列表，默认 MIGRATIONS
 * @param {object} [options.logger] 日志对象（warn / error / info）
 * @param {boolean} [options.force] 强制重新初始化（即使已有活动实例）
 * @returns {Promise<Database>} 初始化完成的数据库实例
 * @throws {DatabaseOpenError|DatabaseMigrationError|DatabaseError} 初始化失败
 */
export async function initDatabase({
  driver = null,
  driverFactory = null,
  config = DB_CONFIG,
  migrations = MIGRATIONS,
  logger = console,
  force = false
} = {}) {
  const registry = validateMigrationRegistry(migrations, { expectedVersion: config.schemaVersion })
  const targetVersion = registry.targetVersion
  const factory = typeof driverFactory === 'function'
    ? driverFactory
    : (options) => createPlusSqliteDriver(options)

  // ── 重复调用：复用已打开的活动实例 ─────────────────────────────────────────
  if (!force) {
    const current = getActiveDatabase()
    if (current && (driver === null || driver === current.driver)) {
      if (await current.isOpen()) {
        await assertSchemaIntegrity(current, {
          expectedVersion: targetVersion,
          checkForeignKeys: true
        })
        return current
      }
    }
  }

  // ── 1. 运行环境检查 ────────────────────────────────────────────────────────
  let activeDriver = driver
  if (!activeDriver) {
    if (!PlusSqliteDriver.isEnvironmentSupported()) {
      throw new DatabaseOpenError(
        '当前运行环境不支持 plus.sqlite：数据库初始化只能在 uni-app App 端（Android / iOS）执行，H5 与小程序不支持',
        { code: ERROR_CODES.UNSUPPORTED_ENV }
      )
    }
    activeDriver = createPlusSqliteDriver({ name: config.name, path: config.path })
  }

  // 复用旧实例时先关闭它，避免同一个文件被两条连接同时写入
  const previous = getActiveDatabase()
  if (previous && previous.driver !== activeDriver && (await previous.isOpen())) {
    try {
      await previous.close()
    } catch (error) {
      logger.warn?.(`[RunTrace] 关闭上一个数据库实例失败：${describeError(error)}`)
    }
  }
  clearActiveDatabase()

  // ── 2~3. 目录与连接 ───────────────────────────────────────────────────────
  const parent = parentDirectory(config.path)
  if (parent) {
    await activeDriver.ensureDir(parent)
  }
  await activeDriver.open()

  const db = new Database({ driver: activeDriver, config, driverFactory: factory, logger })

  try {
    // ── 4. 版本预检 ─────────────────────────────────────────────────────────
    const beforeState = await collectSchemaState(db)

    if (beforeState.userVersion === 0 && beforeState.tables.length > 0) {
      throw new DatabaseError(
        `数据库版本为 0 但已存在 ${beforeState.tables.length} 张表，无法判断结构版本；为避免覆盖用户数据已停止初始化`,
        {
          code: ERROR_CODES.SCHEMA_INCOMPLETE,
          details: { tables: beforeState.tables }
        }
      )
    }

    // ── 5. 迁移（已有数据库升级前自动备份） ─────────────────────────────────
    const migrationResult = await runMigrations(db, {
      targetVersion,
      migrations: registry.migrations,
      logger,
      beforeUpgrade:
        beforeState.userVersion > 0
          ? async ({ fromVersion }) =>
              createBackup({
                db,
                config,
                driverFactory: factory,
                version: fromVersion,
                logger
              })
          : null
    })

    // ── 6. 结构校验 ─────────────────────────────────────────────────────────
    await assertSchemaIntegrity(db, {
      expectedVersion: targetVersion,
      checkForeignKeys: true,
      quickCheck: true
    })

    setActiveDatabase(db)

    if (logger && typeof logger.info === 'function') {
      const from = migrationResult.fromVersion
      const to = migrationResult.toVersion
      if (from === 0) {
        logger.info(`[RunTrace] 数据库首次建库完成：V${to}（12 张表 / 18 个索引）`)
      } else if (from === to) {
        logger.info(`[RunTrace] 数据库已是最新版本 V${to}，无需迁移`)
      } else {
        logger.info(`[RunTrace] 数据库已升级：V${from} → V${to}`)
      }
    }

    return db
  } catch (error) {
    // 初始化失败：关闭连接，不保留半可用的数据库对象
    try {
      await activeDriver.close()
    } catch (closeError) {
      logger.warn?.(`[RunTrace] 初始化失败后关闭数据库连接失败：${describeError(closeError)}`)
    }
    clearActiveDatabase(db)
    throw error
  }
}

/**
 * 取当前活动的数据库实例（未初始化时为 null）。
 * @returns {Database|null} 数据库实例
 */
export function getDatabase() {
  return getActiveDatabase()
}

/**
 * 关闭并清除当前活动的数据库实例。
 * @returns {Promise<void>}
 */
export async function closeDatabase() {
  const db = getActiveDatabase()
  if (!db) {
    return
  }
  clearActiveDatabase(db)
  await db.close()
}

/**
 * 判断数据库是否已初始化且连接可用。
 * @returns {Promise<boolean>} 是否可用
 */
export async function isDatabaseReady() {
  const db = getActiveDatabase()
  if (!db) {
    return false
  }
  return db.isOpen()
}

export default initDatabase
