/**
 * 统一时间处理。
 *
 * 规范：
 * 1. 数据库中的时间一律使用 UTC，格式为 ISO 8601（`YYYY-MM-DDTHH:mm:ss.SSSZ`）。
 * 2. 数据库中的日期使用 `YYYY-MM-DD`，与时间严格区分，不得混用。
 * 3. 校验必须拒绝不存在的日期（如 2026-02-30）与时区偏移写法（数据库只存 UTC）。
 * 4. 不依赖 SQLite 的 strftime 默认值，Repository 必须显式写入时间字段。
 */

import { DatabaseValidationError } from './errors.js'

/** ISO 8601 UTC 时间：日期 + 时间 + 可选毫秒 + Z */
const ISO_DATETIME_PATTERN =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,3}))?Z$/

/** 纯日期：YYYY-MM-DD */
const DATE_ONLY_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/

const MILLISECONDS_PER_SECOND = 1000

/** 补零到 2 位 */
function pad2(value) {
  return value < 10 ? `0${value}` : String(value)
}

/** 补零到 3 位 */
function pad3(value) {
  if (value < 10) return `00${value}`
  if (value < 100) return `0${value}`
  return String(value)
}

/**
 * 校验年月日时分秒是否构成真实存在的 UTC 时间。
 * 通过 Date.UTC 回读比对，可拒绝 2026-02-30、2026-13-01 等非法输入。
 */
function isValidUtcParts(year, month, day, hours, minutes, seconds, milliseconds) {
  if (month < 1 || month > 12) return false
  if (day < 1 || day > 31) return false
  if (hours > 23 || minutes > 59 || seconds > 59) return false
  if (milliseconds > 999) return false

  const timestamp = Date.UTC(year, month - 1, day, hours, minutes, seconds, milliseconds)
  if (!Number.isFinite(timestamp)) return false

  const date = new Date(timestamp)
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() + 1 === month &&
    date.getUTCDate() === day &&
    date.getUTCHours() === hours &&
    date.getUTCMinutes() === minutes &&
    date.getUTCSeconds() === seconds &&
    date.getUTCMilliseconds() === milliseconds
  )
}

/**
 * 将任意可识别的时间值转换为 Date。
 * @param {Date|number|string} value
 * @returns {Date}
 */
function toDate(value) {
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) {
      throw new DatabaseValidationError('无效的时间值：Date 对象本身非法', { field: 'time' })
    }
    return value
  }

  if (typeof value === 'number') {
    if (!Number.isFinite(value)) {
      throw new DatabaseValidationError(`无效的时间值：${String(value)}`, { field: 'time' })
    }
    return new Date(value)
  }

  if (typeof value === 'string') {
    if (isIsoDateTime(value)) return new Date(normalizeIsoDateTime(value))
    const timestamp = Date.parse(value)
    if (Number.isNaN(timestamp)) {
      throw new DatabaseValidationError(`无法解析的时间字符串：${value}`, { field: 'time' })
    }
    return new Date(timestamp)
  }

  throw new DatabaseValidationError('时间值必须是 Date、毫秒时间戳或 ISO 8601 字符串', {
    field: 'time'
  })
}

/** 将 ISO 时间的毫秒部分统一补足到 3 位 */
function normalizeIsoDateTime(value) {
  const match = ISO_DATETIME_PATTERN.exec(value)
  if (!match) return value
  const fraction = match[7] ? match[7].padEnd(3, '0') : '000'
  return `${match[1]}-${match[2]}-${match[3]}T${match[4]}:${match[5]}:${match[6]}.${fraction}Z`
}

/**
 * 获取当前 UTC 时间（ISO 8601，毫秒精度，以 Z 结尾）。
 * @param {Date|number|string} [input] 指定时间，默认当前时间
 * @returns {string} 例如 `2026-11-16T08:27:55.123Z`
 */
export function nowIso(input = new Date()) {
  const date = toDate(input)
  return `${date.getUTCFullYear()}-${pad2(date.getUTCMonth() + 1)}-${pad2(
    date.getUTCDate()
  )}T${pad2(date.getUTCHours())}:${pad2(date.getUTCMinutes())}:${pad2(
    date.getUTCSeconds()
  )}.${pad3(date.getUTCMilliseconds())}Z`
}

/**
 * 获取当前 UTC 日期（YYYY-MM-DD）。
 * @param {Date|number|string} [input] 指定时间，默认当前时间
 * @returns {string} 例如 `2026-11-16`
 */
export function nowDate(input = new Date()) {
  const date = toDate(input)
  return `${date.getUTCFullYear()}-${pad2(date.getUTCMonth() + 1)}-${pad2(date.getUTCDate())}`
}

/**
 * 是否为合法的 ISO 8601 UTC 时间字符串。
 * 只接受以 Z 结尾的写法；带时区偏移的字符串请先用 toIsoDateTime 转换。
 * @param {*} value
 * @returns {boolean}
 */
export function isIsoDateTime(value) {
  if (typeof value !== 'string') return false
  const match = ISO_DATETIME_PATTERN.exec(value)
  if (!match) return false
  const milliseconds = match[7] ? Number(match[7].padEnd(3, '0')) : 0
  return isValidUtcParts(
    Number(match[1]),
    Number(match[2]),
    Number(match[3]),
    Number(match[4]),
    Number(match[5]),
    Number(match[6]),
    milliseconds
  )
}

/**
 * 是否为合法的日期字符串（YYYY-MM-DD，且日期真实存在）。
 * @param {*} value
 * @returns {boolean}
 */
export function isDateOnly(value) {
  if (typeof value !== 'string') return false
  const match = DATE_ONLY_PATTERN.exec(value)
  if (!match) return false
  return isValidUtcParts(Number(match[1]), Number(match[2]), Number(match[3]), 0, 0, 0, 0)
}

/**
 * 将时间值统一转换为 ISO 8601 UTC 字符串。
 * 支持 Date、毫秒时间戳、ISO 字符串（含带时区偏移的写法，会被换算为 UTC）。
 *
 * @param {Date|number|string} value
 * @returns {string}
 * @throws {DatabaseValidationError} 无法识别的时间
 */
export function toIsoDateTime(value) {
  return nowIso(value)
}

/**
 * 将日期/时间值转换为 UTC 日期字符串（YYYY-MM-DD）。
 * 只接受 Date、毫秒时间戳、`YYYY-MM-DD` 或 ISO 8601 UTC 时间；
 * 其他格式（如 `2026/11/16`）会明确报错，避免因本地时区产生歧义。
 *
 * @param {Date|number|string} value
 * @returns {string}
 * @throws {DatabaseValidationError} 无法识别的日期
 */
export function toDateOnly(value) {
  if (typeof value === 'string' && isDateOnly(value)) return value
  if (typeof value === 'string' && !isIsoDateTime(value)) {
    throw new DatabaseValidationError(
      `无法识别的日期字符串：${value}（请使用 YYYY-MM-DD 或 ISO 8601 UTC 时间）`,
      { field: 'date' }
    )
  }
  return nowDate(value)
}

/**
 * 判断两个时间值是否为同一天（UTC）。
 * @param {Date|number|string} left
 * @param {Date|number|string} right
 * @returns {boolean}
 */
export function isSameUtcDay(left, right) {
  return toDateOnly(left) === toDateOnly(right)
}

/**
 * 将秒数格式化为 `H:MM:SS`（用于成绩展示）。
 * @param {number} seconds 非负整数秒
 * @returns {string}
 */
export function formatSecondsToHms(seconds) {
  if (!Number.isInteger(seconds) || seconds < 0) {
    throw new DatabaseValidationError(`秒数必须是非负整数：${String(seconds)}`, {
      field: 'seconds'
    })
  }
  const hours = Math.floor(seconds / 3600)
  const minutes = Math.floor((seconds % 3600) / 60)
  const rest = seconds % 60
  return `${hours}:${pad2(minutes)}:${pad2(rest)}`
}

/**
 * 将 `H:MM:SS` / `MM:SS` 形式的成绩解析为秒数。
 * 仅用于数据录入辅助，数据库始终保存秒数。
 *
 * @param {string} text
 * @returns {number} 秒数
 */
export function parseHmsToSeconds(text) {
  if (typeof text !== 'string') {
    throw new DatabaseValidationError('成绩文本必须是字符串', { field: 'text' })
  }
  const trimmed = text.trim()
  const match = /^(?:(\d{1,3}):)?(\d{1,2}):(\d{1,2})$/.exec(trimmed)
  if (!match) {
    throw new DatabaseValidationError(`无法解析的成绩格式：${text}（请使用 H:MM:SS 或 MM:SS）`, {
      field: 'text'
    })
  }
  const hours = match[1] ? Number(match[1]) : 0
  const minutes = Number(match[2])
  const seconds = Number(match[3])
  if (minutes > 59 || seconds > 59) {
    throw new DatabaseValidationError(`成绩的分/秒必须在 0-59 之间：${text}`, { field: 'text' })
  }
  return hours * 3600 + minutes * 60 + seconds
}

/** 秒转毫秒（便于加密/统计场景统一单位） */
export function secondsToMilliseconds(seconds) {
  return seconds * MILLISECONDS_PER_SECOND
}
