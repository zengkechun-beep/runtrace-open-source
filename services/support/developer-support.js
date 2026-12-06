export const SUPPORT_QR_PATH = '/static/support/wechat-pay.jpg'
export const REPOSITORY_URL = 'https://github.com/zengkechun-beep/runtrace-open-source'

/** Resolve the bundled image before saving; never download a replacement payment code. */
export async function saveSupportQr(ui = globalThis.uni) {
  if (!ui?.getImageInfo || !ui?.saveImageToPhotosAlbum) {
    throw new Error('当前环境不支持保存，请点击收款码查看原图')
  }
  const image = await new Promise((resolve, reject) => {
    ui.getImageInfo({ src: SUPPORT_QR_PATH, success: resolve, fail: reject })
  })
  if (!image?.path) throw new Error('收款码读取失败，请重试')
  await new Promise((resolve, reject) => {
    ui.saveImageToPhotosAlbum({ filePath: image.path, success: resolve, fail: reject })
  })
}
