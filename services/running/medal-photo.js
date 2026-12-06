/**
 * 相册临时文件的暂存工具。
 *
 * uni.chooseImage 在 App 端返回的是系统临时文件路径（例如 `file:///storage/...`），
 * 它不在 App 私有目录内，FileManager 出于安全考虑会拒绝直接导入。
 * 这里先把用户刚选中的图片复制到私有目录的暂存子目录，再交给
 * `saveMedalPhoto()` 正式导入 `_doc/medals/`，从而保持「只操作私有目录」的边界。
 *
 * 注意：
 * - 只有 App 端（存在 plus.io）才能完成这一步；Node 测试环境里源文件本来就在私有目录内，
 *   会直接返回原路径（staged = false），不会走到 plus 分支；
 * - 这里不做任何图片压缩或格式转换，保证用户看到的照片与相册原图一致。
 */

import { DatabaseError, DatabaseValidationError, ERROR_CODES } from '../../db/utils/errors.js'
import { baseName, joinPath } from '../../db/utils/paths.js'
import { medalUploadDirectory } from './medal-service.js'

/** 暂存文件名的自增序号（同一毫秒内多次选择时避免重名） */
let stagingSequence = 0

/**
 * 判断源文件是否已经在 App 私有目录内。
 * @param {object} fileManager FileManager 实例
 * @param {string} path 文件路径
 * @returns {boolean} 是否可直接导入
 */
export function isPrivateSource(fileManager, path) {
  if (!fileManager || typeof fileManager.isPrivatePath !== 'function') {
    return false
  }
  try {
    return fileManager.isPrivatePath(path)
  } catch (error) {
    return false
  }
}

/**
 * 把相册选中的临时文件暂存到私有目录。
 *
 * @param {string} sourcePath 相册返回的临时路径
 * @param {object} options
 * @param {object} options.fileManager FileManager 实例（用于判定私有目录与生成目录名）
 * @param {string} [options.preferredName] 期望文件名
 * @returns {Promise<{path: string, staged: boolean, sourcePath: string}>} 暂存结果
 */
export async function stagePickedPhoto(
  sourcePath,
  { fileManager, preferredName, directory = '', message = '请选择一张照片' } = {}
) {
  if (!fileManager || typeof fileManager.isPrivatePath !== 'function') {
    throw new DatabaseValidationError('暂存照片需要 FileManager', { field: 'fileManager' })
  }
  if (typeof sourcePath !== 'string' || sourcePath.trim() === '') {
    throw new DatabaseValidationError(message, { field: 'sourcePath' })
  }

  if (isPrivateSource(fileManager, sourcePath)) {
    return { path: sourcePath, staged: false, sourcePath }
  }

  const plusApi = getPlus()
  if (!plusApi || !plusApi.io) {
    throw new DatabaseError('当前环境不支持从相册导入文件（仅 App 端可用）', {
      code: ERROR_CODES.FILE_OPERATION_FAILED,
      details: { sourcePath }
    })
  }

  const targetDirectory =
    typeof directory === 'string' && directory.trim() !== ''
      ? directory.trim()
      : medalUploadDirectory(fileManager)
  const directoryEntry = await ensurePlusDirectory(plusApi, targetDirectory)
  const name = buildStagingName(sourcePath, preferredName)
  const sourceEntry = await resolvePlusEntry(plusApi, sourcePath)

  await callPlus((success, fail) => sourceEntry.copyTo(directoryEntry, name, success, fail), {
    action: 'copyTo',
    sourcePath,
    name
  })

  return { path: joinPath(targetDirectory, name), staged: true, sourcePath }
}

/**
 * 生成暂存文件名：时间戳 + 序号 + 原扩展名。
 * @param {string} sourcePath 源路径
 * @param {string} [preferredName] 期望文件名
 * @returns {string} 文件名
 */
function buildStagingName(sourcePath, preferredName) {
  if (typeof preferredName === 'string' && preferredName.trim() !== '') {
    return preferredName.trim()
  }
  const original = baseName(String(sourcePath).replace(/\\/g, '/').split('?')[0])
  const dot = original.lastIndexOf('.')
  const extension = dot > 0 ? original.slice(dot).toLowerCase() : '.jpg'
  stagingSequence += 1
  return `medal-${Date.now()}-${stagingSequence}${extension}`
}

/**
 * 取全局 plus（Node 环境下不存在）。
 * @returns {object|null} plus
 */
function getPlus() {
  if (typeof globalThis === 'undefined') {
    return null
  }
  const candidate = globalThis.plus
  return candidate && candidate.io ? candidate : null
}

/**
 * 逐级解析（并按需创建）plus 私有目录。
 * @param {object} plusApi plus
 * @param {string} directory 目录路径
 * @returns {Promise<object>} DirectoryEntry
 */
async function ensurePlusDirectory(plusApi, directory) {
  const segments = String(directory)
    .replace(/\\/g, '/')
    .split('/')
    .filter((segment) => segment !== '')
  if (segments.length === 0) {
    throw new DatabaseValidationError('暂存目录不能为空', { field: 'directory' })
  }

  let entry = await resolvePlusEntry(plusApi, `${segments[0]}/`, { directory: true })
  for (const segment of segments.slice(1)) {
    entry = await callPlus(
      (success, fail) => entry.getDirectory(segment, { create: true, exclusive: false }, success, fail),
      { action: 'getDirectory', segment }
    )
  }
  return entry
}

/**
 * 解析 plus 文件系统条目。
 * @param {object} plusApi plus
 * @param {string} path 路径
 * @param {object} [options]
 * @param {boolean} [options.directory] 是否按目录解析
 * @returns {Promise<object>} Entry
 */
async function resolvePlusEntry(plusApi, path, { directory = false } = {}) {
  const localPath = typeof plusApi.io.convertLocalFileSystemURL === 'function'
    ? plusApi.io.convertLocalFileSystemURL(path)
    : path
  const url = directory && !String(localPath).endsWith('/') ? `${localPath}/` : localPath
  return callPlus((success, fail) => plusApi.io.resolveLocalFileSystemURL(url, success, fail), {
    action: 'resolveLocalFileSystemURL',
    path: url
  })
}

/**
 * 把 plus.io 的回调 API 包成 Promise，并把失败转成 DatabaseError。
 * @param {(success: Function, fail: Function) => void} executor 动作
 * @param {object} details 错误附加信息
 * @returns {Promise<*>} 结果
 */
function callPlus(executor, details) {
  return new Promise((resolve, reject) => {
    executor(
      (result) => resolve(result),
      (error) => {
        const message = error && error.message ? error.message : '相册文件导入失败'
        reject(
          new DatabaseError(message, {
            code: ERROR_CODES.FILE_OPERATION_FAILED,
            details,
            cause: error
          })
        )
      }
    )
  })
}

export default {
  isPrivateSource,
  stagePickedPhoto
}
