/**
 * 第十四阶段：赛事相册自动创建、照片导入与删除的真实 SQLite 测试。
 *
 * 全部使用临时目录中的真实 SQLite 文件与真实文件系统（NodeSqliteDriver + FileManager），
 * 不使用内存数据库、不 Mock Repository、不伪造文件操作结果。
 */

import { test, describe, afterEach, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { cleanupTempDirs } from '../support/temp-db.js'
import { createRunningScene } from '../support/running-fixture.js'
import { seedCategory, seedEvent, seedRecord } from '../support/repository-fixture.js'
import {
  ALBUM_PHOTO_DIR_NAME,
  albumPhotoDirectory,
  buildAlbumName,
  describeAlbumOwner,
  ensureAlbumCoverage,
  ensureAlbumForRecord,
  loadAlbumDetail,
  loadAlbumList,
  moveAlbumPhoto,
  removeAlbumPhoto,
  saveAlbumPhoto
} from '../../services/running/album-service.js'
import { createRecord } from '../../services/running/record-service.js'
import { initDatabase } from '../../db/init.js'
import { createRepositories } from '../../db/repository/index.js'

/** 造一张真实存在的 PNG 文件（1×1 像素） */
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

/** 在场景私有目录里放一张待导入的照片，返回绝对路径 */
function putPhoto(scene, name = 'source.png') {
  return scene.writeFile(name, TINY_PNG)
}

describe('赛事相册：自动创建与复用', () => {
  after(() => cleanupTempDirs())
  let scene

  afterEach(async () => {
    if (scene) {
      await scene.close()
      scene = null
    }
  })

  test('新增完赛记录后自动创建相册', async () => {
    scene = await createRunningScene()
    const record = await createRecord(scene.repos, recordForm())

    const albums = await scene.repos.albums.findAll()
    assert.equal(albums.length, 1)
    assert.equal(albums[0].name, '2026 广州马拉松')
    assert.equal(albums[0].race_record_id, record.id)
    assert.equal(albums[0].event_id, null)
  })

  test('同一赛事多条记录不会重复创建相册', async () => {
    scene = await createRunningScene()
    const event = await seedEvent(scene.repos, { name: '2026 深圳马拉松', city: '深圳' })
    await seedCategory(scene.repos, event.id, { name: '马拉松', distance_km: 42.195 })

    await createRecord(scene.repos, recordForm({ event_name: '2026 深圳马拉松', event_id: event.id }))
    await createRecord(scene.repos, recordForm({ event_name: '2026 深圳马拉松', event_id: event.id }))

    const albums = await scene.repos.albums.findAll()
    assert.equal(albums.length, 1, '同一赛事只应有一个相册')
    assert.equal(albums[0].event_id, event.id)
    assert.equal(albums[0].race_record_id, null, '赛事相册不绑定单条成绩')
  })

  test('不同赛事创建不同相册', async () => {
    scene = await createRunningScene()
    const a = await seedEvent(scene.repos, { name: '2026 珠海马拉松', city: '珠海' })
    const b = await seedEvent(scene.repos, { name: '2026 佛山马拉松', city: '佛山' })
    await seedCategory(scene.repos, a.id, { name: '半程马拉松', distance_km: 21.0975 })
    await seedCategory(scene.repos, b.id, { name: '半程马拉松', distance_km: 21.0975 })

    await createRecord(scene.repos, recordForm({ event_name: '2026 珠海马拉松', event_id: a.id }))
    await createRecord(scene.repos, recordForm({ event_name: '2026 佛山马拉松', event_id: b.id }))

    const albums = await scene.repos.albums.findAll()
    assert.equal(albums.length, 2)
    assert.deepEqual(
      albums.map((album) => album.event_id).sort(),
      [a.id, b.id].sort()
    )
  })

  test('手动添加、未关联赛事库的成绩也能建立相册', async () => {
    scene = await createRunningScene()
    const record = await seedRecord(scene.repos, { event_name: '自测半马' })

    const album = await ensureAlbumForRecord(scene.repos, record)
    assert.equal(album.race_record_id, record.id)
    assert.equal(album.name, '自测半马')

    const again = await ensureAlbumForRecord(scene.repos, record)
    assert.equal(again.id, album.id, '重复调用应复用同一相册')
  })

  test('历史成绩在打开相册页时补齐相册', async () => {
    scene = await createRunningScene()
    const record = await seedRecord(scene.repos, { event_name: '历史成绩' })
    assert.equal((await scene.repos.albums.findAll()).length, 0)

    const records = await scene.repos.raceRecords.listRecords({ limit: 50 })
    const result = await ensureAlbumCoverage(scene.repos, records)
    assert.equal(result.created.length, 1)
    assert.equal(result.albumsByKey.get(`record:${record.id}`).id, result.created[0].id)

    const second = await ensureAlbumCoverage(scene.repos, records)
    assert.equal(second.created.length, 0, '再次补齐不应新建')
  })

  test('相册归属键：赛事优先于记录', () => {
    assert.deepEqual(describeAlbumOwner({ id: 'r1', event_id: 'e1' }), {
      eventId: 'e1',
      recordId: null,
      key: 'event:e1'
    })
    assert.deepEqual(describeAlbumOwner({ id: 'r1', event_id: null }), {
      eventId: null,
      recordId: 'r1',
      key: 'record:r1'
    })
    assert.equal(buildAlbumName(''), '赛事相册')
    assert.ok(buildAlbumName('长'.repeat(80)).length <= 41)
  })
})

describe('赛事相册：照片导入与删除', () => {
  after(() => cleanupTempDirs())
  let scene

  afterEach(async () => {
    if (scene) {
      await scene.close()
      scene = null
    }
  })

  async function prepare() {
    scene = await createRunningScene()
    const record = await createRecord(scene.repos, recordForm())
    const album = await ensureAlbumForRecord(scene.repos, record)
    return { record, album }
  }

  test('照片导入成功并落在私有目录', async () => {
    const { album } = await prepare()
    const source = putPhoto(scene)

    const saved = await saveAlbumPhoto(scene.repos, { albumId: album.id, sourcePath: source })
    assert.ok(saved.photo.id)
    assert.ok(saved.photo.file_path.startsWith(albumPhotoDirectory(scene.fileManager)))
    assert.ok(saved.photo.file_path.indexOf(`/${ALBUM_PHOTO_DIR_NAME}/`) >= 0)
    assert.equal(fs.existsSync(saved.photo.file_path), true, '照片副本必须真实存在')
    assert.equal(saved.photo.file_size, TINY_PNG.length)
    assert.equal(saved.photo.album_id, album.id)
  })

  test('首张照片自动成为相册封面', async () => {
    const { album } = await prepare()
    const source = putPhoto(scene, 'first.png')
    const saved = await saveAlbumPhoto(scene.repos, { albumId: album.id, sourcePath: source })

    const refreshed = await scene.repos.albums.findActiveById(album.id)
    assert.equal(refreshed.cover_photo_id, saved.photo.id)

    const detail = await loadAlbumDetail(scene.repos, album.id)
    assert.equal(detail.coverPath, saved.photo.file_path)
    assert.equal(detail.photoCount, 1)
  })

  test('删除照片不影响相册与成绩', async () => {
    const { record, album } = await prepare()
    const source = putPhoto(scene, 'delete-me.png')
    const saved = await saveAlbumPhoto(scene.repos, { albumId: album.id, sourcePath: source })

    await removeAlbumPhoto(scene.repos, { photoId: saved.photo.id })

    assert.equal(fs.existsSync(saved.photo.file_path), false, '文件应被删除')
    assert.equal(await scene.repos.photos.countByAlbum(album.id), 0)
    assert.ok(await scene.repos.albums.findActiveById(album.id), '相册必须保留')
    assert.ok(await scene.repos.raceRecords.findActiveById(record.id), '成绩必须保留')
  })

  test('非法路径被拒绝且不产生记录', async () => {
    const { album } = await prepare()
    const outside = path.join(os.tmpdir(), 'runtrace-outside-' + Date.now() + '.png')
    fs.writeFileSync(outside, TINY_PNG)

    await assert.rejects(
      () => saveAlbumPhoto(scene.repos, { albumId: album.id, sourcePath: outside }),
      /不允许操作私有目录之外的文件|待导入的文件不存在/
    )
    assert.equal(await scene.repos.photos.countByAlbum(album.id), 0)
  })

  test('文件复制失败时数据库不产生照片记录', async () => {
    const { album } = await prepare()
    // 私有目录内不存在该文件：importFile 在复制阶段失败
    const missing = scene.filePath('missing-source.png')

    await assert.rejects(
      () => saveAlbumPhoto(scene.repos, { albumId: album.id, sourcePath: missing }),
      /待导入的文件不存在/
    )
    assert.equal(await scene.repos.photos.countByAlbum(album.id), 0)
  })

  test('文件删除失败时照片记录被写回（可恢复）', async () => {
    const { album } = await prepare()
    const source = putPhoto(scene, 'stubborn.png')
    const saved = await saveAlbumPhoto(scene.repos, { albumId: album.id, sourcePath: source })

    const original = scene.fileManager.driver.deleteFile
    scene.fileManager.driver.deleteFile = async () => {
      throw new Error('磁盘只读')
    }
    try {
      await assert.rejects(
        () => removeAlbumPhoto(scene.repos, { photoId: saved.photo.id }),
        /照片文件删除失败/
      )
    } finally {
      scene.fileManager.driver.deleteFile = original
    }

    const rows = await scene.repos.photos.findByAlbum(album.id)
    assert.equal(rows.length, 1, '删除失败后照片记录必须写回，便于重试')
    assert.equal(rows[0].id, saved.photo.id)

    // 恢复后可以正常重试删除
    await removeAlbumPhoto(scene.repos, { photoId: saved.photo.id })
    assert.equal(await scene.repos.photos.countByAlbum(album.id), 0)
  })

  test('照片可以移动到另一个相册', async () => {
    const { album } = await prepare()
    const other = await scene.repos.albums.createAlbum({ name: '另一个相册' })
    const source = putPhoto(scene, 'move-me.png')
    const saved = await saveAlbumPhoto(scene.repos, { albumId: album.id, sourcePath: source })

    await moveAlbumPhoto(scene.repos, { photoId: saved.photo.id, albumId: other.id })

    assert.equal(await scene.repos.photos.countByAlbum(album.id), 0)
    const targetPhotos = await scene.repos.photos.findByAlbum(other.id)
    assert.equal(targetPhotos.length, 1)
    assert.equal(targetPhotos[0].id, saved.photo.id)
  })

  test('相册列表带封面、日期与照片数，最多取上限条', async () => {
    const { album } = await prepare()
    const source = putPhoto(scene, 'list.png')
    await saveAlbumPhoto(scene.repos, { albumId: album.id, sourcePath: source })

    const view = await loadAlbumList(scene.repos)
    assert.equal(view.total, 1)
    assert.equal(view.totalPhotos, 1)
    assert.equal(view.withPhotos, 1)
    assert.equal(view.albums[0].name, '2026 广州马拉松')
    assert.equal(view.albums[0].photoCount, 1)
    assert.ok(view.albums[0].coverPath.endsWith('.png'))
    assert.equal(view.albums[0].dateText, '2026-12-20')
    assert.equal(view.albums[0].cityText, '广州')
  })

  test('重启后相册与照片数据保持', async () => {
    const { album } = await prepare()
    const source = putPhoto(scene, 'restart.png')
    const saved = await saveAlbumPhoto(scene.repos, { albumId: album.id, sourcePath: source })
    await scene.close()

    const db = await initDatabase({
      driver: scene.createDriver(),
      config: scene.config,
      logger: { info() {}, warn() {}, error() {} }
    })
    const repos = createRepositories({ db, fileManager: scene.fileManager })
    const detail = await loadAlbumDetail(repos, album.id)
    assert.equal(detail.photoCount, 1)
    assert.equal(detail.photos[0].path, saved.photo.file_path)
    assert.equal(fs.existsSync(saved.photo.file_path), true)
    await db.close()
  })

  test('相册删除按数据库约束级联照片记录', async () => {
    const { album } = await prepare()
    const source = putPhoto(scene, 'cascade.png')
    const saved = await saveAlbumPhoto(scene.repos, { albumId: album.id, sourcePath: source })

    const result = await scene.repos.albums.deleteAlbum(album.id)
    assert.equal(result.photoCount, 1)
    assert.equal(await scene.repos.photos.countByAlbum(album.id), 0)
    assert.equal(fs.existsSync(saved.photo.file_path), false, '相册删除后照片文件也应清理')
  })
})
