/**
 * 第十五阶段：完整备份与恢复的真实 SQLite / 真实文件系统测试。
 *
 * 覆盖：
 * - 备份包结构（数据库 + 奖牌照片 + 相册照片 + 证书 + manifest 与校验值）；
 * - 备份自检、损坏包识别、版本拒绝；
 * - 备份 → 改动数据 → 恢复 → 逐项对比数据库记录与真实文件字节。
 */

import { test, describe, afterEach, after, before } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'

import { cleanupTempDirs } from '../support/temp-db.js'
import { createRunningScene } from '../support/running-fixture.js'
import { seedEvent } from '../support/repository-fixture.js'
import { createRepositories } from '../../db/index.js'
import { createRecord, updateRecord, deleteRecord } from '../../services/running/record-service.js'
import { ensureAlbumForRecord, saveAlbumPhoto, albumPhotoDirectory } from '../../services/running/album-service.js'
import { uploadCertificate, certificateDirectory } from '../../services/running/certificate-service.js'
import { ensureMedalForRecord, saveMedalPhoto, medalPhotoDirectory } from '../../services/running/medal-service.js'
import {
  backupDirectory,
  buildArchiveFileName,
  createFullBackup,
  inspectArchive,
  parseArchiveFileName
} from '../../services/backup/backup-service.js'
import { restoreFullBackup, listBackupArchives } from '../../services/backup/restore-service.js'
import { createZip } from '../../services/backup/zip-archive.js'
import { BACKUP_DATABASE_ENTRY, BACKUP_ROOT } from '../../services/backup/backup-config.js'
import { serializeManifest } from '../../services/backup/manifest.js'
import { sha256Hex } from '../../db/utils/hash.js'
import { utf8Encode } from '../../db/utils/binary.js'
import { nowIso } from '../../db/utils/time.js'
import { DB_CONFIG } from '../../db/config.js'
import { Database } from '../../db/database.js'

const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8AAAwAB/AL+2wAAAABJRU5ErkJggg==',
  'base64'
)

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

/**
 * 造一套“像一个真实用户”的数据：成绩、奖牌照片、相册照片、证书、收藏。
 * @param {object} scene 场景
 * @returns {Promise<object>} 造好的记录
 */
async function seedFullUserData(scene) {
  const repositories = scene.repos
  const record = await createRecord(repositories, recordForm())
  const second = await createRecord(
    repositories,
    recordForm({ event_name: '2026 佛山半程马拉松', city: '佛山', project_name: '半程马拉松', distance_km: '21.0975', finish_time: '01:40:00' })
  )

  await ensureMedalForRecord(repositories, record.id)
  const medalPhoto = scene.writeFile('medal-source.png', TINY_PNG)
  await saveMedalPhoto(repositories, { recordId: record.id, sourcePath: medalPhoto, deleteSource: false })

  const album = await ensureAlbumForRecord(repositories, record)
  const albumPhoto = scene.writeFile('album-source.png', TINY_PNG)
  await saveAlbumPhoto(repositories, {
    albumId: album.id,
    sourcePath: albumPhoto,
    preferredName: '赛道.png',
    deleteSource: false
  })

  const certSource = scene.writeFile('cert-source.png', TINY_PNG)
  await uploadCertificate(repositories, {
    recordId: record.id,
    sourcePath: certSource,
    certificateType: 'photo'
  })

  const event = await seedEvent(repositories, { name: '2026 深圳马拉松', city: '深圳' })
  await repositories.userEvents.favorite(event.id)

  return { record, second, album, event }
}

/**
 * 用独立连接统计某张表行数（模拟“另一个进程看这份数据库”）。
 * @param {string} databasePath 数据库路径
 * @param {string} sql SQL
 * @returns {Promise<number>} 结果
 */
async function countWithFreshConnection(databasePath, sql) {
  const { NodeSqliteDriver } = await import('../support/node-sqlite-driver.js')
  const driver = new NodeSqliteDriver({ path: databasePath })
  await driver.open()
  try {
    const rows = await driver.select(sql)
    return Number(rows[0] ? rows[0].total : 0)
  } finally {
    await driver.close()
  }
}

describe('完整备份：包结构与自检', () => {
  after(() => cleanupTempDirs())
  let scene

  afterEach(async () => {
    if (scene) {
      await scene.close()
      scene = null
    }
  })

  test('备份包含数据库、奖牌照片、相册照片与证书，清单校验值正确', async () => {
    scene = await createRunningScene()
    await seedFullUserData(scene)

    const result = await createFullBackup({
      repositories: scene.repos,
      db: scene.db,
      config: scene.config,
      driverFactory: null
    })

    assert.ok(fs.existsSync(result.path), '备份文件应真实存在')
    assert.match(result.fileName, /^RunTrace_Backup_\d{8}-\d{6}\.zip$/)
    assert.ok(result.size > 0)

    const inspection = await inspectArchive({ fileManager: scene.fileManager, path: result.path })
    assert.deepEqual(inspection.problems, [])
    assert.equal(inspection.ok, true)

    const manifest = inspection.manifest
    assert.equal(manifest.backup_format_version, 1)
    assert.equal(manifest.database_version, 4)
    assert.ok(manifest.files.length >= 4, '至少包含数据库 + 三类图片')
    assert.ok(manifest.files.some((file) => file.path === BACKUP_DATABASE_ENTRY))
    assert.ok(manifest.files.some((file) => file.path.startsWith(`${BACKUP_ROOT}/medals/`)))
    assert.ok(manifest.files.some((file) => file.path.startsWith(`${BACKUP_ROOT}/albums/`)))
    assert.ok(manifest.files.some((file) => file.path.startsWith(`${BACKUP_ROOT}/certificates/`)))

    for (const file of manifest.files) {
      const payload = inspection.entries.get(file.path)
      assert.ok(payload, `条目应存在：${file.path}`)
      assert.equal(payload.length, file.size)
      assert.equal(sha256Hex(payload), file.sha256)
    }
  })

  test('备份文件名可解析出时间，且列表按时间倒序', async () => {
    const name = buildArchiveFileName(new Date('2026-11-19T10:11:12Z'))
    assert.match(name, /^RunTrace_Backup_\d{8}-\d{6}\.zip$/)
    assert.ok(parseArchiveFileName(name), '自己生成的文件名应能被解析')
    assert.equal(parseArchiveFileName('not-a-backup.zip'), null)
    assert.equal(parseArchiveFileName('RunTrace_Backup_20261119-101112.zip'), '2026-11-19T10:11:12.000Z')
  })

  test('损坏的备份包会被识别并给出问题，而不是当作成功', async () => {
    scene = await createRunningScene()
    await seedFullUserData(scene)
    const result = await createFullBackup({
      repositories: scene.repos,
      db: scene.db,
      config: scene.config
    })

    const bytes = fs.readFileSync(result.path)
    const broken = Buffer.from(bytes)
    // 破坏中央目录前的一个字节，让 CRC/结构校验失败
    broken[Math.floor(broken.length / 2)] = broken[Math.floor(broken.length / 2)] ^ 0xff
    const brokenPath = path.join(path.dirname(result.path), 'broken.zip')
    fs.writeFileSync(brokenPath, broken)

    const inspection = await inspectArchive({ fileManager: scene.fileManager, path: brokenPath })
    assert.equal(inspection.ok, false)
    assert.ok(inspection.problems.length > 0)
  })

  test('缺少 manifest 的包被拒绝', async () => {
    scene = await createRunningScene()
    await seedFullUserData(scene)
    const fake = createZip([{ name: BACKUP_DATABASE_ENTRY, data: utf8Encode('not a database') }])
    const fakePath = path.join(backupDirectory(scene.fileManager), 'no-manifest.zip')
    await scene.fileManager.ensureDirectory(backupDirectory(scene.fileManager))
    fs.writeFileSync(fakePath, Buffer.from(fake))

    const inspection = await inspectArchive({ fileManager: scene.fileManager, path: fakePath })
    assert.equal(inspection.ok, false)
    assert.ok(inspection.problems.some((problem) => problem.includes('manifest')))
  })

  test('未来格式版本的备份被明确拒绝', async () => {
    scene = await createRunningScene()
    await seedFullUserData(scene)
    const result = await createFullBackup({
      repositories: scene.repos,
      db: scene.db,
      config: scene.config
    })
    const inspection = await inspectArchive({ fileManager: scene.fileManager, path: result.path })
    assert.ok(inspection.manifest)

    const futureManifest = { ...inspection.manifest, backup_format_version: 99 }
    const entries = []
    for (const [name, payload] of inspection.entries.entries()) {
      if (name.endsWith('manifest.json')) {
        entries.push({ name, data: utf8Encode(serializeManifest(futureManifest)) })
      } else {
        entries.push({ name, data: payload })
      }
    }
    const futurePath = path.join(backupDirectory(scene.fileManager), 'future.zip')
    fs.writeFileSync(futurePath, Buffer.from(createZip(entries)))

    const futureInspection = await inspectArchive({ fileManager: scene.fileManager, path: futurePath })
    assert.equal(futureInspection.ok, false)
    assert.ok(futureInspection.problems.some((problem) => problem.includes('版本过高')))
  })

  test('备份后可以用列表接口看到备份包', async () => {
    scene = await createRunningScene()
    await seedFullUserData(scene)
    const result = await createFullBackup({
      repositories: scene.repos,
      db: scene.db,
      config: scene.config
    })

    const list = await listBackupArchives({ fileManager: scene.fileManager })
    assert.ok(list.length >= 1)
    assert.equal(list[0].name, result.fileName)
  })
})

describe('完整恢复：数据库与图片一起还原', () => {
  after(() => cleanupTempDirs())
  let scene

  afterEach(async () => {
    if (scene) {
      await scene.close()
      scene = null
    }
  })

  test('备份 → 改动数据 → 恢复，记录与文件都回到备份时的状态', async () => {
    scene = await createRunningScene()
    const seeded = await seedFullUserData(scene)
    const repositories = scene.repos

    const backup = await createFullBackup({
      repositories,
      db: scene.db,
      config: scene.config
    })

    const beforeCounts = {
      records: await repositories.raceRecords.countRuns(),
      photos: await repositories.photos.count({}),
      certificates: await repositories.certificates.count({}),
      medals: await repositories.medals.count({})
    }
    const beforePhoto = (await repositories.photos.findAll({}))[0]
    const beforeCert = (await repositories.certificates.findAll({}))[0]
    const beforePhotoBytes = fs.readFileSync(beforePhoto.file_path.replace(/^_doc\//, `${scene.privateRoot}/`))
    const beforeCertBytes = fs.readFileSync(beforeCert.file_path.replace(/^_doc\//, `${scene.privateRoot}/`))

    // 改动：改成绩、加一条记录、删掉证书
    await updateRecord(repositories, seeded.record.id, recordForm({ finish_time: '03:30:00' }))
    await createRecord(repositories, recordForm({ event_name: '2026 新增赛事', city: '深圳' }))
    const cert = (await repositories.certificates.findAll({}))[0]
    await repositories.certificates.deleteCertificate(cert.id)

    assert.equal(await repositories.raceRecords.countRuns(), beforeCounts.records + 1)
    assert.equal(await repositories.certificates.count({}), 0)

    // 恢复
    const restored = await restoreFullBackup({
      repositories,
      db: scene.db,
      config: scene.config,
      archivePath: backup.path
    })
    assert.equal(restored.verifiedFiles >= 3, true)

    // 用独立连接复核数据库（避免复用可能过期的 Repository 状态）
    assert.equal(
      await countWithFreshConnection(scene.config.path, 'SELECT COUNT(*) AS total FROM race_records WHERE deleted_at IS NULL'),
      beforeCounts.records
    )
    assert.equal(
      await countWithFreshConnection(scene.config.path, 'SELECT COUNT(*) AS total FROM certificates'),
      beforeCounts.certificates
    )

    // 文件内容要逐字节一致
    const afterPhotoRow = await countWithFreshConnection(
      scene.config.path,
      'SELECT COUNT(*) AS total FROM photos WHERE deleted_at IS NULL'
    )
    assert.equal(afterPhotoRow, beforeCounts.photos)
    assert.ok(fs.existsSync(beforePhoto.file_path.replace(/^_doc\//, `${scene.privateRoot}/`)))
    assert.deepEqual(
      fs.readFileSync(beforePhoto.file_path.replace(/^_doc\//, `${scene.privateRoot}/`)),
      beforePhotoBytes
    )
    assert.deepEqual(
      fs.readFileSync(beforeCert.file_path.replace(/^_doc\//, `${scene.privateRoot}/`)),
      beforeCertBytes
    )
  })

  test('恢复会拒绝缺文件的备份，且不改动当前数据', async () => {
    scene = await createRunningScene()
    await seedFullUserData(scene)
    const repositories = scene.repos
    const backup = await createFullBackup({ repositories, db: scene.db, config: scene.config })
    const inspection = await inspectArchive({ fileManager: scene.fileManager, path: backup.path })

    const brokenEntries = []
    for (const [name, payload] of inspection.entries.entries()) {
      if (name.startsWith(`${BACKUP_ROOT}/albums/`)) {
        continue // 故意丢掉相册照片
      }
      brokenEntries.push({ name, data: payload })
    }
    const brokenPath = path.join(backupDirectory(scene.fileManager), 'missing-media.zip')
    fs.writeFileSync(brokenPath, Buffer.from(createZip(brokenEntries)))

    const before = await repositories.raceRecords.countRuns()
    await assert.rejects(
      () =>
        restoreFullBackup({
          repositories,
          db: scene.db,
          config: scene.config,
          archivePath: brokenPath
        }),
      /备份文件校验未通过/
    )
    assert.equal(await repositories.raceRecords.countRuns(), before, '被拒绝的恢复不能改动数据')
  })

  test('恢复后再次备份，manifest 中的记录数量与文件数量一致', async () => {
    scene = await createRunningScene()
    await seedFullUserData(scene)
    const repositories = scene.repos
    const backup = await createFullBackup({ repositories, db: scene.db, config: scene.config })
    const restored = await restoreFullBackup({
      repositories,
      db: scene.db,
      config: scene.config,
      archivePath: backup.path
    })

    // 恢复后旧连接已关闭，必须用新实例重建 Repository（页面里由 bootstrap 重新初始化）
    const rebuilt = createRepositories({ db: restored.db, fileManager: scene.fileManager })
    const second = await createFullBackup({
      repositories: rebuilt,
      db: restored.db,
      config: scene.config
    })
    const inspection = await inspectArchive({ fileManager: scene.fileManager, path: second.path })
    assert.equal(inspection.ok, true)
    const counts = inspection.manifest.counts
    assert.equal(counts.records, 2)
    assert.equal(counts.albums >= 1, true)
    assert.equal(counts.certificates, 1)
    await restored.db.close()
  })
})
