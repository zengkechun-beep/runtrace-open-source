/**
 * 备份恢复测试（真实 SQLite 文件）。
 * 覆盖：正常恢复 / 恢复前保留副本 / 拒绝无效与高版本备份 /
 * 恢复失败回滚到原数据库 / 活动实例登记 / 恢复后结构校验。
 */

import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { after, afterEach, describe, test } from 'node:test'

import { createBackup, PRESERVE_FILE_PREFIX, restoreDatabase, validateBackupFile } from '../../db/backup.js'
import { Database } from '../../db/database.js'
import { closeDatabase, getDatabase, initDatabase } from '../../db/init.js'
import { clearActiveDatabase } from '../../db/connection-registry.js'
import { DB_SCHEMA_VERSION } from '../../db/config.js'
import { ERROR_CODES } from '../../db/utils/errors.js'
import { cleanupTempDirs } from '../support/temp-db.js'
import { createTestScene } from '../support/test-db.js'

afterEach(async () => {
  try {
    await closeDatabase()
  } catch (error) {
    // 清理阶段忽略
  }
  clearActiveDatabase()
})

after(cleanupTempDirs)

const silentLogger = { info() {}, warn() {}, error() {} }

/**
 * 打开一个已完成 V1 迁移的真实数据库。
 * @param {object} scene 测试场景
 * @returns {Promise<Database>}
 */
async function initSceneDatabase(scene) {
  return initDatabase({
    driver: scene.createDriver(),
    driverFactory: scene.driverFactory,
    config: scene.config,
    logger: silentLogger
  })
}

/**
 * 写入一条用户资料。
 * @param {Database} db 数据库
 * @param {string} id 主键
 * @returns {Promise<void>}
 */
async function insertProfile(db, id) {
  await db.run(
    `INSERT INTO user_profile (id, nickname, created_at, updated_at)
     VALUES (?, ?, '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')`,
    [id, `跑者-${id}`]
  )
}

/**
 * 统计用户资料行数（打开指定文件）。
 * @param {object} scene 测试场景
 * @param {string} filePath 数据库文件
 * @returns {Promise<number>}
 */
async function countProfiles(scene, filePath) {
  const db = new Database({
    driver: scene.createDriver({ path: filePath }),
    config: { ...scene.config, path: filePath },
    driverFactory: scene.driverFactory
  })
  await db.open()
  try {
    const row = await db.get('SELECT COUNT(*) AS total FROM user_profile')
    return row.total
  } finally {
    await db.close()
  }
}

describe('正常恢复', () => {
  test('用备份恢复后回到备份时刻的数据', async () => {
    const scene = createTestScene()
    const db = await initSceneDatabase(scene)
    await insertProfile(db, 'u1')

    const backup = await createBackup({
      db,
      config: scene.config,
      driverFactory: scene.driverFactory,
      logger: silentLogger
    })

    await insertProfile(db, 'u2')
    assert.equal(await countProfiles(scene, scene.config.path), 2)

    const restored = await restoreDatabase(backup.path, {
      config: scene.config,
      driverFactory: scene.driverFactory,
      logger: silentLogger
    })

    assert.equal(await restored.isOpen(), true)
    assert.equal(await restored.getUserVersion(), DB_SCHEMA_VERSION)
    const row = await restored.get('SELECT COUNT(*) AS total FROM user_profile')
    assert.equal(row.total, 1)
    assert.equal(await restored.foreignKeysEnabled(), 1)
    assert.deepEqual(await restored.foreignKeyCheck(), [])
    assert.equal(await restored.quickCheck(), 'ok')

    const objects = await restored.all(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'"
    )
    assert.equal(objects.length, 12)
  })

  test('恢复后登记为活动数据库实例，旧实例已关闭', async () => {
    const scene = createTestScene()
    const previous = await initSceneDatabase(scene)
    await insertProfile(previous, 'u1')
    const backup = await createBackup({
      db: previous,
      config: scene.config,
      driverFactory: scene.driverFactory,
      logger: silentLogger
    })
    await insertProfile(previous, 'u2')

    const restored = await restoreDatabase(backup.path, {
      config: scene.config,
      driverFactory: scene.driverFactory,
      logger: silentLogger
    })

    assert.equal(getDatabase(), restored)
    assert.equal(await previous.isOpen(), false)
  })

  test('恢复前会把当前数据库保留为 runtrace-preserve-*.db', async () => {
    const scene = createTestScene()
    const db = await initSceneDatabase(scene)
    await insertProfile(db, 'u1')
    const backup = await createBackup({
      db,
      config: scene.config,
      driverFactory: scene.driverFactory,
      logger: silentLogger
    })
    await insertProfile(db, 'u2')

    await restoreDatabase(backup.path, {
      config: scene.config,
      driverFactory: scene.driverFactory,
      logger: silentLogger
    })

    const preserved = fs
      .readdirSync(scene.config.backupDir)
      .filter((name) => name.startsWith(PRESERVE_FILE_PREFIX))
    assert.equal(preserved.length, 1)

    const preservedPath = path.join(scene.config.backupDir, preserved[0])
    assert.equal(await countProfiles(scene, preservedPath), 2)

    // 保留副本本身也是结构完整的数据库
    const validation = await validateBackupFile(preservedPath, {
      config: scene.config,
      driverFactory: scene.driverFactory
    })
    assert.equal(validation.tables.length, 12)
  })
})

describe('恢复拒绝场景', () => {
  test('备份文件不存在时拒绝恢复，原数据库不受影响', async () => {
    const scene = createTestScene()
    const db = await initSceneDatabase(scene)
    await insertProfile(db, 'u1')
    await closeDatabase()
    clearActiveDatabase()

    const before = fs.readFileSync(scene.config.path)
    const missing = path.join(scene.directory, 'missing-backup.db')

    await assert.rejects(
      restoreDatabase(missing, {
        config: scene.config,
        driverFactory: scene.driverFactory,
        logger: silentLogger
      }),
      (error) => {
        assert.equal(error.code, ERROR_CODES.BACKUP_FAILED)
        return true
      }
    )

    assert.deepEqual(fs.readFileSync(scene.config.path), before)
    assert.equal(await countProfiles(scene, scene.config.path), 1)
  })

  test('不受支持的高版本备份拒绝恢复', async () => {
    const scene = createTestScene()
    const db = await initSceneDatabase(scene)
    await insertProfile(db, 'u1')
    const backup = await createBackup({
      db,
      config: scene.config,
      driverFactory: scene.driverFactory,
      logger: silentLogger
    })
    await closeDatabase()
    clearActiveDatabase()

    const futurePath = path.join(scene.directory, 'future.db')
    fs.copyFileSync(backup.path, futurePath)
    const future = new Database({
      driver: scene.createDriver({ path: futurePath }),
      config: { ...scene.config, path: futurePath },
      driverFactory: scene.driverFactory
    })
    await future.open()
    await future.setUserVersion(5)
    await future.close()

    const before = fs.readFileSync(scene.config.path)

    await assert.rejects(
      restoreDatabase(futurePath, {
        config: scene.config,
        driverFactory: scene.driverFactory,
        logger: silentLogger
      }),
      (error) => {
        assert.equal(error.code, ERROR_CODES.BACKUP_FAILED)
        assert.match(error.message, /不受当前 App 支持/)
        return true
      }
    )

    assert.deepEqual(fs.readFileSync(scene.config.path), before)
  })

  test('空路径参数被拒绝', async () => {
    const scene = createTestScene()
    await assert.rejects(
      restoreDatabase('   ', { config: scene.config, driverFactory: scene.driverFactory }),
      (error) => {
        assert.equal(error.code, ERROR_CODES.RESTORE_FAILED)
        return true
      }
    )
  })
})

describe('恢复失败与回滚', () => {
  test('恢复后校验失败时回到恢复前的数据库文件', async () => {
    const scene = createTestScene()
    const db = await initSceneDatabase(scene)
    await insertProfile(db, 'u1')
    const backup = await createBackup({
      db,
      config: scene.config,
      driverFactory: scene.driverFactory,
      logger: silentLogger
    })
    await insertProfile(db, 'u2')
    await closeDatabase()
    clearActiveDatabase()

    const before = fs.readFileSync(scene.config.path)

    // 该驱动无法打开数据库，模拟恢复后校验失败
    const brokenDriver = scene.createDriver()
    brokenDriver.open = async () => {
      throw new Error('无法打开数据库')
    }

    await assert.rejects(
      restoreDatabase(backup.path, {
        config: scene.config,
        driver: brokenDriver,
        driverFactory: scene.driverFactory,
        logger: silentLogger
      }),
      (error) => {
        assert.equal(error.code, ERROR_CODES.RESTORE_FAILED)
        return true
      }
    )

    // 文件内容回到恢复前（保留 u1 与 u2 两个用户）
    assert.deepEqual(fs.readFileSync(scene.config.path), before)
    assert.equal(await countProfiles(scene, scene.config.path), 2)
  })

  test('恢复失败后可以继续使用原数据库', async () => {
    const scene = createTestScene()
    const db = await initSceneDatabase(scene)
    await insertProfile(db, 'u1')
    const backup = await createBackup({
      db,
      config: scene.config,
      driverFactory: scene.driverFactory,
      logger: silentLogger
    })
    await insertProfile(db, 'u2')
    await closeDatabase()
    clearActiveDatabase()

    const brokenDriver = scene.createDriver()
    brokenDriver.open = async () => {
      throw new Error('无法打开数据库')
    }
    await assert.rejects(
      restoreDatabase(backup.path, {
        config: scene.config,
        driver: brokenDriver,
        driverFactory: scene.driverFactory,
        logger: silentLogger
      })
    )

    // 重新初始化后原数据库仍然可用，且数据没有丢失
    const reopened = await initDatabase({
      driver: scene.createDriver(),
      driverFactory: scene.driverFactory,
      config: scene.config,
      logger: silentLogger
    })
    const row = await reopened.get('SELECT COUNT(*) AS total FROM user_profile')
    assert.equal(row.total, 2)
    assert.equal(await reopened.getUserVersion(), DB_SCHEMA_VERSION)
  })
})
