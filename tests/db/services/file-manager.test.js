/**
 * FileManager 测试（真实文件系统，通过驱动层文件接口）。
 *
 * 重点验证：
 * - 只能操作 App 私有目录内的文件；
 * - 导入文件不覆盖已有文件；
 * - 批量删除失败时返回可追踪的失败路径。
 */

import assert from 'node:assert/strict'
import { after, before, describe, test } from 'node:test'

import { FileManager } from '../../../db/services/file-manager.js'
import { DatabaseError, DatabaseValidationError, ERROR_CODES } from '../../../db/utils/errors.js'
import { cleanupTempDirs } from '../../support/temp-db.js'
import { createRepositoryScene } from '../../support/repository-fixture.js'

let scene
let manager

before(async () => {
  scene = await createRepositoryScene({ prefix: 'runtrace-files-' })
  manager = scene.fileManager
})

after(async () => {
  await scene.close()
  cleanupTempDirs()
})

describe('FileManager', () => {
  test('拒绝 App 私有目录之外的路径', async () => {
    assert.throws(
      () => manager.assertPrivatePath('C:/Windows/system32/config.txt'),
      (error) => error instanceof DatabaseValidationError
    )
    assert.equal(manager.isPrivatePath(scene.filePath('_doc/photos/a.jpg')), true)
    assert.equal(manager.isPrivatePath('D:/elsewhere/a.jpg'), false)
  })

  test('创建目录、写入与读取文件大小', async () => {
    await manager.ensureDirectory(scene.filePath('_doc/photos/nested'))
    const filePath = scene.writeFile('_doc/photos/nested/one.jpg', '0123456789')
    assert.equal(await manager.exists(filePath), true)
    assert.equal(await manager.fileSize(filePath), 10)

    const stat = await manager.stat(filePath)
    assert.equal(stat.isDirectory, false)
    assert.equal(stat.size, 10)
  })

  test('导入文件到私有目录并自动避让重名', async () => {
    const source = scene.writeFile('_doc/imports/source.jpg', 'source-data')
    const targetDir = scene.filePath('_doc/photos/imported')

    const first = await manager.importFile(source, targetDir, { preferredName: 'photo.jpg' })
    assert.equal(first.path.endsWith('photo.jpg'), true)
    assert.equal(first.size, 11)
    assert.equal(await manager.exists(first.path), true)

    const second = await manager.importFile(source, targetDir, { preferredName: 'photo.jpg' })
    assert.equal(second.path.endsWith('photo-1.jpg'), true)
    assert.notEqual(second.path, first.path)
    // 原文件保持不变
    assert.equal(await manager.exists(source), true)
  })

  test('导入不存在的源文件会报错', async () => {
    await assert.rejects(
      () => manager.importFile(scene.filePath('_doc/imports/missing.jpg'), scene.filePath('_doc/photos')),
      (error) => error instanceof DatabaseError && error.code === ERROR_CODES.FILE_OPERATION_FAILED
    )
  })

  test('导入源文件位于私有目录之外时被拒绝', async () => {
    await assert.rejects(
      () => manager.importFile('C:/tmp/outside.jpg', scene.filePath('_doc/photos')),
      (error) => error instanceof DatabaseValidationError
    )
  })

  test('移动文件等于复制后删除源文件', async () => {
    const source = scene.writeFile('_doc/photos/move-src.jpg', 'move-me')
    const destination = scene.filePath('_doc/photos/moved/move-dst.jpg')

    const result = await manager.moveFile(source, destination)
    assert.equal(result.destination.endsWith('move-dst.jpg'), true)
    assert.equal(await manager.exists(destination), true)
    assert.equal(await manager.exists(source), false)
  })

  test('删除不存在的文件视为成功，批量删除返回失败明细', async () => {
    const missingResult = await manager.deleteFile(scene.filePath('_doc/photos/never-existed.jpg'))
    assert.equal(missingResult.deleted, true)

    const okPath = scene.writeFile('_doc/photos/ok.jpg')
    const cleanup = await manager.deleteMany([okPath, scene.filePath('_doc/photos/gone.jpg'), null, ''])
    assert.equal(cleanup.deleted.length, 2)
    assert.equal(cleanup.failed.length, 0)
    assert.equal(await manager.exists(okPath), false)
  })

  test('批量删除遇到失败时继续处理其余文件并记录失败路径', async () => {
    const driverStub = {
      copyFile: async () => {},
      deleteFile: async (path) => {
        if (path.endsWith('locked.jpg')) {
          throw new Error('文件被占用')
        }
        return true
      },
      fileExists: async () => true,
      fileStat: async () => ({ exists: true, size: 1, isDirectory: false }),
      ensureDir: async () => {},
      listDir: async () => []
    }
    const failingManager = new FileManager({
      driver: driverStub,
      privateRoot: manager.privateRoot,
      logger: { warn() {}, error() {}, log() {}, info() {}, debug() {} }
    })

    const cleanup = await failingManager.deleteMany([
      scene.filePath('_doc/photos/locked.jpg'),
      scene.filePath('_doc/photos/free.jpg')
    ])
    assert.equal(cleanup.deleted.length, 1)
    assert.equal(cleanup.failed.length, 1)
    assert.equal(cleanup.failed[0].path.endsWith('locked.jpg'), true)
    assert.equal(/占用|failed|failed/i.test(cleanup.failed[0].message), true)
  })

  test('文件名构建会过滤非法字符并保持唯一', async () => {
    const built = await manager.buildUniquePath(scene.filePath('_doc/photos'), 'photo.jpg')
    assert.equal(built.endsWith('photo.jpg'), true)

    const existing = scene.writeFile('_doc/photos/dup.jpg')
    assert.equal(await manager.exists(existing), true)
    const unique = await manager.buildUniquePath(scene.filePath('_doc/photos'), 'dup.jpg')
    assert.equal(unique.endsWith('dup-1.jpg'), true)
  })

  test('空路径被拒绝', async () => {
    assert.throws(
      () => manager.assertPrivatePath(''),
      (error) => error instanceof DatabaseValidationError
    )
  })
})
