/**
 * 第十五阶段补充任务：恢复中断保护与数据库快照一致性。
 *
 * 覆盖两类风险：
 * 1. 恢复过程中进程被杀导致的「数据库已换、媒体没换全」不一致；
 * 2. 直接读取数据库文件字节做备份，无法保证 SQLite 一致性快照。
 *
 * 中断统一用「只执行到某个阶段，然后直接调用启动时的恢复检查」来模拟，
 * 与真实崩溃后重新启动应用走的是同一段代码（recoverInterruptedRestore）。
 */

import { test, describe, afterEach, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'

import { cleanupTempDirs } from '../support/temp-db.js'
import { createRunningScene } from '../support/running-fixture.js'
import { initDatabase } from '../../db/init.js'
import { clearActiveDatabase } from '../../db/connection-registry.js'
import { createRecord } from '../../services/running/record-service.js'
import { ensureAlbumForRecord, saveAlbumPhoto } from '../../services/running/album-service.js'
import { ensureMedalForRecord, saveMedalPhoto } from '../../services/running/medal-service.js'
import {
  backupDirectory,
  createFullBackup,
  inspectArchive
} from '../../services/backup/backup-service.js'
import {
  applyRestore,
  protectRestore,
  recoverInterruptedRestore,
  rollbackRestore,
  stageRestore,
  verifyRestore
} from '../../services/backup/restore-service.js'
import {
  RESTORE_PHASES,
  clearRestoreState,
  readRestoreState,
  restoreStatePath,
  writeRestoreState
} from '../../services/backup/restore-state.js'
import { joinPath } from '../../db/utils/paths.js'

const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8AAAwAB/AL+2wAAAABJRU5ErkJggg==',
  'base64'
)

const silentLogger = { info() {}, warn() {}, error() {} }

function recordForm(overrides = {}) {
  return {
    event_name: '2026 广州马拉松',
    race_date: '2026-12-20',
    province: '广东',
    city: '广州',
    project_name: '马拉松',
    distance_km: '42.195',
    finish_time: '03:45:20',
    ...overrides
  }
}

async function seedUserData(scene) {
  const repositories = scene.repos
  const record = await createRecord(repositories, recordForm())
  await ensureMedalForRecord(repositories, record.id)

  const medalSource = scene.writeFile('medal-source.png', TINY_PNG)
  await saveMedalPhoto(repositories, {
    recordId: record.id,
    sourcePath: medalSource,
    deleteSource: false
  })

  const album = await ensureAlbumForRecord(repositories, record)
  const albumSource = scene.writeFile('album-source.png', TINY_PNG)
  const albumPhoto = await saveAlbumPhoto(repositories, {
    albumId: album.id,
    sourcePath: albumSource,
    preferredName: '赛道.png'
  })

  return { record, album, albumPhoto }
}

/** 打开一个新的连接读数据（恢复会关掉原连接） */
async function openSceneDb(scene, dbPath = scene.config.path) {
  const db = await initDatabase({
    driver: scene.driverFactory({ name: `${scene.config.name}-check`, path: dbPath }),
    config: { ...scene.config, path: dbPath },
    driverFactory: scene.driverFactory,
    force: true,
    logger: silentLogger
  })
  clearActiveDatabase(db)
  return db
}

async function countRecords(scene) {
  const db = await openSceneDb(scene)
  try {
    const rows = await db.all(
      'SELECT COUNT(*) AS total FROM "race_records" WHERE "deleted_at" IS NULL'
    )
    // 每次读取记录数时顺带做完整性检查：中断回滚后数据库必须仍然可用
    assert.equal((await db.foreignKeyCheck()).length, 0, '外键检查应通过')
    assert.equal(await db.quickCheck(), 'ok', '完整性检查应通过')
    return rows[0].total
  } finally {
    await db.close()
  }
}

async function hasNoLeftoverFiles(scene, directory) {
  if (!(await scene.fileManager.exists(directory))) {
    return true
  }
  const entries = await scene.fileManager.listFiles(directory)
  for (const entry of entries) {
    if (!entry.isDirectory) {
      return false
    }
    if (!(await hasNoLeftoverFiles(scene, entry.path))) {
      return false
    }
  }
  return true
}

async function makeArchive(scene) {
  const backup = await createFullBackup({
    repositories: scene.repos,
    db: scene.db,
    config: scene.config,
    driverFactory: scene.driverFactory,
    logger: silentLogger
  })
  const inspection = await inspectArchive({ fileManager: scene.fileManager, path: backup.path })
  assert.equal(inspection.ok, true, '备份包应通过自检')
  return { backup, inspection }
}

describe('恢复中断与回滚', () => {
  let scene = null

  afterEach(async () => {
    if (scene) {
      await scene.close().catch(() => {})
      scene = null
    }
  })

  after(() => cleanupTempDirs())

  test('解包完成即中断：回滚只清理临时文件，不动数据库与媒体', async () => {
    scene = await createRunningScene()
    const seeded = await seedUserData(scene)
    const { backup, inspection } = await makeArchive(scene)
    const mediaPath = joinPath(scene.privateRoot, seeded.albumPhoto.photo.file_path)
    const beforeBytes = fs.readFileSync(mediaPath)

    const staged = await stageRestore({
      fileManager: scene.fileManager,
      inspection,
      archivePath: backup.path,
      logger: silentLogger
    })
    assert.equal((await readRestoreState(scene.fileManager)).phase, RESTORE_PHASES.STAGING)

    const recovered = await recoverInterruptedRestore({
      fileManager: scene.fileManager,
      config: scene.config,
      driverFactory: scene.driverFactory,
      logger: silentLogger
    })

    assert.equal(recovered.recovered, true)
    assert.equal(await countRecords(scene), 1, '数据库应保持原样')
    assert.deepEqual(fs.readFileSync(mediaPath), beforeBytes, '媒体文件应保持原样')
    assert.equal(await hasNoLeftoverFiles(scene, staged.stagingDir), true, '临时目录应被清空')
    assert.equal(await readRestoreState(scene.fileManager), null, '状态应被清除')
  })

  test('媒体写入过程中中断：回滚把已覆盖的媒体还原', async () => {
    scene = await createRunningScene()
    const seeded = await seedUserData(scene)
    const { backup, inspection } = await makeArchive(scene)
    const mediaPath = joinPath(scene.privateRoot, seeded.albumPhoto.photo.file_path)
    const originalBytes = fs.readFileSync(mediaPath)

    const staged = await stageRestore({
      fileManager: scene.fileManager,
      inspection,
      archivePath: backup.path,
      logger: silentLogger
    })
    await protectRestore({
      fileManager: scene.fileManager,
      config: scene.config,
      state: staged.state,
      media: staged.media
    })

    // 模拟「媒体写到一半被杀」：目标文件被写成别的字节
    fs.writeFileSync(mediaPath, Buffer.from('half-written'))
    assert.notDeepEqual(fs.readFileSync(mediaPath), originalBytes)

    const recovered = await recoverInterruptedRestore({
      fileManager: scene.fileManager,
      config: scene.config,
      driverFactory: scene.driverFactory,
      logger: silentLogger
    })

    assert.equal(recovered.recovered, true)
    assert.deepEqual(fs.readFileSync(mediaPath), originalBytes, '被覆盖的媒体应还原')
    assert.equal(await readRestoreState(scene.fileManager), null)
    assert.equal(await countRecords(scene), 1)
  })

  test('数据库替换前中断：回滚不改数据库，清空临时目录', async () => {
    scene = await createRunningScene()
    await seedUserData(scene)
    const { backup, inspection } = await makeArchive(scene)

    const staged = await stageRestore({
      fileManager: scene.fileManager,
      inspection,
      archivePath: backup.path,
      logger: silentLogger
    })
    const protectedState = await protectRestore({
      fileManager: scene.fileManager,
      config: scene.config,
      state: staged.state,
      media: staged.media
    })
    await writeRestoreState(scene.fileManager, {
      ...protectedState.state,
      phase: RESTORE_PHASES.APPLYING
    })

    const recovered = await recoverInterruptedRestore({
      fileManager: scene.fileManager,
      config: scene.config,
      driverFactory: scene.driverFactory,
      logger: silentLogger
    })

    assert.equal(recovered.recovered, true)
    assert.equal(recovered.phase, RESTORE_PHASES.APPLYING)
    assert.equal(await countRecords(scene), 1)
    assert.equal(await readRestoreState(scene.fileManager), null)
    assert.equal(await hasNoLeftoverFiles(scene, staged.stagingDir), true)
  })

  test('数据库替换成功、最终校验前中断：回滚把数据库换回保护副本', async () => {
    scene = await createRunningScene()
    const seeded = await seedUserData(scene)
    const { backup, inspection } = await makeArchive(scene)

    // 备份后再加一条记录：恢复成备份后这条应当消失，回滚后又该回来
    await createRecord(scene.repos, recordForm({ event_name: '2026 深圳马拉松', city: '深圳' }))
    assert.equal(await countRecords(scene), 2)

    const staged = await stageRestore({
      fileManager: scene.fileManager,
      inspection,
      archivePath: backup.path,
      logger: silentLogger
    })
    const protectedState = await protectRestore({
      fileManager: scene.fileManager,
      config: scene.config,
      state: staged.state,
      media: staged.media
    })

    // 只做到「数据库已替换」，不做 verify，模拟随后被杀
    await applyRestore({
      fileManager: scene.fileManager,
      db: scene.db,
      config: scene.config,
      driverFactory: scene.driverFactory,
      logger: silentLogger,
      state: protectedState.state,
      media: staged.media
    })
    assert.equal(await countRecords(scene), 1, '替换后应是备份里的 1 条')

    const recovered = await recoverInterruptedRestore({
      fileManager: scene.fileManager,
      config: scene.config,
      driverFactory: scene.driverFactory,
      logger: silentLogger
    })

    assert.equal(recovered.recovered, true)
    assert.equal(recovered.phase, RESTORE_PHASES.APPLYING)
    assert.equal(await countRecords(scene), 2, '回滚后应恢复成中断前的 2 条')

    const mediaPath = joinPath(scene.privateRoot, seeded.albumPhoto.photo.file_path)
    assert.equal(fs.existsSync(mediaPath), true, '相册照片应仍存在')
  })

  test('恢复成功、清理旧文件前中断：只做清理，不重复回滚', async () => {
    scene = await createRunningScene()
    await seedUserData(scene)
    const { backup, inspection } = await makeArchive(scene)

    await createRecord(scene.repos, recordForm({ event_name: '2026 深圳马拉松', city: '深圳' }))

    const staged = await stageRestore({
      fileManager: scene.fileManager,
      inspection,
      archivePath: backup.path,
      logger: silentLogger
    })
    const protectedState = await protectRestore({
      fileManager: scene.fileManager,
      config: scene.config,
      state: staged.state,
      media: staged.media
    })
    const applied = await applyRestore({
      fileManager: scene.fileManager,
      db: scene.db,
      config: scene.config,
      driverFactory: scene.driverFactory,
      logger: silentLogger,
      state: protectedState.state,
      media: staged.media
    })
    const verified = await verifyRestore({
      fileManager: scene.fileManager,
      state: applied.state,
      restored: applied.restored
    })

    // 模拟「已标记完成但还没删临时目录就被杀」
    await writeRestoreState(scene.fileManager, {
      ...verified.state,
      phase: RESTORE_PHASES.COMPLETED
    })

    const recovered = await recoverInterruptedRestore({
      fileManager: scene.fileManager,
      config: scene.config,
      driverFactory: scene.driverFactory,
      logger: silentLogger
    })

    assert.equal(recovered.recovered, false)
    assert.equal(recovered.reason, 'cleanup-only')
    assert.equal(await countRecords(scene), 1, '已完成的恢复不能被回滚')
    assert.equal(await readRestoreState(scene.fileManager), null)
    assert.equal(await hasNoLeftoverFiles(scene, applied.state.staging_dir), true)
    assert.equal(await hasNoLeftoverFiles(scene, applied.state.protect_dir), true)
  })

  test('没有未完成状态时，启动检查什么都不做', async () => {
    scene = await createRunningScene()
    await seedUserData(scene)
    assert.equal(fs.existsSync(restoreStatePath(scene.fileManager)), false)

    const recovered = await recoverInterruptedRestore({
      fileManager: scene.fileManager,
      config: scene.config,
      driverFactory: scene.driverFactory,
      logger: silentLogger
    })
    assert.equal(recovered.recovered, false)
    assert.equal(await countRecords(scene), 1)
  })

  test('状态文件不可读时，按临时目录重建状态并回滚', async () => {
    scene = await createRunningScene()
    const seeded = await seedUserData(scene)
    const { backup, inspection } = await makeArchive(scene)
    const mediaPath = joinPath(scene.privateRoot, seeded.albumPhoto.photo.file_path)
    const originalBytes = fs.readFileSync(mediaPath)

    const staged = await stageRestore({
      fileManager: scene.fileManager,
      inspection,
      archivePath: backup.path,
      logger: silentLogger
    })
    const protectedState = await protectRestore({
      fileManager: scene.fileManager,
      config: scene.config,
      state: staged.state,
      media: staged.media
    })
    await writeRestoreState(scene.fileManager, {
      ...protectedState.state,
      phase: RESTORE_PHASES.APPLYING
    })

    // 模拟「状态文件损坏 / 平台读不回来」：写一段非法 JSON
    fs.writeFileSync(restoreStatePath(scene.fileManager), '{ not valid json')

    const recovered = await recoverInterruptedRestore({
      fileManager: scene.fileManager,
      config: scene.config,
      driverFactory: scene.driverFactory,
      logger: silentLogger
    })

    assert.equal(recovered.recovered, true)
    assert.equal(await countRecords(scene), 1, '数据库应回到恢复前状态')
    assert.deepEqual(fs.readFileSync(mediaPath), originalBytes, '媒体文件应保持原样')
    assert.equal(await readRestoreState(scene.fileManager), null, '状态应被清除')
    assert.equal(await hasNoLeftoverFiles(scene, staged.stagingDir), true, '临时目录应被清空')
    assert.equal(
      await hasNoLeftoverFiles(scene, protectedState.state.protect_dir),
      true,
      '保护目录应被清空'
    )
  })

  test('回滚在没有状态时是安全的空操作', async () => {
    scene = await createRunningScene()
    await seedUserData(scene)
    const result = await rollbackRestore({
      fileManager: scene.fileManager,
      config: scene.config,
      driverFactory: scene.driverFactory,
      logger: silentLogger,
      state: null
    })
    assert.equal(result.rolledBack, false)
    assert.equal(await countRecords(scene), 1)
  })
})

describe('数据库快照一致性', () => {
  let scene = null

  afterEach(async () => {
    if (scene) {
      await scene.close().catch(() => {})
      scene = null
    }
  })

  after(() => cleanupTempDirs())

  test('备份里的数据库是已提交数据的一致性快照，可独立打开并通过完整性检查', async () => {
    scene = await createRunningScene()
    await seedUserData(scene)

    const { backup, inspection } = await makeArchive(scene)
    assert.equal(inspection.ok, true)
    assert.ok(backup.size > 0)

    const dbEntry = inspection.entries.get('RunTrace_Backup/database/runtrace.db')
    assert.ok(dbEntry && dbEntry.length > 0, '备份里应有数据库文件')

    const snapshotPath = path.join(backupDirectory(scene.fileManager), 'verify-snapshot.db')
    fs.writeFileSync(snapshotPath, Buffer.from(dbEntry))

    const db = await openSceneDb(scene, snapshotPath)
    try {
      const rows = await db.all(
        'SELECT COUNT(*) AS total FROM "race_records" WHERE "deleted_at" IS NULL'
      )
      assert.equal(rows[0].total, 1)
      assert.equal((await db.foreignKeyCheck()).length, 0)
      assert.equal(await db.quickCheck(), 'ok')
    } finally {
      await db.close()
    }
  })

  test('备份期间发生的写入不会破坏快照的自洽性', async () => {
    scene = await createRunningScene()
    await seedUserData(scene)

    const backupPromise = createFullBackup({
      repositories: scene.repos,
      db: scene.db,
      config: scene.config,
      driverFactory: scene.driverFactory,
      logger: silentLogger
    })
    const concurrent = createRecord(
      scene.repos,
      recordForm({ event_name: '2026 并发写入马拉松', city: '佛山' })
    )

    const [backup] = await Promise.all([backupPromise, concurrent])
    const inspection = await inspectArchive({ fileManager: scene.fileManager, path: backup.path })
    assert.equal(inspection.ok, true)

    const dbEntry = inspection.entries.get('RunTrace_Backup/database/runtrace.db')
    const snapshotPath = path.join(backupDirectory(scene.fileManager), 'concurrent-snapshot.db')
    fs.writeFileSync(snapshotPath, Buffer.from(dbEntry))

    const db = await openSceneDb(scene, snapshotPath)
    try {
      const rows = await db.all(
        'SELECT COUNT(*) AS total FROM "race_records" WHERE "deleted_at" IS NULL'
      )
      // 快照要么是 1 条（写入之前）要么是 2 条（写入之后），但必须是自洽状态
      assert.ok(rows[0].total === 1 || rows[0].total === 2, `快照记录数异常：${rows[0].total}`)
      assert.equal((await db.foreignKeyCheck()).length, 0)
      assert.equal(await db.quickCheck(), 'ok')
    } finally {
      await db.close()
    }

    assert.equal(await countRecords(scene), 2, '并发写入本身应当成功')
  })
})
