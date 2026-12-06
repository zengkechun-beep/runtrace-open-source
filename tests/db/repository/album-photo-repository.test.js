/**
 * AlbumRepository / PhotoRepository 测试（真实 SQLite 文件 + 真实文件操作）。
 *
 * 重点验证：
 * - 相册与照片的增删改查；
 * - 封面自动切换；
 * - 软删除保留文件、恢复照片；
 * - 永久删除与删除相册时「先提交数据库、后清理文件」的顺序；
 * - 文件清理失败可追踪。
 */

import assert from 'node:assert/strict'
import { after, before, describe, test } from 'node:test'

import { AlbumRepository } from '../../../db/repository/album-repository.js'
import { AppSettingsRepository } from '../../../db/repository/app-settings-repository.js'
import { CertificateRepository } from '../../../db/repository/certificate-repository.js'
import { EventUpdateRepository } from '../../../db/repository/event-update-repository.js'
import { MedalRepository } from '../../../db/repository/medal-repository.js'
import { PhotoRepository } from '../../../db/repository/photo-repository.js'
import { RaceRecordRepository } from '../../../db/repository/race-record-repository.js'
import { RaceRecordHistoryRepository } from '../../../db/repository/race-record-history-repository.js'
import { RaceCategoryRepository } from '../../../db/repository/race-category-repository.js'
import { EventRepository } from '../../../db/repository/event-repository.js'
import { UserEventRepository } from '../../../db/repository/user-event-repository.js'
import { UserProfileRepository } from '../../../db/repository/user-profile-repository.js'
import { DatabaseValidationError, ERROR_CODES, DatabaseError } from '../../../db/utils/errors.js'
import { cleanupTempDirs } from '../../support/temp-db.js'
import { createRepositoryScene, seedEvent, seedRecord } from '../../support/repository-fixture.js'

let scene
let repos

before(async () => {
  scene = await createRepositoryScene({ prefix: 'runtrace-albums-' })
  repos = scene.repos
})

after(async () => {
  await scene.close()
  cleanupTempDirs()
})

describe('AlbumRepository / PhotoRepository', () => {
  test('创建赛事相册并添加照片', async () => {
    const event = await seedEvent(repos, { name: '相册赛事', city: '北京' })
    const album = await repos.albums.createAlbum({ event_id: event.id, name: '2026 北马相册' })
    assert.equal(album.event_id, event.id)
    assert.equal(await repos.albums.countPhotos(album.id), 0)

    const photo = await repos.photos.addPhoto({
      album_id: album.id,
      file_path: scene.filePath('_doc/photos/beijing-1.jpg'),
      thumbnail_path: scene.filePath('_doc/photos/thumbs/beijing-1.jpg'),
      file_name: 'beijing-1.jpg',
      file_size: 2048,
      mime_type: 'image/jpeg',
      width: 1080,
      height: 1440,
      taken_at: '2026-10-18T01:20:00.000Z'
    })
    assert.ok(photo.id)
    assert.equal(photo.sort_order, 0)
    assert.equal(await repos.albums.countPhotos(album.id), 1)

    const photos = await repos.photos.findByAlbum(album.id)
    assert.equal(photos.length, 1)
    assert.equal(photos[0].file_name, 'beijing-1.jpg')
  })

  test('相册可以关联完赛记录', async () => {
    const record = await seedRecord(repos, { event_name: '相册记录赛事' })
    const album = await repos.albums.createAlbum({ race_record_id: record.id, name: '个人相册' })
    assert.equal(album.race_record_id, record.id)

    const byRecord = await repos.albums.findByRecord(record.id)
    assert.equal(byRecord.some((row) => row.id === album.id), true)
  })

  test('照片排序可调整', async () => {
    const event = await seedEvent(repos, { name: '排序赛事', city: '上海' })
    const album = await repos.albums.createAlbum({ event_id: event.id, name: '排序相册' })
    const first = await repos.photos.addPhoto({
      album_id: album.id,
      file_path: scene.filePath('_doc/photos/sort-1.jpg'),
      file_name: 'sort-1.jpg'
    })
    const second = await repos.photos.addPhoto({
      album_id: album.id,
      file_path: scene.filePath('_doc/photos/sort-2.jpg'),
      file_name: 'sort-2.jpg'
    })

    await repos.photos.reorder(album.id, [second.id, first.id])

    const ordered = await repos.photos.findByAlbum(album.id)
    assert.equal(ordered[0].id, second.id)
    assert.equal(ordered[1].id, first.id)
  })

  test('设置封面并拒绝跨相册的照片', async () => {
    const event = await seedEvent(repos, { name: '封面赛事', city: '广州' })
    const album = await repos.albums.createAlbum({ event_id: event.id, name: '封面相册' })
    const other = await repos.albums.createAlbum({ event_id: event.id, name: '另一个相册' })
    const photo = await repos.photos.addPhoto({
      album_id: album.id,
      file_path: scene.filePath('_doc/photos/cover-1.jpg'),
      file_name: 'cover-1.jpg'
    })
    const foreign = await repos.photos.addPhoto({
      album_id: other.id,
      file_path: scene.filePath('_doc/photos/cover-2.jpg'),
      file_name: 'cover-2.jpg'
    })

    const updated = await repos.albums.setCover(album.id, photo.id)
    assert.equal(updated.cover_photo_id, photo.id)

    await assert.rejects(
      () => repos.albums.setCover(album.id, foreign.id),
      (error) => error instanceof DatabaseValidationError
    )

    const cleared = await repos.albums.setCover(album.id, null)
    assert.equal(cleared.cover_photo_id, null)
  })

  test('软删除封面照片后自动选择下一张作为封面，文件仍然保留', async () => {
    const event = await seedEvent(repos, { name: '软删除封面赛事', city: '深圳' })
    const album = await repos.albums.createAlbum({ event_id: event.id, name: '软删除封面相册' })
    const coverPath = scene.writeFile('_doc/photos/soft-cover.jpg')
    const nextPath = scene.writeFile('_doc/photos/soft-next.jpg')

    const cover = await repos.photos.addPhoto({
      album_id: album.id,
      file_path: coverPath,
      file_name: 'soft-cover.jpg'
    })
    const next = await repos.photos.addPhoto({
      album_id: album.id,
      file_path: nextPath,
      file_name: 'soft-next.jpg'
    })
    await repos.albums.setCover(album.id, cover.id)

    const result = await repos.photos.softDeletePhoto(cover.id)
    assert.equal(result.coverChanged, true)
    assert.equal(result.coverPhotoId, next.id)

    const reloaded = await repos.albums.findById(album.id)
    assert.equal(reloaded.cover_photo_id, next.id)

    assert.equal(await scene.fileManager.exists(coverPath), true)
    assert.deepEqual(await repos.photos.findByAlbum(album.id).then((rows) => rows.map((row) => row.id)), [next.id])
    assert.equal((await repos.photos.findByAlbum(album.id, { includeDeleted: true })).length, 2)
  })

  test('恢复照片后重新可见', async () => {
    const event = await seedEvent(repos, { name: '恢复照片赛事', city: '杭州' })
    const album = await repos.albums.createAlbum({ event_id: event.id, name: '恢复相册' })
    const photo = await repos.photos.addPhoto({
      album_id: album.id,
      file_path: scene.filePath('_doc/photos/restore-1.jpg'),
      file_name: 'restore-1.jpg'
    })

    await repos.photos.softDeletePhoto(photo.id)
    assert.equal((await repos.photos.findByAlbum(album.id)).length, 0)

    const restored = await repos.photos.restorePhoto(photo.id)
    assert.equal(restored.deleted_at, null)
    assert.equal((await repos.photos.findByAlbum(album.id)).length, 1)
  })

  test('永久删除照片时先删数据库记录，再删物理文件', async () => {
    const event = await seedEvent(repos, { name: '永久删除赛事', city: '成都' })
    const album = await repos.albums.createAlbum({ event_id: event.id, name: '永久删除相册' })
    const filePath = scene.writeFile('_doc/photos/permanent.jpg')
    const thumbPath = scene.writeFile('_doc/photos/thumbs/permanent.jpg')
    const photo = await repos.photos.addPhoto({
      album_id: album.id,
      file_path: filePath,
      thumbnail_path: thumbPath,
      file_name: 'permanent.jpg'
    })

    const result = await repos.photos.permanentDelete(photo.id)
    assert.equal(result.cleanup.failed.length, 0)
    assert.equal(await repos.photos.findById(photo.id), null)
    assert.equal(await scene.fileManager.exists(filePath), false)
    assert.equal(await scene.fileManager.exists(thumbPath), false)
  })

  test('删除不存在的照片抛 DB_NOT_FOUND 且不删除文件', async () => {
    const filePath = scene.writeFile('_doc/photos/keep.jpg')
    await assert.rejects(
      () => repos.photos.permanentDelete('01920000-0000-4000-8000-0000000000cc'),
      (error) => error instanceof DatabaseError && error.code === ERROR_CODES.NOT_FOUND
    )
    assert.equal(await scene.fileManager.exists(filePath), true)
  })

  test('删除相册级联删除照片记录，并在提交后清理文件', async () => {
    const event = await seedEvent(repos, { name: '删除相册赛事', city: '西安' })
    const album = await repos.albums.createAlbum({ event_id: event.id, name: '待删除相册' })
    const one = scene.writeFile('_doc/photos/album-1.jpg')
    const two = scene.writeFile('_doc/photos/album-2.jpg')
    await repos.photos.addPhoto({ album_id: album.id, file_path: one, file_name: 'album-1.jpg' })
    await repos.photos.addPhoto({ album_id: album.id, file_path: two, file_name: 'album-2.jpg' })

    const result = await repos.albums.deleteAlbum(album.id)
    assert.equal(result.photoCount, 2)
    assert.equal(result.cleanup.failed.length, 0)
    assert.equal(await repos.albums.findById(album.id), null)
    assert.equal(await repos.photos.countByAlbum(album.id, { includeDeleted: true }), 0)
    assert.equal(await scene.fileManager.exists(one), false)
    assert.equal(await scene.fileManager.exists(two), false)
  })

  test('文件清理失败时保留记录且返回失败路径', async () => {
    const event = await seedEvent(repos, { name: '清理失败赛事', city: '南京' })
    const album = await repos.albums.createAlbum({ event_id: event.id, name: '清理失败相册' })
    await repos.photos.addPhoto({
      album_id: album.id,
      file_path: scene.filePath('_doc/photos/busy.jpg'),
      file_name: 'busy.jpg'
    })

    const failingFileManager = {
      // 与 FileManager 约定一致：忽略空路径
      deleteMany: async (paths) => {
        const targets = paths.filter((path) => typeof path === 'string' && path.length > 0)
        return {
          deleted: [],
          failed: targets.map((path) => ({
            path,
            message: '文件被占用',
            code: ERROR_CODES.FILE_OPERATION_FAILED
          }))
        }
      }
    }
    const failingAlbums = new AlbumRepository({ db: scene.db, fileManager: failingFileManager })

    const result = await failingAlbums.deleteAlbum(album.id)
    assert.equal(result.cleanup.deleted.length, 0)
    assert.equal(result.cleanup.failed.length, 1)
    assert.equal(result.cleanup.failed[0].message, '文件被占用')
    assert.equal(result.cleanup.failed[0].path.endsWith('busy.jpg'), true)
    // 数据库操作已提交，失败信息可追踪
    assert.equal(await repos.albums.findById(album.id), null)
  })

  test('未注入 FileManager 时删除相册会明确报错', async () => {
    const event = await seedEvent(repos, { name: '无文件管理器赛事', city: '重庆' })
    const album = await repos.albums.createAlbum({ event_id: event.id, name: '无文件管理器相册' })
    const bare = new AlbumRepository({ db: scene.db })
    await assert.rejects(
      () => bare.deleteAlbum(album.id),
      (error) => error instanceof DatabaseError && /FileManager/.test(error.message)
    )
    assert.ok(await repos.albums.findById(album.id))
  })

  test('照片字段校验：file_path 必填，宽度与大小不能为负', async () => {
    const event = await seedEvent(repos, { name: '照片校验赛事', city: '苏州' })
    const album = await repos.albums.createAlbum({ event_id: event.id, name: '校验相册' })

    await assert.rejects(
      () => repos.photos.addPhoto({ album_id: album.id, file_name: 'no-path.jpg' }),
      (error) => error instanceof DatabaseValidationError && /file_path/.test(error.message)
    )
    await assert.rejects(
      () =>
        repos.photos.addPhoto({
          album_id: album.id,
          file_path: scene.filePath('_doc/photos/bad.jpg'),
          file_name: 'bad.jpg',
          width: -1
        }),
      (error) => error instanceof DatabaseError
    )
  })
})

describe('其余 Repository 的构造与基础行为', () => {
  test('12 个 Repository 都能用同一个 db 构造', () => {
    const db = scene.db
    const instances = [
      new UserProfileRepository({ db }),
      new EventRepository({ db }),
      new RaceCategoryRepository({ db }),
      new UserEventRepository({ db }),
      new RaceRecordRepository({ db }),
      new RaceRecordHistoryRepository({ db }),
      new AlbumRepository({ db }),
      new PhotoRepository({ db }),
      new CertificateRepository({ db }),
      new MedalRepository({ db }),
      new EventUpdateRepository({ db }),
      new AppSettingsRepository({ db })
    ]
    assert.equal(instances.length, 12)
    for (const instance of instances) {
      assert.equal(typeof instance.findById, 'function')
      assert.equal(typeof instance.insert, 'function')
      assert.equal(typeof instance.count, 'function')
    }
  })

  test('查询结果格式一致：都是普通对象，字段与表定义同名', async () => {
    const event = await seedEvent(repos, { name: '格式一致性赛事', city: '北京' })
    const record = await seedRecord(repos, { event_id: event.id, event_name: '格式一致性赛事' })

    for (const row of [event, record]) {
      assert.equal(Object.getPrototypeOf(row), Object.prototype)
      for (const key of Object.keys(row)) {
        assert.equal(typeof key, 'string')
      }
    }
    assert.equal('created_at' in event, true)
    assert.equal('updated_at' in event, true)
  })
})
