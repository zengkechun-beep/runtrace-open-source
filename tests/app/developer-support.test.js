import assert from 'node:assert/strict'
import { test } from 'node:test'
import { saveSupportQr, SUPPORT_QR_PATH } from '../../services/support/developer-support.js'

test('保存使用打包原图解析出的本地路径，不下载替代二维码', async () => {
  const calls = []
  await saveSupportQr({
    getImageInfo(options) {
      calls.push(options.src)
      options.success({ path: '/local/qr.jpg' })
    },
    saveImageToPhotosAlbum(options) {
      calls.push(options.filePath)
      options.success({})
    }
  })
  assert.deepEqual(calls, [SUPPORT_QR_PATH, '/local/qr.jpg'])
})

test('图片读取失败或路径缺失时不会保存，也不会假报成功', async () => {
  for (const read of [options => options.fail(new Error('read failed')), options => options.success({})]) {
    await assert.rejects(saveSupportQr({
      getImageInfo: read,
      saveImageToPhotosAlbum() { assert.fail('没有图片不得写入相册') }
    }))
  }
})

test('相册拒绝时向页面传递失败，不尝试绕过权限', async () => {
  const denied = { errMsg: 'saveImageToPhotosAlbum:fail auth deny' }
  await assert.rejects(saveSupportQr({
    getImageInfo: options => options.success({ path: '/local/qr.jpg' }),
    saveImageToPhotosAlbum: options => options.fail(denied)
  }), error => error === denied)
})

test('不支持相册的环境给出可操作的失败信息', async () => {
  await assert.rejects(saveSupportQr({}), /点击收款码查看原图/)
})
