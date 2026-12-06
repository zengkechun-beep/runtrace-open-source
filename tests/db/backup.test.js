/**
 * 备份测试（真实 SQLite 文件）。
 * 覆盖：文件名生成与解析 / 备份创建与独立校验 / 拒绝无效备份 /
 * 版本范围校验 / 清理旧备份保留 3 份 / 清理失败只告警。
 */

import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { after, afterEach, describe, test } from 'node:test'

import {
  BACKUP_FILE_PATTERN,
  PRESERVE_FILE_PREFIX,
  buildBackupFileName,
  createBackup,
  parseBackupFileName,
  pruneBackups,
  validateBackupFile
} from '../../db/backup.js'
import { Database } from '../../db/database.js'
import { closeDatabase, initDatabase } from '../../db/init.js'
import { clearActiveDatabase } from '../../db/connection-registry.js'
import { DB_SCHEMA_VERSION } from '../../db/config.js'
import { ERROR_CODES } from '../../db/utils/errors.js'
import { normalizePath } from '../../db/utils/paths.js'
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
    logger: { info() {}, warn() {}, error() {} }
  })
}

/**
 * 在数据库里写入一条用户资料，用于验证备份内容。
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

describe('备份文件名', () => {
  test('文件名包含版本与 UTC 时间戳', () => {
    const name = buildBackupFileName(1, new Date('2026-11-16T13:35:40.123Z'))
    assert.equal(name, 'runtrace-v1-20261116T133540123Z.db')
    assert.equal(BACKUP_FILE_PATTERN.test(name), true)
  })

  test('文件名可以被解析回版本与时间戳', () => {
    const name = buildBackupFileName(7, new Date('2026-01-02T03:04:05.006Z'))
    assert.deepEqual(parseBackupFileName(name), {
      version: 7,
      stamp: '20260102T030405006Z'
    })
  })

  test('非备份文件名返回 null', () => {
    for (const name of [
      'runtrace.db',
      'runtrace-v1.db',
      'runtrace-v1-20261116.db',
      `${PRESERVE_FILE_PREFIX}20261116T133540123Z.db`,
      'runtrace-v1-20261116T133540123Z.db.bak',
      ''
    ]) {
      assert.equal(parseBackupFileName(name), null, `不应解析：${name}`)
    }
  })

  test('版本号不合法时拒绝生成文件名', () => {
    assert.throws(() => buildBackupFileName(-1), /版本号不合法/)
    assert.throws(() => buildBackupFileName('1'), /版本号不合法/)
    assert.throws(() => buildBackupFileName(1.5), /版本号不合法/)
  })
})

describe('创建备份', () => {
  test('备份文件存在、可被独立 SQLite 连接打开并保留结构', async () => {
    const scene = createTestScene()
    const db = await initSceneDatabase(scene)
    await insertProfile(db, 'u1')

    const backup = await createBackup({
      db,
      config: scene.config,
      driverFactory: scene.driverFactory,
      logger: { info() {}, warn() {}, error() {} }
    })

    assert.equal(fs.existsSync(backup.path), true)
    assert.equal(backup.version, DB_SCHEMA_VERSION)
    assert.ok(backup.size > 0)
    assert.equal(
      normalizePath(path.dirname(backup.path)),
      normalizePath(scene.config.backupDir)
    )

    const validation = await validateBackupFile(backup.path, {
      config: scene.config,
      driverFactory: scene.driverFactory
    })
    assert.equal(validation.userVersion, DB_SCHEMA_VERSION)
    assert.equal(validation.tables.length, 12)
    assert.equal(validation.indexes.length, 18)
  })

  test('备份内容与备份时刻的数据库一致', async () => {
    const scene = createTestScene()
    const db = await initSceneDatabase(scene)
    await insertProfile(db, 'u1')

    const backup = await createBackup({
      db,
      config: scene.config,
      driverFactory: scene.driverFactory,
      logger: { info() {}, warn() {}, error() {} }
    })
    await insertProfile(db, 'u2')

    const backupDb = new Database({
      driver: scene.createDriver({ path: backup.path }),
      config: { ...scene.config, path: backup.path },
      driverFactory: scene.driverFactory
    })
    await backupDb.open()
    const row = await backupDb.get('SELECT COUNT(*) AS total FROM user_profile')
    assert.equal(row.total, 1)
    await backupDb.close()
  })

  test('创建备份后原数据库重新打开且数据可读', async () => {
    const scene = createTestScene()
    const db = await initSceneDatabase(scene)
    await insertProfile(db, 'u1')

    await createBackup({
      db,
      config: scene.config,
      driverFactory: scene.driverFactory,
      logger: { info() {}, warn() {}, error() {} }
    })

    assert.equal(await db.isOpen(), true)
    const row = await db.get('SELECT COUNT(*) AS total FROM user_profile')
    assert.equal(row.total, 1)
    assert.equal(await db.getUserVersion(), DB_SCHEMA_VERSION)
  })

  test('没有数据库实例时拒绝创建备份', async () => {
    const scene = createTestScene()
    await assert.rejects(createBackup({ db: null, config: scene.config }), (error) => {
      assert.equal(error.code, ERROR_CODES.BACKUP_FAILED)
      return true
    })
  })

  test('复制文件失败时抛出备份错误且不留下无效文件', async () => {
    const scene = createTestScene()
    const db = await initSceneDatabase(scene)

    const brokenDriver = db.driver
    brokenDriver.copyFile = async () => {
      throw new Error('磁盘只读')
    }

    await assert.rejects(
      createBackup({ db, config: scene.config, driverFactory: scene.driverFactory }),
      (error) => {
        assert.equal(error.code, ERROR_CODES.BACKUP_FAILED)
        assert.match(error.message, /磁盘只读/)
        return true
      }
    )
    assert.deepEqual(
      fs.existsSync(scene.config.backupDir) ? fs.readdirSync(scene.config.backupDir) : [],
      []
    )
  })
})

describe('校验备份文件', () => {
  test('文件不存在时拒绝', async () => {
    const scene = createTestScene()
    const missing = path.join(scene.directory, 'missing.db')

    await assert.rejects(
      validateBackupFile(missing, { config: scene.config, driverFactory: scene.driverFactory }),
      (error) => {
        assert.equal(error.code, ERROR_CODES.BACKUP_FAILED)
        assert.match(error.message, /不存在/)
        return true
      }
    )
  })

  test('空文件被拒绝', async () => {
    const scene = createTestScene()
    const emptyPath = path.join(scene.directory, 'empty.db')
    fs.writeFileSync(emptyPath, '')

    await assert.rejects(
      validateBackupFile(emptyPath, { config: scene.config, driverFactory: scene.driverFactory }),
      (error) => {
        assert.equal(error.code, ERROR_CODES.BACKUP_FAILED)
        assert.match(error.message, /为空/)
        return true
      }
    )
  })

  test('不是 SQLite 数据库的文件被拒绝', async () => {
    const scene = createTestScene()
    const garbagePath = path.join(scene.directory, 'garbage.db')
    fs.writeFileSync(garbagePath, '这不是一个 SQLite 数据库文件，只是普通文本。'.repeat(20))

    await assert.rejects(
      validateBackupFile(garbagePath, { config: scene.config, driverFactory: scene.driverFactory }),
      (error) => {
        assert.equal(error.code, ERROR_CODES.BACKUP_FAILED)
        return true
      }
    )
  })

  test('版本与期望不一致时拒绝', async () => {
    const scene = createTestScene()
    const db = await initSceneDatabase(scene)
    const backup = await createBackup({
      db,
      config: scene.config,
      driverFactory: scene.driverFactory,
      logger: { info() {}, warn() {}, error() {} }
    })

    await assert.rejects(
      validateBackupFile(backup.path, {
        config: scene.config,
        driverFactory: scene.driverFactory,
        expectedVersion: DB_SCHEMA_VERSION + 1
      }),
      (error) => {
        assert.equal(error.code, ERROR_CODES.BACKUP_FAILED)
        assert.match(error.message, new RegExp(`期望 ${DB_SCHEMA_VERSION + 1}`))
        return true
      }
    )
  })

  test('版本高于 App 支持范围的备份被拒绝', async () => {
    const scene = createTestScene()
    const db = await initSceneDatabase(scene)
    const backup = await createBackup({
      db,
      config: scene.config,
      driverFactory: scene.driverFactory,
      logger: { info() {}, warn() {}, error() {} }
    })

    // 把备份副本的版本改成 5，模拟来自更新版本 App 的备份
    const futurePath = path.join(scene.directory, 'future.db')
    fs.copyFileSync(backup.path, futurePath)
    const futureDb = new Database({
      driver: scene.createDriver({ path: futurePath }),
      config: { ...scene.config, path: futurePath },
      driverFactory: scene.driverFactory
    })
    await futureDb.open()
    await futureDb.setUserVersion(5)
    await futureDb.close()

    await assert.rejects(
      validateBackupFile(futurePath, { config: scene.config, driverFactory: scene.driverFactory }),
      (error) => {
        assert.equal(error.code, ERROR_CODES.BACKUP_FAILED)
        assert.match(error.message, /不受当前 App 支持/)
        return true
      }
    )
  })

  test('结构不完整的备份被拒绝', async () => {
    const scene = createTestScene()
    const db = await initSceneDatabase(scene)
    const backup = await createBackup({
      db,
      config: scene.config,
      driverFactory: scene.driverFactory,
      logger: { info() {}, warn() {}, error() {} }
    })

    const brokenPath = path.join(scene.directory, 'broken.db')
    fs.copyFileSync(backup.path, brokenPath)
    const broken = new Database({
      driver: scene.createDriver({ path: brokenPath }),
      config: { ...scene.config, path: brokenPath },
      driverFactory: scene.driverFactory
    })
    await broken.open()
    await broken.run('DROP TABLE event_updates')
    await broken.close()

    await assert.rejects(
      validateBackupFile(brokenPath, { config: scene.config, driverFactory: scene.driverFactory }),
      (error) => {
        assert.equal(error.code, ERROR_CODES.BACKUP_FAILED)
        return true
      }
    )
  })
})

describe('清理旧备份', () => {
  /**
   * 在备份目录里生成若干备份文件名（内容不重要，清理按文件名判断）。
   * @param {string} backupDir 备份目录
   * @param {number} count 数量
   * @returns {string[]} 生成的文件名（升序）
   */
  function createFakeBackups(backupDir, count) {
    fs.mkdirSync(backupDir, { recursive: true })
    const names = []
    for (let index = 0; index < count; index += 1) {
      const date = new Date(Date.UTC(2026, 0, 1, 0, 0, index))
      const name = buildBackupFileName(1, date)
      fs.writeFileSync(path.join(backupDir, name), 'placeholder')
      names.push(name)
    }
    return names.sort()
  }

  test('只保留最近 3 份备份', async () => {
    const scene = createTestScene()
    const names = createFakeBackups(scene.config.backupDir, 5)

    const result = await pruneBackups({
      config: scene.config,
      driverFactory: scene.driverFactory,
      logger: { info() {}, warn() {}, error() {} }
    })

    assert.equal(result.removed.length, 2)
    const remaining = fs.readdirSync(scene.config.backupDir).sort()
    assert.deepEqual(remaining, names.slice(2))
    assert.deepEqual(result.kept.sort(), names.slice(2))
  })

  test('刚创建的备份即使不在前 N 份也不会被删除', async () => {
    const scene = createTestScene()
    const names = createFakeBackups(scene.config.backupDir, 5)
    const protectedPath = path.join(scene.config.backupDir, names[0])

    const result = await pruneBackups({
      config: scene.config,
      driverFactory: scene.driverFactory,
      keep: 2,
      protect: [protectedPath],
      logger: { info() {}, warn() {}, error() {} }
    })

    assert.equal(fs.existsSync(protectedPath), true)
    assert.equal(result.kept.length, 2)
  })

  test('非备份文件不会被清理', async () => {
    const scene = createTestScene()
    createFakeBackups(scene.config.backupDir, 4)
    const notePath = path.join(scene.config.backupDir, 'notes.txt')
    fs.writeFileSync(notePath, 'keep me')

    await pruneBackups({
      config: scene.config,
      driverFactory: scene.driverFactory,
      keep: 1,
      logger: { info() {}, warn() {}, error() {} }
    })

    assert.equal(fs.existsSync(notePath), true)
    const backups = fs
      .readdirSync(scene.config.backupDir)
      .filter((name) => BACKUP_FILE_PATTERN.test(name))
    assert.equal(backups.length, 1)
  })

  test('删除失败只记录警告，不抛出错误', async () => {
    const scene = createTestScene()
    createFakeBackups(scene.config.backupDir, 4)
    const warnings = []
    const driver = scene.createDriver()
    driver.listDir = async () => {
      const dir = scene.config.backupDir
      return fs
        .readdirSync(dir)
        .map((name) => ({ name, path: path.join(dir, name), size: 11, isDirectory: false }))
    }
    driver.deleteFile = async () => {
      throw new Error('文件被占用')
    }

    const result = await pruneBackups({
      config: scene.config,
      driver,
      driverFactory: scene.driverFactory,
      keep: 1,
      logger: { info() {}, warn: (message) => warnings.push(message), error() {} }
    })

    assert.equal(result.removed.length, 0)
    assert.equal(result.failed.length, 3)
    assert.ok(warnings.length >= 1)
    assert.equal(fs.readdirSync(scene.config.backupDir).length, 4)
  })

  test('保留数量不合法时抛出参数错误', async () => {
    const scene = createTestScene()
    await assert.rejects(
      pruneBackups({ config: scene.config, driverFactory: scene.driverFactory, keep: 0 }),
      (error) => {
        assert.equal(error.code, ERROR_CODES.INVALID_ARGUMENT)
        return true
      }
    )
  })
})
