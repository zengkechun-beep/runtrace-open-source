/**
 * 基础数据校验工具。
 *
 * 规范：
 * 1. 错误信息必须指出具体字段。
 * 2. 非法输入直接抛错，绝不静默转换为默认值。
 * 3. 布尔值只接受 true/false；字符串 "false"、"0" 等必须由调用方显式转换。
 */

import { DatabaseValidationError } from './errors.js'
import { isUuid } from './uuid.js'
import { isDateOnly, isIsoDateTime } from './time.js'

function fail(message, field) {
  throw new DatabaseValidationError(message, { field })
}

/**
 * 断言是普通对象（非 null、非数组）。
 * @param {*} value
 * @param {string} field
 * @returns {object}
 */
export function assertPlainObject(value, field = 'input') {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    fail(`${field} 必须是普通对象`, field)
  }
  return value
}

/**
 * 必填字符串。
 * @param {*} value
 * @param {string} field
 * @param {object} [options]
 * @param {number} [options.minLength]
 * @param {number} [options.maxLength]
 * @param {boolean} [options.trim] 是否去除首尾空白（默认 true）
 * @returns {string}
 */
export function requireString(
  value,
  field,
  { minLength = 1, maxLength = Number.POSITIVE_INFINITY, trim = true } = {}
) {
  if (typeof value !== 'string') {
    fail(`${field} 必须是字符串`, field)
  }
  const result = trim ? value.trim() : value
  if (result.length < minLength) {
    fail(
      minLength <= 1 ? `${field} 不能为空` : `${field} 长度不能少于 ${minLength} 个字符`,
      field
    )
  }
  if (result.length > maxLength) {
    fail(`${field} 长度不能超过 ${maxLength} 个字符`, field)
  }
  return result
}

/**
 * 可选字符串：null/undefined → null，其余按必填规则校验（空串会报错）。
 * @param {*} value
 * @param {string} field
 * @param {object} [options]
 * @returns {string|null}
 */
export function optionalString(value, field, options = {}) {
  if (value === null || value === undefined) return null
  return requireString(value, field, options)
}

/**
 * 数字校验。
 * @param {*} value
 * @param {string} field
 * @param {object} [options]
 * @param {number} [options.min]
 * @param {number} [options.max]
 * @param {boolean} [options.integer]
 * @returns {number}
 */
export function requireNumber(
  value,
  field,
  { min = Number.NEGATIVE_INFINITY, max = Number.POSITIVE_INFINITY, integer = false } = {}
) {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    fail(`${field} 必须是有限数字`, field)
  }
  if (integer && !Number.isInteger(value)) {
    fail(`${field} 必须是整数`, field)
  }
  if (value < min) {
    fail(`${field} 不能小于 ${min}`, field)
  }
  if (value > max) {
    fail(`${field} 不能大于 ${max}`, field)
  }
  return value
}

/**
 * 可选数字：null/undefined → null。
 */
export function optionalNumber(value, field, options = {}) {
  if (value === null || value === undefined) return null
  return requireNumber(value, field, options)
}

/**
 * 非负数字（>= 0）。
 */
export function requireNonNegativeNumber(value, field) {
  return requireNumber(value, field, { min: 0 })
}

/**
 * 正整数（>= 1 且为整数）。
 */
export function requirePositiveInteger(value, field, { max = Number.MAX_SAFE_INTEGER } = {}) {
  return requireNumber(value, field, { min: 1, max, integer: true })
}

/**
 * 可选正整数。
 */
export function optionalPositiveInteger(value, field, options = {}) {
  if (value === null || value === undefined) return null
  return requirePositiveInteger(value, field, options)
}

/**
 * 布尔值：只接受 true / false。
 * @param {*} value
 * @param {string} field
 * @returns {boolean}
 */
export function requireBoolean(value, field) {
  if (typeof value !== 'boolean') {
    fail(`${field} 必须是布尔值 true 或 false（不允许使用字符串或数字代替）`, field)
  }
  return value
}

/**
 * 可选布尔值：null/undefined → null。
 */
export function optionalBoolean(value, field) {
  if (value === null || value === undefined) return null
  return requireBoolean(value, field)
}

/**
 * 把布尔值转换为 SQLite 的 INTEGER 0/1。
 * 只接受 boolean 或 0/1 数字，字符串一律拒绝。
 * @param {*} value
 * @param {string} field
 * @returns {0|1}
 */
export function toBooleanInteger(value, field) {
  if (typeof value === 'boolean') return value ? 1 : 0
  if (value === 0 || value === 1) return value
  fail(`${field} 只能是布尔值或 0/1 数字（当前：${String(value)}）`, field)
}

/**
 * UUID 校验。
 */
export function requireUuid(value, field = 'id') {
  if (!isUuid(value)) {
    fail(`${field} 必须是合法的 UUID v4 字符串`, field)
  }
  return value
}

/**
 * 可选 UUID：null/undefined → null。
 */
export function optionalUuid(value, field = 'id') {
  if (value === null || value === undefined) return null
  return requireUuid(value, field)
}

/**
 * 日期校验（YYYY-MM-DD，且日期真实存在）。
 */
export function requireDateOnly(value, field = 'date') {
  if (!isDateOnly(value)) {
    fail(`${field} 必须是合法日期，格式 YYYY-MM-DD`, field)
  }
  return value
}

/**
 * 可选日期：null/undefined → null。
 */
export function optionalDateOnly(value, field = 'date') {
  if (value === null || value === undefined) return null
  return requireDateOnly(value, field)
}

/**
 * ISO 8601 UTC 时间校验。
 */
export function requireIsoDateTime(value, field = 'time') {
  if (!isIsoDateTime(value)) {
    fail(`${field} 必须是合法的 ISO 8601 UTC 时间（以 Z 结尾）`, field)
  }
  return value
}

/**
 * 可选 ISO 时间：null/undefined → null。
 */
export function optionalIsoDateTime(value, field = 'time') {
  if (value === null || value === undefined) return null
  return requireIsoDateTime(value, field)
}

/**
 * 枚举校验。
 * @param {*} value
 * @param {string} field
 * @param {readonly string[]} allowed
 * @returns {string}
 */
export function requireEnum(value, field, allowed) {
  if (!Array.isArray(allowed) || allowed.length === 0) {
    fail(`字段 ${field} 的枚举定义不能为空`, field)
  }
  if (typeof value !== 'string' || !allowed.includes(value)) {
    fail(`${field} 必须是以下值之一：${allowed.join('、')}（当前：${String(value)}）`, field)
  }
  return value
}

/**
 * 可选枚举：null/undefined → null。
 */
export function optionalEnum(value, field, allowed) {
  if (value === null || value === undefined) return null
  return requireEnum(value, field, allowed)
}

/**
 * 数组校验。
 */
export function requireArray(value, field, { minLength = 0 } = {}) {
  if (!Array.isArray(value)) {
    fail(`${field} 必须是数组`, field)
  }
  if (value.length < minLength) {
    fail(`${field} 至少包含 ${minLength} 个元素`, field)
  }
  return value
}

/**
 * 从对象中挑出允许写入的字段。
 * 出现未知字段会直接报错，避免拼写错误被静默忽略。
 *
 * @param {object} input 调用方传入的数据
 * @param {readonly string[]} allowed 允许的字段名
 * @param {object} [options]
 * @param {string} [options.label] 错误信息中的对象名
 * @returns {object} 仅包含已提供且值不为 undefined 的字段
 */
export function pickFields(input, allowed, { label = '字段' } = {}) {
  assertPlainObject(input, 'input')
  const allowedSet = new Set(allowed)
  const picked = {}

  Object.keys(input).forEach((key) => {
    if (!allowedSet.has(key)) {
      fail(`不支持的${label}：${key}`, key)
    }
    if (input[key] !== undefined) {
      picked[key] = input[key]
    }
  })

  return picked
}
