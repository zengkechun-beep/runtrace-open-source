/**
 * 第十四阶段：相册与证书相关页面的行为与结构测试。
 *
 * 页面本身运行在 weex 渲染层，这里用两层可执行断言覆盖任务书要求的页面项：
 * 1) 页面数据来源（loadAlbumList / loadAlbumDetail / loadCertificateBlock）在真实 SQLite 上的行为；
 * 2) 页面模板与导航配置的静态结构（入口、证书区块、奖牌区块必须同时存在）。
 */

import { test, describe, afterEach, after } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

import { cleanupTempDirs } from '../support/temp-db.js'
import { createRunningScene } from '../support/running-fixture.js'
import { seedRecord } from '../support/repository-fixture.js'
import {
  ensureAlbumForRecord,
  loadAlbumDetail,
  loadAlbumList,
  removeAlbumPhoto,
  saveAlbumPhoto
} from '../../services/running/album-service.js'
import { loadCertificateBlock, removeCertificate, uploadCertificate } from '../../services/running/certificate-service.js'
import { createRecord } from '../../services/running/record-service.js'
import { loadMedalWall } from '../../services/running/medal-service.js'

const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8AAAwAB/AL+2wAAAABJRU5ErkJggg==',
  'base64'
)

const here = path.dirname(fileURLToPath(import.meta.url))
const repoRoot = path.resolve(here, '..', '..')

function read(relativePath) {
  return readFileSync(path.join(repoRoot, relativePath), 'utf8')
}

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

describe('相册与证书页面：数据来源', () => {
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

  test('相册列表可以正常打开并给出卡片', async () => {
    await prepare()
    const view = await loadAlbumList(scene.repos)
    assert.equal(view.hasAlbums, true)
    assert.equal(view.total, 1)
    assert.equal(view.albums[0].name, '2026 广州马拉松')
    assert.equal(view.albums[0].photoCount, 0)
    assert.equal(view.albums[0].coverPath, '')
  })

  test('相册详情可以正常打开并给出照片网格数据', async () => {
    const { album } = await prepare()
    const source = scene.writeFile('grid.png', TINY_PNG)
    await saveAlbumPhoto(scene.repos, { albumId: album.id, sourcePath: source })

    const detail = await loadAlbumDetail(scene.repos, album.id)
    assert.equal(detail.photoCount, 1)
    assert.equal(detail.photos.length, 1)
    assert.ok(detail.photos[0].path.endsWith('.png'))
    assert.ok(detail.photos[0].fileName)
  })

  test('空相册返回空态标记', async () => {
    const { album } = await prepare()
    const detail = await loadAlbumDetail(scene.repos, album.id)
    assert.equal(detail.empty, true)
    assert.deepEqual(detail.photos, [])
    assert.equal(detail.coverPath, '')
  })

  test('添加照片后相册计数增加', async () => {
    const { album } = await prepare()
    const source = scene.writeFile('add.png', TINY_PNG)
    await saveAlbumPhoto(scene.repos, { albumId: album.id, sourcePath: source })

    const view = await loadAlbumList(scene.repos)
    assert.equal(view.totalPhotos, 1)
    assert.equal(view.albums[0].photoCount, 1)
  })

  test('删除照片后相册仍在且计数回落', async () => {
    const { album } = await prepare()
    const source = scene.writeFile('remove.png', TINY_PNG)
    const saved = await saveAlbumPhoto(scene.repos, { albumId: album.id, sourcePath: source })
    await removeAlbumPhoto(scene.repos, { photoId: saved.photo.id })

    const view = await loadAlbumList(scene.repos)
    assert.equal(view.total, 1, '相册本身不能被删除')
    assert.equal(view.albums[0].photoCount, 0)
  })

  test('上传证书后证书区块可见', async () => {
    const { record } = await prepare()
    const source = scene.writeFile('cert.png', TINY_PNG)
    const saved = await uploadCertificate(scene.repos, { recordId: record.id, sourcePath: source })

    assert.equal(saved.block.hasCertificates, true)
    assert.equal(saved.block.certificates[0].path, saved.certificate.file_path)
    assert.equal(saved.block.certificates[0].typeLabel, '证书照片')
  })

  test('删除证书后证书区块回到空态，成绩仍在', async () => {
    const { record } = await prepare()
    const source = scene.writeFile('cert-remove.png', TINY_PNG)
    const saved = await uploadCertificate(scene.repos, { recordId: record.id, sourcePath: source })
    const removed = await removeCertificate(scene.repos, { certificateId: saved.certificate.id })

    assert.equal(removed.block.hasCertificates, false)
    assert.equal(removed.block.count, 0)
    assert.ok(await scene.repos.raceRecords.findActiveById(record.id))
  })

  test('多次进入页面不会重复建相册（返回状态稳定）', async () => {
    await prepare()
    const first = await loadAlbumList(scene.repos)
    const second = await loadAlbumList(scene.repos)
    assert.equal(first.total, 1)
    assert.equal(second.total, 1)
    assert.equal(second.albums[0].id, first.albums[0].id)
    assert.equal((await scene.repos.albums.findAll()).length, 1)
  })

  test('相册与照片操作不影响奖牌墙', async () => {
    const { album } = await prepare()
    const source = scene.writeFile('medal.png', TINY_PNG)
    const saved = await saveAlbumPhoto(scene.repos, { albumId: album.id, sourcePath: source })
    await removeAlbumPhoto(scene.repos, { photoId: saved.photo.id })

    const wall = await loadMedalWall(scene.repos)
    assert.equal(wall.total, 1, '第十三阶段奖牌仍然存在')
    assert.equal(wall.medals[0].eventNameShort.length > 0, true)
  })

  test('证书不影响奖牌与相册', async () => {
    const { record, album } = await prepare()
    const source = scene.writeFile('both.png', TINY_PNG)
    await uploadCertificate(scene.repos, { recordId: record.id, sourcePath: source })

    const wall = await loadMedalWall(scene.repos)
    const detail = await loadAlbumDetail(scene.repos, album.id)
    assert.equal(wall.total, 1)
    assert.equal(detail.album.id, album.id)
  })

  test('记录详情可以从相册回到成绩详情', async () => {
    const { album, record } = await prepare()
    const detail = await loadAlbumDetail(scene.repos, album.id)
    assert.equal(detail.card.recordPath, `/pages/running/record-detail?id=${record.id}`)
    const block = await loadCertificateBlock(scene.repos, record.id)
    assert.equal(block.count, 0)
  })

  test('相册照片与证书都能在批量记录场景下正确归属', async () => {
    scene = await createRunningScene()
    const a = await createRecord(scene.repos, recordForm())
    const b = await createRecord(scene.repos, recordForm({ event_name: '2026 佛山半程马拉松', city: '佛山' }))
    const albumA = await ensureAlbumForRecord(scene.repos, a)
    const albumB = await ensureAlbumForRecord(scene.repos, b)

    const photoA = scene.writeFile('a.png', TINY_PNG)
    await saveAlbumPhoto(scene.repos, { albumId: albumA.id, sourcePath: photoA })
    const certB = scene.writeFile('b-cert.png', TINY_PNG)
    await uploadCertificate(scene.repos, { recordId: b.id, sourcePath: certB })

    const detailA = await loadAlbumDetail(scene.repos, albumA.id)
    const detailB = await loadAlbumDetail(scene.repos, albumB.id)
    assert.equal(detailA.photoCount, 1)
    assert.equal(detailB.photoCount, 0)
    assert.equal((await loadCertificateBlock(scene.repos, b.id)).count, 1)
    assert.equal((await loadCertificateBlock(scene.repos, a.id)).count, 0)
  })
})

describe('相册与证书页面：结构校验', () => {
  test('相册列表与详情页已注册并带标题', () => {
    const config = JSON.parse(read('pages.json'))
    const registered = new Map(config.pages.map((page) => [page.path, page]))
    const list = registered.get('pages/running/albums')
    const detail = registered.get('pages/running/album-detail')
    assert.ok(list, '相册列表页应已注册')
    assert.ok(detail, '相册详情页应已注册')
    assert.equal(list.style.navigationBarTitleText, '我的赛事相册')
    assert.equal(detail.style.navigationBarTitleText, '赛事相册')
  })

  test('相册列表页包含标题、空态与详情入口', () => {
    const source = read('pages/running/albums.vue')
    assert.ok(source.includes('我的赛事相册'))
    assert.ok(source.includes('还没有赛事相册'))
    assert.ok(source.includes('/pages/running/album-detail'))
    assert.ok(source.includes('photoCount'))
  })

  test('相册详情页包含网格、添加入口与删除操作', () => {
    const source = read('pages/running/album-detail.vue')
    assert.ok(source.includes('添加照片'))
    assert.ok(source.includes('这个相册还没有照片'))
    assert.ok(source.includes('confirmRemove'))
    assert.ok(source.includes('previewImage'))
  })

  test('成绩详情页同时保留证书区块与第十三阶段奖牌区块', () => {
    const source = read('pages/running/record-detail.vue')
    assert.ok(source.includes('完赛证书'), '应包含证书区块')
    assert.ok(source.includes('上传完赛证书'), '应包含证书上传入口')
    assert.ok(source.includes('电子奖牌'), '不得移除第十三阶段奖牌区块')
    assert.ok(source.includes('真实奖牌照片'), '不得移除奖牌照片区块')
    assert.ok(source.includes('chooseCertificate'))
    assert.ok(source.includes('previewCertificate'))
  })

  test('跑马主页与我的页都有赛事相册入口', () => {
    const running = read('pages/running/index.vue')
    const profile = read('pages/profile/index.vue')
    assert.ok(running.includes('/pages/running/albums'))
    assert.ok(profile.includes('/pages/running/albums'))
    assert.ok(running.includes('全部相册'))
    assert.ok(profile.includes('我的赛事相册'))
  })

  test('底部 TabBar 未被修改为五个入口', () => {
    const config = JSON.parse(read('pages.json'))
    assert.equal(config.tabBar.list.length, 4)
    assert.deepEqual(
      config.tabBar.list.map((item) => item.text),
      ['首页', '赛事', '足迹', '我的']
    )
  })
})
