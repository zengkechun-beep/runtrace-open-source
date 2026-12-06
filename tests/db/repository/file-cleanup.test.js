/**
 * 文件清理失败处理测试（真实 SQLite + 真实临时文件）。
 *
 * 验收要求：
 * 1. 文件删除失败时数据库操作已经提交；
 * 2. 不谎报文件删除成功（失败路径不得出现在 cleanup.deleted 里）；
 * 3. 失败路径与错误信息返回给调用方；
 * 4. 调用方可以保留失败信息并在之后重试；
 * 5. 一个文件删除失败不会阻止其他文件清理。
 */

import assert from 'node:assert/strict'
import { after, before, describe, test } from 'node:test'

import { createRepositories } from '../../../db/repository/index.js'
import { FileManager } from '../../../db/services/file-manager.js'
import { ERROR_CODES } from '../../../db/utils/errors.js'
import { cleanupTempDirs } from '../../support/temp-db.js'
import {
  createRepositoryScene,
  seedEvent,
  seedRecord,
  silentLogger
} from '../../support/repository-fixture.js'

let scene
let repos
let failingRepos

/** 被「占用」的路径会删除失败，其余路径正常删除 */
const LOCKED_MARKER = 'locked'

/**
 * 包装真实驱动：deleteFile 遇到 locked 路径时抛错，其余方法透传。
 * @param {object} base 真实驱动
 * @returns {object} 带故障注入的驱动
 */
function createLockedDriver(base) {
  return new Proxy(base, {
    get(target, property) {
      if (property === 'deleteFile') {
        return async (path) => {
          if (String(path).includes(LOCKED_MARKER)) {
            throw new Error('文件被占用')
          }
          return target.deleteFile(path)
        }
      }
      const value = target[property]
      return typeof value === 'function' ? value.bind(target) : value
    }
  })
}

/** 收集所有失败路径，供「稍后重试」使用 */
const retryPaths = []

before(async () => {
  scene = await createRepositoryScene({ prefix: 'runtrace-cleanup-' })
  repos = scene.repos

  const failingManager = new FileManager({
    driver: createLockedDriver(scene.createDriver()),
    privateRoot: scene.directory,
    logger: silentLogger
  })
  failingRepos = createRepositories({ db: scene.db, fileManager: failingManager })
})

after(async () => {
  await scene.close()
  cleanupTempDirs()
})

const assertFailure = (failure) => {
  assert.equal(typeof failure.path, 'string')
  assert.equal(failure.path.includes(LOCKED_MARKER), true)
  // FileManager 会保留底层错误原因，并在消息里带上具体路径
  assert.equal(/文件被占用/.test(failure.message), true)
  assert.equal(failure.code, ERROR_CODES.FILE_OPERATION_FAILED)
}

describe('文件清理失败处理', () => {
  test('删除相册：数据库已提交，失败文件如实返回，其他文件照常删除', async () => {
    const event = await seedEvent(repos, { name: '相册清理失败赛事', city: '合肥' })
    const album = await repos.albums.createAlbum({ event_id: event.id, name: '清理失败相册' })
    const okPath = scene.writeFile('_doc/photos/cleanup-ok.jpg')
    const lockedPath = scene.writeFile('_doc/photos/cleanup-locked.jpg')
    await repos.photos.addPhoto({ album_id: album.id, file_path: okPath, file_name: 'cleanup-ok.jpg' })
    await repos.photos.addPhoto({
      album_id: album.id,
      file_path: lockedPath,
      file_name: 'cleanup-locked.jpg'
    })

    const result = await failingRepos.albums.deleteAlbum(album.id)

    // 1. 数据库操作已提交
    assert.equal(await repos.albums.findById(album.id), null)
    assert.equal(await repos.photos.countByAlbum(album.id, { includeDeleted: true }), 0)

    // 2/3. 失败文件不被计入成功，失败信息完整返回
    assert.equal(result.cleanup.deleted.length, 1)
    assert.equal(result.cleanup.deleted[0].includes('cleanup-ok.jpg'), true)
    assert.equal(result.cleanup.failed.length, 1)
    assertFailure(result.cleanup.failed[0])

    // 5. 一个文件失败不影响其他文件
    assert.equal(await scene.fileManager.exists(okPath), false)
    assert.equal(await scene.fileManager.exists(lockedPath), true)

    retryPaths.push(...result.cleanup.failed.map((failure) => failure.path))
  })

  test('永久删除照片：主文件已删除，缩略图失败被如实记录', async () => {
    const event = await seedEvent(repos, { name: '照片清理失败赛事', city: '南昌' })
    const album = await repos.albums.createAlbum({ event_id: event.id, name: '照片相册' })
    const filePath = scene.writeFile('_doc/photos/photo-ok.jpg')
    const thumbnailPath = scene.writeFile('_doc/photos/photo-locked-thumb.jpg')
    const photo = await repos.photos.addPhoto({
      album_id: album.id,
      file_path: filePath,
      thumbnail_path: thumbnailPath,
      file_name: 'photo-ok.jpg'
    })

    const result = await failingRepos.photos.permanentDelete(photo.id)

    assert.equal(await repos.photos.findById(photo.id), null)
    assert.equal(result.cleanup.deleted.length, 1)
    assert.equal(result.cleanup.deleted[0].includes('photo-ok.jpg'), true)
    assert.equal(result.cleanup.failed.length, 1)
    assertFailure(result.cleanup.failed[0])
    assert.equal(await scene.fileManager.exists(filePath), false)
    assert.equal(await scene.fileManager.exists(thumbnailPath), true)

    retryPaths.push(...result.cleanup.failed.map((failure) => failure.path))
  })

  test('删除证书：文件失败不影响数据库删除，也不谎报成功', async () => {
    const record = await seedRecord(repos, { event_name: '证书清理失败赛事' })
    const filePath = scene.writeFile('_doc/certificates/locked-certificate.pdf')
    const certificate = await failingRepos.certificates.addCertificate({
      record_id: record.id,
      file_path: filePath,
      file_name: 'locked-certificate.pdf',
      certificate_type: 'electronic'
    })

    const result = await failingRepos.certificates.deleteCertificate(certificate.id)

    assert.equal(await repos.certificates.findById(certificate.id), null)
    assert.equal(result.cleanup.deleted.length, 0)
    assert.equal(result.cleanup.failed.length, 1)
    assertFailure(result.cleanup.failed[0])
    assert.equal(await scene.fileManager.exists(filePath), true)

    retryPaths.push(...result.cleanup.failed.map((failure) => failure.path))
  })

  test('删除奖牌：图片删除失败时数据库记录仍然删除，真实奖牌照片照常清理', async () => {
    const record = await seedRecord(repos, { event_name: '奖牌清理失败赛事' })
    const imagePath = scene.writeFile('_doc/medals/locked-medal.png')
    const photoPath = scene.writeFile('_doc/medals/real-medal-ok.jpg')
    const medal = await failingRepos.medals.createMedal({
      record_id: record.id,
      medal_name: '清理失败奖牌',
      design_template: 'classic',
      design_version: 1,
      medal_image_path: imagePath,
      real_medal_photo_path: photoPath
    })

    const result = await failingRepos.medals.deleteMedal(medal.id)

    assert.equal(await repos.medals.findById(medal.id), null)
    assert.equal(result.cleanup.failed.length, 1)
    assertFailure(result.cleanup.failed[0])
    assert.equal(result.cleanup.deleted.length, 1)
    assert.equal(result.cleanup.deleted[0].includes('real-medal-ok.jpg'), true)
    assert.equal(await scene.fileManager.exists(photoPath), false)
    assert.equal(await scene.fileManager.exists(imagePath), true)

    retryPaths.push(...result.cleanup.failed.map((failure) => failure.path))
  })

  test('调用方可用之前返回的失败路径稍后重试清理', async () => {
    assert.equal(retryPaths.length, 4)

    // 模拟「稍后重试」：使用正常的文件管理器再次清理失败清单
    const retry = await scene.fileManager.deleteMany(retryPaths)
    assert.equal(retry.failed.length, 0)
    assert.equal(retry.deleted.length, retryPaths.length)

    for (const path of retryPaths) {
      assert.equal(await scene.fileManager.exists(path), false)
    }
  })
})
