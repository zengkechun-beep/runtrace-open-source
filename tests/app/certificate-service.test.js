/**
 * 第十四阶段：完赛证书上传、查看与删除的真实 SQLite 测试。
 *
 * 全部使用临时目录中的真实 SQLite 文件与真实文件系统，不 Mock Repository。
 */

import { test, describe, afterEach, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { cleanupTempDirs } from '../support/temp-db.js'
import { createRunningScene } from '../support/running-fixture.js'
import { seedRecord } from '../support/repository-fixture.js'
import {
  CERTIFICATE_DIR_NAME,
  CERTIFICATE_TYPE_OPTIONS,
  certificateDirectory,
  describeCertificateType,
  loadCertificateBlock,
  normalizeCertificateType,
  removeCertificate,
  uploadCertificate
} from '../../services/running/certificate-service.js'
import { initDatabase } from '../../db/init.js'
import { createRepositories } from '../../db/repository/index.js'

/** 真实的 1×1 PNG 文件内容 */
const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8AAAwAB/AL+2wAAAABJRU5ErkJggg==',
  'base64'
)

function putFile(scene, name = 'certificate.png') {
  return scene.writeFile(name, TINY_PNG)
}

describe('完赛证书：上传与关联', () => {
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
    const record = await seedRecord(scene.repos)
    return { record }
  }

  test('上传证书成功并写入证书记录', async () => {
    const { record } = await prepare()
    const source = putFile(scene)

    const saved = await uploadCertificate(scene.repos, {
      recordId: record.id,
      sourcePath: source,
      certificateType: 'official'
    })

    assert.ok(saved.certificate.id)
    assert.equal(saved.certificate.record_id, record.id)
    assert.equal(saved.certificate.certificate_type, 'official')
    assert.equal(saved.view.typeLabel, '官方证书')
    assert.equal(saved.block.count, 1)
    assert.equal(saved.block.hasCertificates, true)
  })

  test('证书文件保存在私有目录且真实存在', async () => {
    const { record } = await prepare()
    const source = putFile(scene, 'private.png')

    const saved = await uploadCertificate(scene.repos, { recordId: record.id, sourcePath: source })
    assert.ok(saved.certificate.file_path.startsWith(certificateDirectory(scene.fileManager)))
    assert.ok(saved.certificate.file_path.indexOf(`/${CERTIFICATE_DIR_NAME}/`) >= 0)
    assert.equal(fs.existsSync(saved.certificate.file_path), true)
    assert.equal(saved.certificate.file_size, TINY_PNG.length)
  })

  test('同一成绩允许多份证书（符合现有数据库约束）', async () => {
    const { record } = await prepare()
    const first = putFile(scene, 'a.png')
    const second = putFile(scene, 'b.png')

    await uploadCertificate(scene.repos, { recordId: record.id, sourcePath: first })
    await uploadCertificate(scene.repos, { recordId: record.id, sourcePath: second })

    const block = await loadCertificateBlock(scene.repos, record.id)
    assert.equal(block.count, 2)
    assert.equal(block.certificates.length, 2)
    const other = await seedRecord(scene.repos, { event_name: '另一场比赛' })
    assert.equal((await loadCertificateBlock(scene.repos, other.id)).count, 0)
  })

  test('删除证书不影响完赛记录', async () => {
    const { record } = await prepare()
    const source = putFile(scene)
    const saved = await uploadCertificate(scene.repos, { recordId: record.id, sourcePath: source })

    const removed = await removeCertificate(scene.repos, { certificateId: saved.certificate.id })

    assert.equal(removed.block.count, 0)
    assert.equal(fs.existsSync(saved.certificate.file_path), false, '证书文件应被删除')
    const stillThere = await scene.repos.raceRecords.findActiveById(record.id)
    assert.ok(stillThere, '完赛记录必须保留')
  })

  test('非法路径被拒绝且不产生记录', async () => {
    const { record } = await prepare()
    const outside = path.join(os.tmpdir(), 'runtrace-cert-' + Date.now() + '.png')
    fs.writeFileSync(outside, TINY_PNG)

    await assert.rejects(
      () => uploadCertificate(scene.repos, { recordId: record.id, sourcePath: outside }),
      /不允许操作私有目录之外的文件|待导入的文件不存在/
    )
    assert.equal((await loadCertificateBlock(scene.repos, record.id)).count, 0)
  })

  test('文件复制失败时不产生数据库记录', async () => {
    const { record } = await prepare()
    const missing = scene.filePath('missing-certificate.png')

    await assert.rejects(
      () => uploadCertificate(scene.repos, { recordId: record.id, sourcePath: missing }),
      /待导入的文件不存在/
    )
    assert.equal((await loadCertificateBlock(scene.repos, record.id)).count, 0)
  })

  test('文件删除失败时证书记录被写回（可恢复）', async () => {
    const { record } = await prepare()
    const source = putFile(scene, 'stubborn-cert.png')
    const saved = await uploadCertificate(scene.repos, { recordId: record.id, sourcePath: source })

    const original = scene.fileManager.driver.deleteFile
    scene.fileManager.driver.deleteFile = async () => {
      throw new Error('磁盘只读')
    }
    try {
      await assert.rejects(
        () => removeCertificate(scene.repos, { certificateId: saved.certificate.id }),
        /证书文件删除失败/
      )
    } finally {
      scene.fileManager.driver.deleteFile = original
    }

    const block = await loadCertificateBlock(scene.repos, record.id)
    assert.equal(block.count, 1, '删除失败后证书记录必须写回')
    assert.equal(block.certificates[0].id, saved.certificate.id)

    // 恢复后可正常重试删除
    await removeCertificate(scene.repos, { certificateId: saved.certificate.id })
    assert.equal((await loadCertificateBlock(scene.repos, record.id)).count, 0)
  })

  test('重启后证书仍可查看', async () => {
    const { record } = await prepare()
    const source = putFile(scene, 'restart-cert.png')
    const saved = await uploadCertificate(scene.repos, { recordId: record.id, sourcePath: source })
    await scene.close()

    const db = await initDatabase({
      driver: scene.createDriver(),
      config: scene.config,
      logger: { info() {}, warn() {}, error() {} }
    })
    const repos = createRepositories({ db, fileManager: scene.fileManager })
    const block = await loadCertificateBlock(repos, record.id)
    assert.equal(block.count, 1)
    assert.equal(block.certificates[0].path, saved.certificate.file_path)
    assert.equal(fs.existsSync(saved.certificate.file_path), true)
    await db.close()
  })

  test('证书类型标签与规范化遵循选项表', () => {
    for (const option of CERTIFICATE_TYPE_OPTIONS) {
      assert.equal(describeCertificateType(option.value), option.label)
    }
    assert.equal(describeCertificateType('unknown'), '证书图片')
    assert.equal(normalizeCertificateType('unknown'), 'photo')
    assert.equal(normalizeCertificateType('official'), 'official')
  })
})
