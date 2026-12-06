/**
 * 完赛证书服务：上传、查看、删除本机证书图片。
 *
 * 规则（与任务书一致）：
 * - 证书属于用户自己保存的图片，不代表平台核验了成绩或证书真实性；
 * - 一条完赛记录可以有多份证书（数据库没有唯一约束，本层也不额外限制）；
 * - 文件只保存在 App 私有目录，数据库只存路径与元数据；
 * - 上传 = 复制文件 → 写数据库 → 清理暂存；写库失败时删除已复制文件，避免孤儿文件；
 * - 删除 = 先提交数据库、再删文件；删文件失败时把证书行写回并报错，保证可重试。
 */

import { DatabaseError, DatabaseValidationError, ERROR_CODES } from '../../db/utils/errors.js'
import { baseName, joinPath } from '../../db/utils/paths.js'
import { nowIso } from '../../db/utils/time.js'

/** 证书文件正式目录名 */
export const CERTIFICATE_DIR_NAME = 'certificates'

/** 证书选图的暂存目录名 */
export const CERTIFICATE_UPLOAD_DIR_NAME = 'certificate-upload'

/** 证书类型选项（仅用于展示归类，不做内容校验） */
export const CERTIFICATE_TYPE_OPTIONS = [
  { value: 'official', label: '官方证书' },
  { value: 'digital', label: '电子证书' },
  { value: 'photo', label: '证书照片' },
  { value: 'other', label: '其他' }
]

const IMAGE_EXTENSIONS = ['.png', '.jpg', '.jpeg', '.webp', '.heic']

/**
 * 证书目录。
 * @param {object} fileManager FileManager 实例
 * @returns {string} 目录路径
 */
export function certificateDirectory(fileManager) {
  const root = fileManager && fileManager.privateRoot ? fileManager.privateRoot : '_doc'
  return joinPath(root, CERTIFICATE_DIR_NAME)
}

/**
 * 证书暂存目录。
 * @param {object} fileManager FileManager 实例
 * @returns {string} 目录路径
 */
export function certificateUploadDirectory(fileManager) {
  const root = fileManager && fileManager.privateRoot ? fileManager.privateRoot : '_doc'
  return joinPath(root, CERTIFICATE_UPLOAD_DIR_NAME)
}

/**
 * 读取某条成绩的证书区块。
 * @param {object} repositories Repository 集合
 * @param {string} recordId 成绩 ID
 * @returns {Promise<{certificates: Array<object>, count: number, hasCertificates: boolean}>} 证书区块
 */
export async function loadCertificateBlock(repositories, recordId) {
  assertRepositories(repositories)
  if (typeof recordId !== 'string' || recordId.trim() === '') {
    throw new DatabaseValidationError('缺少成绩 ID', { field: 'recordId' })
  }
  const rows = await repositories.certificates.findByRecord(recordId)
  const certificates = rows.map((row) => toCertificateView(row))
  return {
    certificates,
    count: certificates.length,
    hasCertificates: certificates.length > 0
  }
}

/**
 * 上传一份证书。
 *
 * @param {object} repositories Repository 集合
 * @param {object} options
 * @param {string} options.recordId 成绩 ID
 * @param {string} options.sourcePath 私有目录内的源文件路径
 * @param {string} [options.certificateType] 证书类型
 * @param {string} [options.preferredName] 期望文件名
 * @param {boolean} [options.deleteSource] 成功后是否删除暂存源文件
 * @returns {Promise<{certificate: object, view: object, block: object, cleanup: object}>} 上传结果
 */
export async function uploadCertificate(
  repositories,
  { recordId, sourcePath, certificateType = 'photo', preferredName, deleteSource = false } = {}
) {
  assertRepositories(repositories)
  const fileManager = requireFileManager(repositories, '保存证书')
  if (typeof sourcePath !== 'string' || sourcePath.trim() === '') {
    throw new DatabaseValidationError('请选择一张证书图片', { field: 'sourcePath' })
  }

  const record = await repositories.raceRecords.requireRecord(recordId)
  const fileName = buildCertificateName(record, sourcePath, preferredName)
  const imported = await fileManager.importFile(sourcePath, certificateDirectory(fileManager), {
    preferredName: fileName
  })

  let certificate
  try {
    certificate = await repositories.certificates.addCertificate({
      record_id: record.id,
      file_path: imported.path,
      file_name: baseName(imported.path),
      file_size: imported.size,
      mime_type: guessMimeType(imported.path),
      certificate_type: normalizeCertificateType(certificateType)
    })
  } catch (error) {
    await fileManager.deleteMany([imported.path])
    throw error
  }

  let cleanup = { deleted: [], failed: [] }
  if (deleteSource) {
    cleanup = await fileManager.deleteMany([sourcePath])
  }

  return {
    certificate,
    view: toCertificateView(certificate),
    block: await loadCertificateBlock(repositories, record.id),
    cleanup
  }
}

/**
 * 删除一份证书。
 *
 * 文件删除失败时把证书行写回并抛错，用户可重试；成绩记录不受影响。
 *
 * @param {object} repositories Repository 集合
 * @param {object} options
 * @param {string} options.certificateId 证书 ID
 * @returns {Promise<{certificate: object, cleanup: object, block: object}>} 删除结果
 */
export async function removeCertificate(repositories, { certificateId } = {}) {
  assertRepositories(repositories)
  if (typeof certificateId !== 'string' || certificateId.trim() === '') {
    throw new DatabaseValidationError('缺少证书 ID', { field: 'certificateId' })
  }

  const result = await repositories.certificates.deleteCertificate(certificateId)
  const failed = result.cleanup && Array.isArray(result.cleanup.failed) ? result.cleanup.failed : []

  if (failed.length > 0) {
    await restoreCertificateRow(repositories, result.certificate)
    throw new DatabaseError(
      `证书文件删除失败：${failed[0].message || '未知错误'}，可稍后重试`,
      {
        code: ERROR_CODES.FILE_OPERATION_FAILED,
        details: { certificateId, failed }
      }
    )
  }

  return {
    certificate: result.certificate,
    cleanup: result.cleanup,
    block: await loadCertificateBlock(repositories, result.certificate.record_id)
  }
}

/**
 * 证书行转页面视图。
 * @param {object} row 证书行
 * @returns {object} 视图
 */
export function toCertificateView(row) {
  return {
    id: row.id,
    recordId: row.record_id,
    path: row.file_path,
    fileName: row.file_name || baseName(row.file_path || ''),
    sizeText: formatFileSize(row.file_size),
    typeLabel: describeCertificateType(row.certificate_type),
    createdText: String(row.created_at || '').replace('T', ' ').replace('Z', '')
  }
}

/**
 * 证书类型的中文标签。
 * @param {string} type 类型值
 * @returns {string} 标签
 */
export function describeCertificateType(type) {
  const found = CERTIFICATE_TYPE_OPTIONS.find((item) => item.value === type)
  return found ? found.label : '证书图片'
}

/**
 * 规范化证书类型。
 * @param {string} type 类型值
 * @returns {string} 合法类型
 */
export function normalizeCertificateType(type) {
  const found = CERTIFICATE_TYPE_OPTIONS.find((item) => item.value === type)
  return found ? found.value : 'photo'
}

/**
 * 文件大小展示。
 * @param {number} size 字节数
 * @returns {string} 展示文本
 */
export function formatFileSize(size) {
  const value = Number(size)
  if (!Number.isFinite(value) || value <= 0) {
    return ''
  }
  if (value < 1024) {
    return `${Math.round(value)} B`
  }
  if (value < 1024 * 1024) {
    return `${(value / 1024).toFixed(0)} KB`
  }
  return `${(value / 1024 / 1024).toFixed(1)} MB`
}

/**
 * 把证书行写回（文件删除失败后的恢复动作）。
 * @param {object} repositories Repository 集合
 * @param {object} certificate 原证书行
 * @returns {Promise<void>} 完成
 */
async function restoreCertificateRow(repositories, certificate) {
  await repositories.certificates.reinstate(certificate)
}

/**
 * 生成证书文件名。
 * @param {object} record 成绩
 * @param {string} sourcePath 源路径
 * @param {string} [preferredName] 期望文件名
 * @returns {string} 文件名
 */
function buildCertificateName(record, sourcePath, preferredName) {
  if (typeof preferredName === 'string' && preferredName.trim() !== '') {
    return preferredName.trim()
  }
  const stamp = nowIso().replace(/[^0-9]/g, '').slice(0, 14)
  const extension = pickImageExtension(sourcePath)
  const prefix = String(record.event_name || 'certificate')
    .replace(/[\\/:*?"<>|\s]/g, '')
    .slice(0, 12)
  return `${prefix}-cert-${stamp}${extension}`
}

/**
 * 取图片扩展名。
 * @param {string} path 文件路径
 * @returns {string} 扩展名
 */
function pickImageExtension(path) {
  const name = String(path).replace(/\\/g, '/').split('?')[0]
  const dot = name.lastIndexOf('.')
  if (dot <= 0) {
    return '.jpg'
  }
  const extension = name.slice(dot).toLowerCase()
  return IMAGE_EXTENSIONS.indexOf(extension) >= 0 ? extension : '.jpg'
}

/**
 * 猜测 MIME 类型（只用于展示）。
 * @param {string} path 文件路径
 * @returns {string} MIME
 */
function guessMimeType(path) {
  const extension = pickImageExtension(path)
  if (extension === '.png') {
    return 'image/png'
  }
  if (extension === '.webp') {
    return 'image/webp'
  }
  if (extension === '.heic') {
    return 'image/heic'
  }
  return 'image/jpeg'
}

/**
 * 校验 Repository 集合。
 * @param {object} repositories Repository 集合
 * @returns {void}
 */
function assertRepositories(repositories) {
  if (!repositories || !repositories.certificates) {
    throw new DatabaseValidationError('证书服务需要 repositories（certificates）', {
      field: 'repositories'
    })
  }
}

/**
 * 取 FileManager。
 * @param {object} repositories Repository 集合
 * @param {string} action 操作名
 * @returns {object} FileManager
 */
function requireFileManager(repositories, action) {
  const fileManager = repositories.certificates ? repositories.certificates.fileManager : null
  if (!fileManager) {
    throw new DatabaseValidationError(`当前环境不支持本地文件操作，无法${action}`, {
      field: 'fileManager'
    })
  }
  return fileManager
}
