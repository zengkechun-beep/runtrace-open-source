/**
 * JSON 工具。
 *
 * 规范：
 * 1. 解析失败必须抛出明确错误，绝不静默返回空对象。
 * 2. 序列化失败（undefined、函数、Symbol、BigInt、循环引用）必须抛出明确错误。
 * 3. null 是合法 JSON 值，`stringifyJson(null)` 返回 `"null"`，`parseJson("null")` 返回 null。
 */

import { DatabaseValidationError } from './errors.js'

/**
 * 安全序列化。
 *
 * @param {*} value 待序列化的值
 * @param {object} [options]
 * @param {number} [options.space] 缩进空格数（调试用，入库建议 0）
 * @param {string} [options.field] 出错时的字段名
 * @returns {string} JSON 文本
 * @throws {DatabaseValidationError} 无法安全序列化
 */
export function stringifyJson(value, { space = 0, field = 'value' } = {}) {
  if (value === undefined) {
    throw new DatabaseValidationError(`${field} 不能是 undefined（空值请显式使用 null）`, {
      field
    })
  }

  let text
  try {
    text = JSON.stringify(
      value,
      function replacer(key, current) {
        if (typeof current === 'bigint') {
          throw new DatabaseValidationError(
            `${field} 包含 BigInt（键：${key}），无法序列化为 JSON`,
            { field }
          )
        }
        if (typeof current === 'function' || typeof current === 'symbol') {
          throw new DatabaseValidationError(
            `${field} 包含不可序列化的 ${typeof current}（键：${key}）`,
            { field }
          )
        }
        if (current === undefined) {
          throw new DatabaseValidationError(
            `${field} 包含 undefined 属性（键：${key}），请显式使用 null`,
            { field }
          )
        }
        return current
      },
      space > 0 ? space : undefined
    )
  } catch (error) {
    if (error instanceof DatabaseValidationError) throw error
    const message = error && error.message ? error.message : String(error)
    throw new DatabaseValidationError(`${field} 无法序列化为 JSON：${message}`, {
      field,
      cause: error
    })
  }

  if (typeof text !== 'string') {
    throw new DatabaseValidationError(`${field} 无法序列化为 JSON`, { field })
  }
  return text
}

/**
 * 安全解析。
 *
 * @param {string} text JSON 文本
 * @param {object} [options]
 * @param {string} [options.field] 出错时的字段名
 * @returns {*} 解析结果（可能是 null）
 * @throws {DatabaseValidationError} 文本非法或不是字符串
 */
export function parseJson(text, { field = 'JSON' } = {}) {
  if (typeof text !== 'string') {
    throw new DatabaseValidationError(`${field} 必须是 JSON 字符串`, { field })
  }
  if (text.trim() === '') {
    throw new DatabaseValidationError(`${field} 不能是空字符串`, { field })
  }

  try {
    return JSON.parse(text)
  } catch (error) {
    const message = error && error.message ? error.message : String(error)
    throw new DatabaseValidationError(`${field} 不是合法的 JSON 字符串：${message}`, {
      field,
      cause: error
    })
  }
}

/**
 * 解析可能为 NULL 的 JSON 字段（数据库允许 NULL 的场景）。
 *
 * @param {string|null|undefined} text
 * @param {object} [options]
 * @returns {*|null} NULL / undefined 原样返回 null
 */
export function parseJsonOrNull(text, options = {}) {
  if (text === null || text === undefined) return null
  return parseJson(text, options)
}

/**
 * 判断字符串是否为合法 JSON 文本。
 * @param {*} text
 * @returns {boolean}
 */
export function isJsonText(text) {
  if (typeof text !== 'string') return false
  try {
    JSON.parse(text)
    return true
  } catch (error) {
    return false
  }
}
