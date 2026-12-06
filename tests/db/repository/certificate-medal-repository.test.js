/**
 * CertificateRepository / MedalRepository 测试（真实 SQLite 文件 + 真实文件操作）。
 */

import assert from 'node:assert/strict'
import { after, before, describe, test } from 'node:test'

import { DatabaseError, DatabaseValidationError, ERROR_CODES } from '../../../db/utils/errors.js'
import { cleanupTempDirs } from '../../support/temp-db.js'
import { createRepositoryScene, seedRecord } from '../../support/repository-fixture.js'

let scene
let repos

before(async () => {
  scene = await createRepositoryScene({ prefix: 'runtrace-certs-' })
  repos = scene.repos
})

after(async () => {
  await scene.close()
  cleanupTempDirs()
})

describe('CertificateRepository', () => {
  test('一条成绩可以关联多个证书', async () => {
    const record = await seedRecord(repos, { event_name: '证书赛事' })
    const first = await repos.certificates.addCertificate({
      record_id: record.id,
      file_path: scene.filePath('_doc/certificates/first.pdf'),
      file_name: 'first.pdf',
      file_size: 2048,
      mime_type: 'application/pdf',
      certificate_type: 'electronic'
    })
    const second = await repos.certificates.addCertificate({
      record_id: record.id,
      file_path: scene.filePath('_doc/certificates/second.jpg'),
      file_name: 'second.jpg',
      file_size: 1024,
      mime_type: 'image/jpeg',
      certificate_type: 'photo'
    })

    const list = await repos.certificates.findByRecord(record.id)
    assert.equal(list.length, 2)
    assert.equal(list[0].id, first.id)
    assert.equal(list[1].id, second.id)
    assert.equal(await repos.certificates.countByRecord(record.id), 2)
  })

  test('查询证书文件路径并校验文件是否存在', async () => {
    const record = await seedRecord(repos, { event_name: '证书文件赛事' })
    const realPath = scene.writeFile('_doc/certificates/exists.pdf', 'pdf-content')
    const certificate = await repos.certificates.addCertificate({
      record_id: record.id,
      file_path: realPath,
      file_name: 'exists.pdf',
      file_size: 11,
      mime_type: 'application/pdf',
      certificate_type: 'electronic'
    })

    assert.equal(await repos.certificates.getFilePath(certificate.id), realPath)

    const exists = await repos.certificates.checkFile(certificate.id)
    assert.equal(exists.exists, true)
    assert.equal(exists.size > 0, true)

    const missingRecord = await seedRecord(repos, { event_name: '证书缺失赛事' })
    const missing = await repos.certificates.addCertificate({
      record_id: missingRecord.id,
      file_path: scene.filePath('_doc/certificates/missing.pdf'),
      file_name: 'missing.pdf',
      certificate_type: 'electronic'
    })
    const missingCheck = await repos.certificates.checkFile(missing.id)
    assert.equal(missingCheck.exists, false)
  })

  test('删除证书时同时删除数据库记录与物理文件', async () => {
    const record = await seedRecord(repos, { event_name: '删除证书赛事' })
    const filePath = scene.writeFile('_doc/certificates/delete-me.pdf')
    const certificate = await repos.certificates.addCertificate({
      record_id: record.id,
      file_path: filePath,
      file_name: 'delete-me.pdf',
      certificate_type: 'electronic'
    })

    const result = await repos.certificates.deleteCertificate(certificate.id)
    assert.equal(result.certificate.id, certificate.id)
    assert.equal(result.cleanup.failed.length, 0)
    assert.equal(await repos.certificates.findById(certificate.id), null)
    assert.equal(await scene.fileManager.exists(filePath), false)
  })

  test('证书必须关联已存在的完赛记录，file_path 必填', async () => {
    await assert.rejects(
      () =>
        repos.certificates.addCertificate({
          record_id: '01920000-0000-4000-8000-0000000000dd',
          file_path: scene.filePath('_doc/certificates/ghost.pdf'),
          file_name: 'ghost.pdf',
          certificate_type: 'electronic'
        }),
      (error) => error instanceof DatabaseError && error.code === ERROR_CODES.FOREIGN_KEY_CONSTRAINT
    )

    const record = await seedRecord(repos, { event_name: '证书校验赛事' })
    await assert.rejects(
      () =>
        repos.certificates.addCertificate({
          record_id: record.id,
          file_name: 'no-path.pdf',
          certificate_type: 'electronic'
        }),
      (error) => error instanceof DatabaseValidationError
    )
  })
})

describe('MedalRepository', () => {
  test('创建电子奖牌并查询，默认字段正确', async () => {
    const record = await seedRecord(repos, { event_name: '奖牌赛事' })
    const medal = await repos.medals.createMedal({
      record_id: record.id,
      medal_name: '完赛奖牌',
      design_template: 'classic',
      design_version: 1,
      medal_image_path: scene.filePath('_doc/medals/classic.png'),
      generated_at: '2026-10-19T02:00:00.000Z'
    })
    assert.equal(medal.record_id, record.id)
    assert.equal(medal.design_version, 1)

    const found = await repos.medals.findByRecord(record.id)
    assert.equal(found.id, medal.id)
    assert.equal(found.medal_name, '完赛奖牌')
  })

  test('同一条成绩只能有一枚电子奖牌', async () => {
    const record = await seedRecord(repos, { event_name: '奖牌唯一赛事' })
    await repos.medals.createMedal({
      record_id: record.id,
      medal_name: '完赛奖牌',
      design_template: 'classic',
      design_version: 1
    })

    await assert.rejects(
      () =>
        repos.medals.createMedal({
          record_id: record.id,
          medal_name: '第二枚奖牌',
          design_template: 'modern',
          design_version: 2
        }),
      (error) => error instanceof DatabaseError && error.code === ERROR_CODES.UNIQUE_CONSTRAINT
    )
  })

  test('更新奖牌名称、模板与图片路径（设计升级不丢记录）', async () => {
    const record = await seedRecord(repos, { event_name: '奖牌更新赛事' })
    const medal = await repos.medals.createMedal({
      record_id: record.id,
      medal_name: '完赛奖牌',
      design_template: 'classic',
      design_version: 1
    })

    const updated = await repos.medals.updateMedal(medal.id, {
      medal_name: '2026 北马奖牌',
      design_template: 'gold-2026',
      design_version: 2,
      medal_image_path: scene.filePath('_doc/medals/gold-2026.png')
    })
    assert.equal(updated.id, medal.id)
    assert.equal(updated.design_version, 2)
    assert.equal(updated.medal_name, '2026 北马奖牌')

    const byRecord = await repos.medals.updateByRecord(record.id, { design_version: 3 })
    assert.equal(byRecord.design_version, 3)

    await assert.rejects(
      () => repos.medals.updateByRecord('01920000-0000-4000-8000-0000000000ee', { design_version: 1 }),
      (error) => error instanceof DatabaseError && error.code === ERROR_CODES.NOT_FOUND
    )
  })

  test('删除奖牌时清理图片与真实奖牌照片文件', async () => {
    const record = await seedRecord(repos, { event_name: '奖牌删除赛事' })
    const imagePath = scene.writeFile('_doc/medals/delete-me.png')
    const photoPath = scene.writeFile('_doc/medals/real-delete-me.jpg')
    const medal = await repos.medals.createMedal({
      record_id: record.id,
      medal_name: '待删除奖牌',
      design_template: 'classic',
      design_version: 1,
      medal_image_path: imagePath,
      real_medal_photo_path: photoPath
    })

    const result = await repos.medals.deleteMedal(medal.id)
    assert.equal(result.medal.id, medal.id)
    assert.equal(result.cleanup.failed.length, 0)
    assert.equal(await repos.medals.findById(medal.id), null)
    assert.equal(await scene.fileManager.exists(imagePath), false)
    assert.equal(await scene.fileManager.exists(photoPath), false)
  })

  test('奖牌列表按生成时间倒序，design_version 必须为正', async () => {
    const older = await seedRecord(repos, { event_name: '奖牌列表 1' })
    const newer = await seedRecord(repos, { event_name: '奖牌列表 2' })
    await repos.medals.createMedal({
      record_id: older.id,
      medal_name: '旧奖牌',
      design_template: 'classic',
      design_version: 1,
      generated_at: '2025-01-01T00:00:00.000Z'
    })
    await repos.medals.createMedal({
      record_id: newer.id,
      medal_name: '新奖牌',
      design_template: 'classic',
      design_version: 1,
      generated_at: '2026-01-01T00:00:00.000Z'
    })

    const list = await repos.medals.listMedals({ limit: 10 })
    const names = list.map((row) => row.medal_name)
    assert.equal(names.includes('新奖牌'), true)
    assert.equal(names.includes('旧奖牌'), true)
    assert.equal(names.indexOf('新奖牌') < names.indexOf('旧奖牌'), true)

    const record = await seedRecord(repos, { event_name: '奖牌校验赛事' })
    await assert.rejects(
      () =>
        repos.medals.createMedal({
          record_id: record.id,
          medal_name: '非法奖牌',
          design_template: 'classic',
          design_version: 0
        }),
      (error) => error instanceof DatabaseError
    )
  })
})
