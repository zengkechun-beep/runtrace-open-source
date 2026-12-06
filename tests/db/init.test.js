/**
 * 数据库初始化测试（真实 SQLite 文件）。
 * 覆盖：首次建库 / 自动创建目录 / 重复调用 / 版本预检 / 升级端到端（含自动备份）/
 * 备份失败阻止升级 / 无 plus 环境报错 / 初始化失败关闭连接 / 活动实例登记。
 */

import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { after, afterEach, describe, test } from 'node:test'

import {
  closeDatabase,
  getDatabase,
  initDatabase,
  isDatabaseReady
} from '../../db/init.js'
import { clearActiveDatabase } from '../../db/connection-registry.js'
import { DB_SCHEMA_VERSION } from '../../db/config.js'
import { MIGRATIONS } from '../../db/migration/index.js'
import { m0001Initial } from '../../db/migration/migrations/m0001-initial.js'
import { runMigrations } from '../../db/migration/migration-runner.js'
import { Database } from '../../db/database.js'
import {
  DatabaseMigrationError,
  DatabaseOpenError,
  ERROR_CODES
} from '../../db/utils/errors.js'
import { cleanupTempDirs } from '../support/temp-db.js'
import { createTestConfig, createTestScene } from '../support/test-db.js'

afterEach(async () => {
  try {
    await closeDatabase()
  } catch (error) {
    // 清理阶段忽略
  }
  clearActiveDatabase()
})

after(cleanupTempDirs)

/**
 * 日志收集器（避免测试输出噪音）。
 * @returns {{info: Function, warn: Function, error: Function, messages: string[]}}
 */
function createLogger() {
  const messages = []
  return {
    messages,
    info: (message) => messages.push(`info:${message}`),
    warn: (message) => messages.push(`warn:${message}`),
    error: (message) => messages.push(`error:${message}`)
  }
}

/**
 * 统计表与索引名称。
 * @param {Database} db 数据库
 * @returns {Promise<{tables: string[], indexes: string[]}>}
 */
async function listObjects(db) {
  const tables = await db.all(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name"
  )
  const indexes = await db.all(
    "SELECT name FROM sqlite_master WHERE type = 'index' AND name NOT LIKE 'sqlite_%' ORDER BY name"
  )
  return {
    tables: tables.map((row) => row.name),
    indexes: indexes.map((row) => row.name)
  }
}

/**
 * 列出备份目录中的备份文件。
 * @param {string} backupDir 备份目录
 * @returns {string[]} 文件名
 */
function listBackupFiles(backupDir) {
  if (!fs.existsSync(backupDir)) {
    return []
  }
  return fs.readdirSync(backupDir).sort()
}

describe('首次初始化', () => {
  test('空数据库首次初始化创建 12 张表、18 个索引并写入当前结构版本', async () => {
    const scene = createTestScene()
    const logger = createLogger()

    const db = await initDatabase({
      driver: scene.createDriver(),
      driverFactory: scene.driverFactory,
      config: scene.config,
      logger
    })

    assert.equal(fs.existsSync(scene.config.path), true)
    const objects = await listObjects(db)
    assert.equal(objects.tables.length, 12)
    assert.equal(objects.indexes.length, 18)
    assert.equal(await db.getUserVersion(), DB_SCHEMA_VERSION)
    assert.equal(await db.foreignKeysEnabled(), 1)
    assert.deepEqual(await db.foreignKeyCheck(), [])
    assert.equal(await db.quickCheck(), 'ok')

    assert.equal(getDatabase(), db)
    assert.equal(await isDatabaseReady(), true)
    assert.ok(logger.messages.some((message) => message.includes('首次建库')))
  })

  test('初始化会自动创建缺失的父目录', async () => {
    const scene = createTestScene()
    const nestedPath = path.join(scene.directory, 'nested', 'deeper', 'runtrace.db')
    const config = createTestConfig(scene.directory, { path: nestedPath })

    const db = await initDatabase({
      driver: scene.createDriver({ path: nestedPath }),
      driverFactory: scene.driverFactory,
      config
    })

    assert.equal(fs.existsSync(nestedPath), true)
    assert.equal((await listObjects(db)).tables.length, 12)
  })

  test('重复初始化复用同一个实例，不重复建表', async () => {
    const scene = createTestScene()
    const first = await initDatabase({
      driver: scene.createDriver(),
      driverFactory: scene.driverFactory,
      config: scene.config
    })
    await first.run(
      "INSERT INTO user_profile (id, nickname, created_at, updated_at) VALUES ('u1', '跑者', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')"
    )

    const second = await initDatabase({ config: scene.config })

    assert.equal(second, first)
    assert.equal(await second.getUserVersion(), DB_SCHEMA_VERSION)
    const row = await second.get('SELECT COUNT(*) AS total FROM user_profile')
    assert.equal(row.total, 1)
  })

  test('force 重新初始化不会破坏已有数据', async () => {
    const scene = createTestScene()
    await initDatabase({
      driver: scene.createDriver(),
      driverFactory: scene.driverFactory,
      config: scene.config
    })
    const first = getDatabase()
    await first.run(
      "INSERT INTO user_profile (id, nickname, created_at, updated_at) VALUES ('u1', '跑者', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')"
    )

    const again = await initDatabase({
      driver: scene.createDriver(),
      driverFactory: scene.driverFactory,
      config: scene.config,
      force: true
    })

    assert.equal(await again.getUserVersion(), DB_SCHEMA_VERSION)
    const row = await again.get('SELECT COUNT(*) AS total FROM user_profile')
    assert.equal(row.total, 1)
  })
})

describe('初始化环境与版本预检', () => {
  test('没有驱动且没有 plus 环境时明确报错', async () => {
    const scene = createTestScene()

    await assert.rejects(
      initDatabase({ config: scene.config }),
      (error) => {
        assert.ok(error instanceof DatabaseOpenError)
        assert.equal(error.code, ERROR_CODES.UNSUPPORTED_ENV)
        return true
      }
    )
    assert.equal(getDatabase(), null)
  })

  test('数据库版本高于 App 支持版本时拒绝初始化', async () => {
    const scene = createTestScene()

    // 手工建一个高于当前支持版本的数据库
    const raw = new Database({
      driver: scene.createDriver(),
      config: scene.config,
      driverFactory: scene.driverFactory
    })
    await raw.open()
    await runMigrations(raw)
    await raw.run(
      "INSERT INTO user_profile (id, nickname, created_at, updated_at) VALUES ('u1', '跑者', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')"
    )
    await raw.setUserVersion(DB_SCHEMA_VERSION + 1)
    await raw.close()

    await assert.rejects(
      initDatabase({
        driver: scene.createDriver(),
        driverFactory: scene.driverFactory,
        config: scene.config
      }),
      (error) => {
        assert.ok(error instanceof DatabaseMigrationError)
        assert.equal(error.code, ERROR_CODES.VERSION_UNSUPPORTED)
        return true
      }
    )
    assert.equal(getDatabase(), null)

    // 原数据没有被破坏
    const check = new Database({
      driver: scene.createDriver(),
      config: scene.config,
      driverFactory: scene.driverFactory
    })
    await check.open()
    assert.equal(await check.getUserVersion(), DB_SCHEMA_VERSION + 1)
    const row = await check.get('SELECT nickname FROM user_profile')
    assert.equal(row.nickname, '跑者')
    await check.close()
  })

  test('版本为 0 但已存在表时拒绝初始化，避免覆盖未知数据', async () => {
    const scene = createTestScene()
    const raw = new Database({
      driver: scene.createDriver(),
      config: scene.config,
      driverFactory: scene.driverFactory
    })
    await raw.open()
    await raw.run('CREATE TABLE legacy_data (id TEXT PRIMARY KEY, value TEXT)')
    await raw.close()

    await assert.rejects(
      initDatabase({
        driver: scene.createDriver(),
        driverFactory: scene.driverFactory,
        config: scene.config
      }),
      (error) => {
        assert.equal(error.code, ERROR_CODES.SCHEMA_INCOMPLETE)
        assert.match(error.message, /无法判断结构版本|停止初始化/)
        return true
      }
    )
    assert.equal(getDatabase(), null)
  })

  test('只存在 Android 内置 android_metadata 表时仍按空库初始化', async () => {
    const scene = createTestScene()
    const raw = new Database({
      driver: scene.createDriver(),
      config: scene.config,
      driverFactory: scene.driverFactory
    })
    await raw.open()
    // Android 平台 SQLiteDatabase 会自动创建该表；它不属于应用结构
    await raw.run('CREATE TABLE android_metadata (locale TEXT)')
    await raw.run("INSERT INTO android_metadata (locale) VALUES ('zh_CN')")
    await raw.close()

    const db = await initDatabase({
      driver: scene.createDriver(),
      driverFactory: scene.driverFactory,
      config: scene.config
    })

    const { tables, indexes } = await listObjects(db)
    assert.equal(tables.filter((name) => name !== 'android_metadata').length, 12)
    assert.equal(indexes.length, 18)
    assert.equal(await db.getUserVersion(), DB_SCHEMA_VERSION)
    // 内置表本身必须保留，不能被迁移或校验删除
    const metadata = await db.get('SELECT locale FROM android_metadata')
    assert.equal(metadata.locale, 'zh_CN')
  })

  test('已有最新版本数据库再次初始化不产生备份', async () => {
    const scene = createTestScene()
    await initDatabase({
      driver: scene.createDriver(),
      driverFactory: scene.driverFactory,
      config: scene.config
    })
    await closeDatabase()
    clearActiveDatabase()

    await initDatabase({
      driver: scene.createDriver(),
      driverFactory: scene.driverFactory,
      config: scene.config
    })

    assert.deepEqual(listBackupFiles(scene.config.backupDir), [])
  })
})

describe('升级端到端（含自动备份）', () => {
  /**
   * 建立一个模拟旧版本 App 的 V1 数据库。
   * @param {object} scene 测试场景
   * @param {object} [logger] 日志收集器
   * @returns {Promise<{ db: object }>}
   */
  async function initV1Database(scene, logger) {
    const v1Config = { ...scene.config, schemaVersion: 1 }
    const db = await initDatabase({
      driver: scene.createDriver(),
      driverFactory: scene.driverFactory,
      config: v1Config,
      migrations: [m0001Initial],
      logger
    })
    return { db }
  }

  test('从 V1 升级到 V2：自动备份、数据保留、版本与结构正确', async () => {
    const scene = createTestScene()
    const logger = createLogger()

    // 1. 建立 V1 数据库并写入一条完赛记录
    const { db: v1 } = await initV1Database(scene, logger)
    await v1.run(
      `INSERT INTO race_records (id, event_name, race_date, project_name, distance_km, finish_time_seconds, source_type, created_at, updated_at)
       VALUES ('r1', '测试马拉松', '2026-03-01', '全程马拉松', 42.195, 12345, 'manual', '2026-03-02T00:00:00.000Z', '2026-03-02T00:00:00.000Z')`
    )
    await closeDatabase()
    clearActiveDatabase()

    // 2. 用当前版本（V2）的配置与真实迁移重新初始化
    const upgraded = await initDatabase({
      driver: scene.createDriver(),
      driverFactory: scene.driverFactory,
      config: scene.config,
      migrations: MIGRATIONS,
      logger
    })

    assert.equal(await upgraded.getUserVersion(), DB_SCHEMA_VERSION)
    const backups = listBackupFiles(scene.config.backupDir)
    assert.equal(backups.length, 1)
    assert.match(backups[0], /^runtrace-v1-\d{8}T\d{9}Z\.db$/)

    // 3. 数据保留、V2 新增的删除标记列已存在
    const record = await upgraded.get('SELECT event_name FROM race_records WHERE id = ?', ['r1'])
    assert.equal(record.event_name, '测试马拉松')
    const categoryColumns = await upgraded.all('PRAGMA table_info(race_categories)')
    assert.equal(categoryColumns.some((column) => column.name === 'deleted_at'), true)

    // 4. 备份文件本身也是一个可打开的 V1 数据库
    const { validateBackupFile } = await import('../../db/backup.js')
    const validation = await validateBackupFile(path.join(scene.config.backupDir, backups[0]), {
      config: scene.config,
      driverFactory: scene.driverFactory
    })
    assert.equal(validation.userVersion, 1)
    assert.equal(validation.tables.length, 12)

    assert.ok(logger.messages.some((message) => message.includes('数据库已升级')))
  })

  test('从 V2 升级周边字段时保留赛事私人相册与照片', async () => {
    const scene = createTestScene()
    const old = await initDatabase({
      driver: scene.createDriver(), driverFactory: scene.driverFactory,
      config: { ...scene.config, schemaVersion: 2 }, migrations: MIGRATIONS.slice(0, 2),
      logger: createLogger()
    })
    const stamp = '2026-01-01T00:00:00.000Z'
    await old.run(
      `INSERT INTO events (id, name, city, event_status, verification_status, is_custom, created_at, updated_at)
       VALUES ('e1', '旧赛事', '广州', 'completed', 'pending', 1, ?, ?)`, [stamp, stamp]
    )
    await old.run(
      'INSERT INTO albums (id, event_id, name, created_at, updated_at) VALUES (?, ?, ?, ?, ?)',
      ['a1', 'e1', '我的赛事相册', stamp, stamp]
    )
    await old.run(
      'INSERT INTO photos (id, album_id, file_path, sort_order, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
      ['p1', 'a1', '_doc/albums/memory.jpg', 0, stamp, stamp]
    )
    await closeDatabase()
    clearActiveDatabase()

    const upgraded = await initDatabase({
      driver: scene.createDriver(), driverFactory: scene.driverFactory,
      config: scene.config, migrations: MIGRATIONS, logger: createLogger()
    })
    assert.equal(await upgraded.getUserVersion(), DB_SCHEMA_VERSION)
    assert.equal((await upgraded.get('SELECT nearby_places FROM events WHERE id = ?', ['e1'])).nearby_places, '[]')
    assert.equal((await upgraded.get('SELECT event_id FROM albums WHERE id = ?', ['a1'])).event_id, 'e1')
    assert.equal((await upgraded.get('SELECT file_path FROM photos WHERE id = ?', ['p1'])).file_path, '_doc/albums/memory.jpg')
  })

  test('备份失败时阻止升级，原数据库保持可用', async () => {
    const scene = createTestScene()

    await initV1Database(scene)
    await closeDatabase()
    clearActiveDatabase()

    // 主库驱动在复制文件时失败，模拟磁盘只读 / 空间不足
    const brokenDriver = scene.createDriver()
    brokenDriver.copyFile = async () => {
      throw new Error('磁盘只读')
    }

    await assert.rejects(
      initDatabase({
        driver: brokenDriver,
        driverFactory: scene.driverFactory,
        config: scene.config,
        migrations: MIGRATIONS
      }),
      /磁盘只读|备份/
    )
    assert.equal(getDatabase(), null)

    // 版本仍是 V1，且 V2 新增的列没有被写入
    const check = new Database({
      driver: scene.createDriver(),
      config: scene.config,
      driverFactory: scene.driverFactory
    })
    await check.open()
    assert.equal(await check.getUserVersion(), 1)
    const columns = await check.all('PRAGMA table_info(race_categories)')
    assert.equal(columns.some((column) => column.name === 'deleted_at'), false)
    await check.close()
  })
})

describe('初始化失败后的状态', () => {
  test('迁移失败时关闭连接且不登记活动实例', async () => {
    const scene = createTestScene()
    const broken = {
      version: 1,
      name: 'broken-initial',
      async up({ db }) {
        await db.run('CREATE TABLE half_created (id TEXT PRIMARY KEY)')
        throw new Error('建表脚本中断')
      }
    }
    const driver = scene.createDriver()
    const v1Config = { ...scene.config, schemaVersion: 1 }

    await assert.rejects(
      initDatabase({
        driver,
        driverFactory: scene.driverFactory,
        config: v1Config,
        migrations: [broken]
      }),
      /建表脚本中断/
    )

    assert.equal(await driver.isOpen(), false)
    assert.equal(getDatabase(), null)
    assert.equal(await isDatabaseReady(), false)

    // 数据库中没有残留半成品表，也没有被标记为已迁移
    const check = new Database({
      driver: scene.createDriver(),
      config: scene.config,
      driverFactory: scene.driverFactory
    })
    await check.open()
    const tables = await check.all(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'"
    )
    assert.deepEqual(tables, [])
    assert.equal(await check.getUserVersion(), 0)
    await check.close()
  })

  test('closeDatabase 关闭并清除活动实例', async () => {
    const scene = createTestScene()
    const db = await initDatabase({
      driver: scene.createDriver(),
      driverFactory: scene.driverFactory,
      config: scene.config
    })
    assert.equal(await db.isOpen(), true)

    await closeDatabase()

    assert.equal(getDatabase(), null)
    assert.equal(await isDatabaseReady(), false)
    assert.equal(await db.isOpen(), false)
    // 再次关闭不应抛错
    await closeDatabase()
  })

  test('使用不同驱动实例再次初始化会关闭旧实例', async () => {
    const scene = createTestScene()
    const first = await initDatabase({
      driver: scene.createDriver(),
      driverFactory: scene.driverFactory,
      config: scene.config
    })

    const second = await initDatabase({
      driver: scene.createDriver(),
      driverFactory: scene.driverFactory,
      config: scene.config
    })

    assert.notEqual(second, first)
    assert.equal(await first.isOpen(), false)
    assert.equal(await second.isOpen(), true)
    assert.equal(getDatabase(), second)
  })
})

describe('迁移注册表与配置一致性', () => {
  test('默认迁移列表与 DB_SCHEMA_VERSION 一致', () => {
    assert.equal(MIGRATIONS.length, DB_SCHEMA_VERSION)
    assert.deepEqual(
      MIGRATIONS.map((migration) => migration.version),
      Array.from({ length: DB_SCHEMA_VERSION }, (_, index) => index + 1)
    )
  })
})
