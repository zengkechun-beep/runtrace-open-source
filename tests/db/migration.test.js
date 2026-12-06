/**
 * 迁移注册表与迁移执行器测试（真实 SQLite 文件）。
 * 覆盖：注册表校验 / 待执行迁移计算 / 首次建库 / 重复执行 /
 * 版本过高拒绝 / 迁移失败回滚 / user_version 不提前增加 / 升级前备份回调。
 */

import assert from 'node:assert/strict'
import { after, describe, test } from 'node:test'

import { Database } from '../../db/database.js'
import { DatabaseMigrationError, ERROR_CODES } from '../../db/utils/errors.js'
import {
  LATEST_SCHEMA_VERSION,
  MIGRATIONS,
  getPendingMigrations,
  validateMigrationRegistry
} from '../../db/migration/index.js'
import { m0001Initial } from '../../db/migration/migrations/m0001-initial.js'
import { runMigrations } from '../../db/migration/migration-runner.js'
import { cleanupTempDirs } from '../support/temp-db.js'
import { createTestScene } from '../support/test-db.js'

const openDatabases = []

after(async () => {
  for (const db of openDatabases) {
    try {
      await db.close()
    } catch (error) {
      // 清理阶段忽略
    }
  }
  cleanupTempDirs()
})

/**
 * 打开一个空的真实数据库文件。
 * @returns {Promise<Database>}
 */
async function openEmptyDatabase() {
  const scene = createTestScene()
  const db = new Database({
    driver: scene.createDriver(),
    config: scene.config,
    driverFactory: scene.driverFactory
  })
  await db.open()
  openDatabases.push(db)
  return db
}

/**
 * 统计用户表与索引。
 * @param {Database} db 数据库
 * @returns {Promise<{tables: string[], indexes: string[]}>}
 */
async function listSchemaObjects(db) {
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
 * 构造一个假的迁移。
 * @param {number} version 版本号
 * @param {string[]} statements 迁移执行的 SQL
 * @param {Error|null} [failure] 执行完 SQL 后抛出的错误
 * @returns {object} 迁移对象
 */
function createFakeMigration(version, statements, failure = null) {
  return {
    version,
    name: `fake-v${version}`,
    description: `测试用迁移 V${version}`,
    async up({ db }) {
      for (const sql of statements) {
        await db.run(sql)
      }
      if (failure) {
        throw failure
      }
    }
  }
}

describe('迁移注册表', () => {
  test('内置注册表合法且目标版本与配置一致', () => {
    const registry = validateMigrationRegistry(MIGRATIONS)
    assert.equal(registry.targetVersion, LATEST_SCHEMA_VERSION)
    assert.equal(registry.migrations.length, LATEST_SCHEMA_VERSION)
    assert.deepEqual(
      registry.migrations.map((migration) => migration.version),
      Array.from({ length: LATEST_SCHEMA_VERSION }, (_, index) => index + 1)
    )
  })

  test('重复版本被拒绝', () => {
    assert.throws(
      () => validateMigrationRegistry([m0001Initial, m0001Initial], { expectedVersion: 1 }),
      /重复/
    )
  })

  test('缺少中间版本被拒绝', () => {
    assert.throws(
      () =>
        validateMigrationRegistry(
          [m0001Initial, createFakeMigration(3, ['CREATE TABLE t3 (id TEXT)'])],
          { expectedVersion: 3 }
        ),
      /连续/
    )
  })

  test('版本必须从 1 开始', () => {
    assert.throws(
      () =>
        validateMigrationRegistry([createFakeMigration(2, ['CREATE TABLE t2 (id TEXT)'])], {
          expectedVersion: 2
        }),
      /从 V1 开始连续升序/
    )
  })

  test('迁移必须具备 up 函数', () => {
    assert.throws(
      () =>
        validateMigrationRegistry([{ version: 1, name: 'broken' }], { expectedVersion: 1 }),
      /up/
    )
  })

  test('迁移必须具备名称', () => {
    assert.throws(
      () => validateMigrationRegistry([{ version: 1, up: async () => {} }], { expectedVersion: 1 }),
      /name/
    )
  })

  test('最新迁移版本与 App 支持版本不一致时被拒绝', () => {
    assert.throws(
      () => validateMigrationRegistry(MIGRATIONS, { expectedVersion: LATEST_SCHEMA_VERSION + 1 }),
      /版本/
    )
  })

  test('待执行迁移按版本计算', () => {
    assert.deepEqual(
      getPendingMigrations(0).map((migration) => migration.version),
      MIGRATIONS.map((migration) => migration.version)
    )
    assert.deepEqual(getPendingMigrations(LATEST_SCHEMA_VERSION), [])
    assert.deepEqual(getPendingMigrations(0, MIGRATIONS), MIGRATIONS)
  })
})

describe('首次建库迁移', () => {
  test('V1 迁移创建 12 张表、18 个索引并写入 user_version', async () => {
    const db = await openEmptyDatabase()

    const result = await runMigrations(db, { targetVersion: 1, migrations: [m0001Initial] })

    assert.equal(result.fromVersion, 0)
    assert.equal(result.toVersion, 1)
    assert.deepEqual(result.applied.map((item) => item.version), [1])

    const objects = await listSchemaObjects(db)
    assert.equal(objects.tables.length, 12)
    assert.equal(objects.indexes.length, 18)
    assert.equal(await db.getUserVersion(), 1)
    assert.equal(await db.foreignKeysEnabled(), 1)
    assert.deepEqual(await db.foreignKeyCheck(), [])
  })

  test('已是最新版本时不重复执行迁移', async () => {
    const db = await openEmptyDatabase()
    const options = { targetVersion: 1, migrations: [m0001Initial] }
    await runMigrations(db, options)

    const second = await runMigrations(db, options)

    assert.deepEqual(second.applied, [])
    assert.equal(second.fromVersion, 1)
    assert.equal(second.toVersion, 1)
    assert.equal(await db.getUserVersion(), 1)
  })

  test('全部迁移执行后版本等于 LATEST_SCHEMA_VERSION 且 12 张表都在', async () => {
    const db = await openEmptyDatabase()

    const result = await runMigrations(db)

    assert.equal(result.toVersion, LATEST_SCHEMA_VERSION)
    assert.deepEqual(
      result.applied.map((item) => item.version),
      Array.from({ length: LATEST_SCHEMA_VERSION }, (_, index) => index + 1)
    )
    assert.equal(await db.getUserVersion(), LATEST_SCHEMA_VERSION)
    const objects = await listSchemaObjects(db)
    assert.equal(objects.tables.length, 12)
    assert.equal(objects.indexes.length, 18)
    assert.deepEqual(await db.foreignKeyCheck(), [])
  })

  test('V1 迁移的 down() 明确拒绝自动降级', () => {
    assert.throws(() => m0001Initial.down({ db: null }), DatabaseMigrationError)
    assert.throws(() => m0001Initial.down({ db: null }), /降级/)
  })

  test('数据库版本高于 App 支持版本时拒绝打开', async () => {
    const db = await openEmptyDatabase()
    const options = { targetVersion: 1, migrations: [m0001Initial] }
    await runMigrations(db, options)
    await db.setUserVersion(5)

    await assert.rejects(runMigrations(db, options), (error) => {
      assert.ok(error instanceof DatabaseMigrationError)
      assert.equal(error.code, ERROR_CODES.VERSION_UNSUPPORTED)
      assert.match(error.message, /拒绝/)
      return true
    })

    assert.equal(await db.getUserVersion(), 5)
  })
})

describe('迁移失败与回滚', () => {
  test('迁移中途失败：回滚、不留下半成品表、user_version 不增加', async () => {
    const db = await openEmptyDatabase()
    const failure = new Error('故意让迁移失败')
    const migrations = [
      createFakeMigration(1, ['CREATE TABLE half_done (id TEXT PRIMARY KEY)'], failure)
    ]

    await assert.rejects(runMigrations(db, { targetVersion: 1, migrations }), (error) => {
      assert.ok(error instanceof DatabaseMigrationError)
      assert.equal(error.cause, failure)
      assert.match(error.message, /故意让迁移失败/)
      return true
    })

    const objects = await listSchemaObjects(db)
    assert.deepEqual(objects.tables, [])
    assert.deepEqual(objects.indexes, [])
    assert.equal(await db.getUserVersion(), 0)
    assert.equal(await db.foreignKeysEnabled(), 1)
  })

  test('多版本迁移中后一版本失败：前一版本保留、版本号停在前一版本', async () => {
    const v1 = createFakeMigration(1, [
      'CREATE TABLE ok_v1 (id TEXT PRIMARY KEY, value TEXT)',
      "INSERT INTO ok_v1 (id, value) VALUES ('a', 'kept')"
    ])
    const v2Failure = new Error('V2 失败')
    const v2 = createFakeMigration(2, ['CREATE TABLE ok_v2 (id TEXT PRIMARY KEY)'], v2Failure)

    const db = await openEmptyDatabase()
    await runMigrations(db, { targetVersion: 1, migrations: [v1] })

    await assert.rejects(
      runMigrations(db, { targetVersion: 2, migrations: [v1, v2] }),
      DatabaseMigrationError
    )

    assert.equal(await db.getUserVersion(), 1)
    const objects = await listSchemaObjects(db)
    assert.ok(objects.tables.includes('ok_v1'))
    assert.equal(objects.tables.includes('ok_v2'), false)
    const row = await db.get('SELECT value FROM ok_v1')
    assert.deepEqual(row, { value: 'kept' })
  })

  test('失败后可以重新执行迁移并成功', async () => {
    const db = await openEmptyDatabase()
    const failing = [
      createFakeMigration(1, ['CREATE TABLE retry_table (id TEXT PRIMARY KEY)'], new Error('首次失败'))
    ]
    await assert.rejects(runMigrations(db, { targetVersion: 1, migrations: failing }))

    const healthy = [createFakeMigration(1, ['CREATE TABLE retry_table (id TEXT PRIMARY KEY)'])]
    const result = await runMigrations(db, { targetVersion: 1, migrations: healthy })

    assert.equal(result.toVersion, 1)
    assert.equal(await db.getUserVersion(), 1)
  })
})

describe('升级前备份回调', () => {
  test('首次建库不调用备份回调', async () => {
    const db = await openEmptyDatabase()
    const calls = []

    await runMigrations(db, {
      beforeUpgrade: async (context) => {
        calls.push(context)
      }
    })

    assert.equal(calls.length, 0)
  })

  test('已有版本升级前调用备份回调，并传入当前版本', async () => {
    const v1 = createFakeMigration(1, ['CREATE TABLE step_one (id TEXT PRIMARY KEY)'])
    const v2 = createFakeMigration(2, ['CREATE TABLE step_two (id TEXT PRIMARY KEY)'])
    const db = await openEmptyDatabase()
    await runMigrations(db, { targetVersion: 1, migrations: [v1] })

    const calls = []
    const result = await runMigrations(db, {
      targetVersion: 2,
      migrations: [v1, v2],
      beforeUpgrade: async (context) => {
        calls.push(context)
        return { path: 'fake-backup.db' }
      }
    })

    assert.equal(calls.length, 1)
    assert.equal(calls[0].fromVersion, 1)
    assert.deepEqual(result.applied.map((item) => item.version), [2])
    assert.deepEqual(result.backup, { path: 'fake-backup.db' })
  })

  test('备份失败时阻止迁移', async () => {
    const v1 = createFakeMigration(1, ['CREATE TABLE step_one (id TEXT PRIMARY KEY)'])
    const v2 = createFakeMigration(2, ['CREATE TABLE step_two (id TEXT PRIMARY KEY)'])
    const db = await openEmptyDatabase()
    await runMigrations(db, { targetVersion: 1, migrations: [v1] })

    await assert.rejects(
      runMigrations(db, {
        targetVersion: 2,
        migrations: [v1, v2],
        beforeUpgrade: async () => {
          throw new Error('磁盘空间不足')
        }
      }),
      /磁盘空间不足/
    )

    assert.equal(await db.getUserVersion(), 1)
    const objects = await listSchemaObjects(db)
    assert.equal(objects.tables.includes('step_two'), false)
  })
})
