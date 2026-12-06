/**
 * 数据库文件路径工具。
 *
 * 这一层只做纯字符串处理，不依赖任何平台 API（不使用 Node 的 path 模块，
 * 也不使用 plus.io），因此 Node 测试环境与 App 运行环境可以共用。
 *
 * 约定：
 * 1. 统一使用正斜杠 `/` 作为分隔符；Windows 反斜杠在规范化时被转换。
 * 2. 相对路径（如 `_doc/runtrace.db`）是 App 私有目录下的路径，
 *    Node 测试驱动会把它解析到当前工作目录，测试时应传入绝对路径。
 * 3. 只做字符串层面的规范化，不访问文件系统。
 */

import { DatabaseValidationError } from './errors.js'

/** Windows 盘符前缀，例如 `C:/` */
const WINDOWS_DRIVE_PATTERN = /^[A-Za-z]:\//

/**
 * 规范化路径：统一分隔符、折叠重复斜杠、移除 `.` 与 `..`。
 *
 * @param {string} value 原始路径
 * @returns {string} 规范化后的路径（不带结尾斜杠，根路径为 `/` 或 `C:/`）
 * @throws {DatabaseValidationError} 路径不是非空字符串
 */
export function normalizePath(value) {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new DatabaseValidationError('路径必须是非空字符串', { field: 'path' })
  }

  const raw = value.trim().replace(/\\/g, '/')
  const isAbsolute = raw.startsWith('/') || WINDOWS_DRIVE_PATTERN.test(raw)

  /** @type {string[]} */
  const segments = []
  for (const segment of raw.split('/')) {
    if (segment === '' || segment === '.') {
      continue
    }
    if (segment === '..') {
      if (segments.length > 0 && segments[segments.length - 1] !== '..') {
        segments.pop()
      } else if (!isAbsolute) {
        segments.push('..')
      }
      continue
    }
    segments.push(segment)
  }

  let normalized = segments.join('/')
  if (isAbsolute) {
    normalized = WINDOWS_DRIVE_PATTERN.test(raw) ? normalized : `/${normalized}`
    if (normalized === '/') {
      return '/'
    }
    return normalized
  }
  return normalized
}

/**
 * 拼接路径片段。
 *
 * @param {...string} parts 路径片段
 * @returns {string} 拼接并规范化后的路径
 */
export function joinPath(...parts) {
  const usable = parts.filter((part) => typeof part === 'string' && part.trim() !== '')
  if (usable.length === 0) {
    throw new DatabaseValidationError('至少需要一个非空路径片段', { field: 'path' })
  }
  return normalizePath(usable.join('/'))
}

/**
 * 取父目录；没有父目录时返回空字符串。
 *
 * @param {string} value 路径
 * @returns {string} 父目录路径
 */
export function parentDirectory(value) {
  const normalized = normalizePath(value)
  const index = normalized.lastIndexOf('/')
  if (index < 0) {
    return ''
  }
  if (index === 0) {
    return '/'
  }
  const parent = normalized.slice(0, index)
  return WINDOWS_DRIVE_PATTERN.test(normalized) && parent.length === 2 ? `${parent}/` : parent
}

/**
 * 取文件名（含扩展名）。
 *
 * @param {string} value 路径
 * @returns {string} 文件名
 */
export function baseName(value) {
  const normalized = normalizePath(value)
  const index = normalized.lastIndexOf('/')
  return index < 0 ? normalized : normalized.slice(index + 1)
}

/**
 * 判断是否为绝对路径（以 `/` 开头或带 Windows 盘符）。
 *
 * @param {string} value 路径
 * @returns {boolean} 是否绝对路径
 */
export function isAbsolutePath(value) {
  if (typeof value !== 'string' || value.trim() === '') {
    return false
  }
  const raw = value.trim().replace(/\\/g, '/')
  return raw.startsWith('/') || WINDOWS_DRIVE_PATTERN.test(raw)
}

/**
 * 判断路径是否位于指定目录下（含该目录本身）。
 *
 * @param {string} value 待检查路径
 * @param {string} directory 目录
 * @returns {boolean} 是否位于该目录下
 */
export function isInsideDirectory(value, directory) {
  const parent = normalizePath(directory)
  const target = normalizePath(value)
  return target === parent || target.startsWith(`${parent}/`)
}
