/**
 * iCalendar（RFC 5545）生成器：把「我的赛事」导出成系统日历能导入的 .ics。
 *
 * 纯函数，不碰文件系统、不碰 plus，便于单测；写文件与打开由 calendar-service 负责。
 *
 * 每场赛事生成一个全天事件；有报名截止时间的项目再生成一个「报名截止」事件。
 */

import { isDateOnly } from '../../db/utils/time.js'
import { addDays } from '../notify/reminder-plan.js'

/** 日历产品标识 */
const PRODID = '-//RunTrace//Race Calendar//CN'

/**
 * 转义 iCalendar 文本：反斜杠、分号、逗号与换行。
 * @param {string} text
 * @returns {string}
 */
export function escapeIcsText(text) {
  return String(text ?? '')
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .replace(/\r?\n/g, '\\n')
}

/**
 * `YYYY-MM-DD` → `YYYYMMDD`。
 * @param {string} dateText
 * @returns {string}
 */
export function formatIcsDate(dateText) {
  if (!isDateOnly(dateText)) {
    throw new Error(`日历日期格式不正确：${String(dateText)}（需要 YYYY-MM-DD）`)
  }
  return dateText.replace(/-/g, '')
}

/**
 * UTC 时间戳（`YYYYMMDDTHHMMSSZ`）。
 * @param {Date} date
 * @returns {string}
 */
export function formatIcsTimestamp(date) {
  const pad = (value) => String(value).padStart(2, '0')
  return `${date.getUTCFullYear()}${pad(date.getUTCMonth() + 1)}${pad(date.getUTCDate())}T${pad(
    date.getUTCHours()
  )}${pad(date.getUTCMinutes())}${pad(date.getUTCSeconds())}Z`
}

/** UTF-8 字节数（不依赖 TextEncoder，兼容 App 运行时） */
function utf8Length(text) {
  let bytes = 0
  for (const char of text) {
    const code = char.codePointAt(0)
    if (code < 0x80) bytes += 1
    else if (code < 0x800) bytes += 2
    else if (code < 0x10000) bytes += 3
    else bytes += 4
  }
  return bytes
}

/**
 * 按 RFC 5545 折行：每行不超过 75 字节，续行以一个空格开头。
 * @param {string} line
 * @returns {string[]}
 */
export function foldIcsLine(line) {
  const maxOctets = 73
  const lines = []
  let current = ''
  let currentBytes = 0
  for (const char of line) {
    const charBytes = utf8Length(char)
    if (currentBytes + charBytes > maxOctets) {
      lines.push(current)
      current = char
      currentBytes = charBytes
    } else {
      current += char
      currentBytes += charBytes
    }
  }
  lines.push(current)
  return lines
}

/** 拼一行（含折行） */
function pushLine(blocks, line) {
  for (const part of foldIcsLine(line)) {
    blocks.push(part)
  }
}

/** 赛事地点：省 市 场馆 */
function eventLocation(event) {
  return [event.province, event.city, event.venue].filter(Boolean).join(' ')
}

/**
 * 报名时间（库里是 ISO 8601 UTC）取日期部分。
 * @param {*} value
 * @returns {string|null}
 */
function registrationDate(value) {
  if (typeof value !== 'string') {
    return null
  }
  const candidate = value.slice(0, 10)
  return isDateOnly(candidate) ? candidate : null
}

/**
 * 生成整份日历。
 *
 * @param {object} params
 * @param {Array<object>} params.events 赛事行
 * @param {Array<object>} params.categories 项目行（用于报名截止事件）
 * @param {Date} [params.now] 生成时间（DTSTAMP）
 * @param {boolean} [params.includeRegistrationDeadline] 是否包含报名截止事件
 * @returns {string} CRLF 换行的 .ics 文本
 */
export function buildCalendar({ events = [], categories = [], now = new Date(), includeRegistrationDeadline = true } = {}) {
  const stamp = formatIcsTimestamp(now)
  const blocks = []
  pushLine(blocks, 'BEGIN:VCALENDAR')
  pushLine(blocks, 'VERSION:2.0')
  pushLine(blocks, `PRODID:${PRODID}`)
  pushLine(blocks, 'CALSCALE:GREGORIAN')
  pushLine(blocks, 'METHOD:PUBLISH')

  const eventsById = new Map()
  for (const event of events) {
    if (!event || event.deleted_at || !isDateOnly(event.start_date || '')) {
      continue
    }
    eventsById.set(event.id, event)
    pushLine(blocks, 'BEGIN:VEVENT')
    pushLine(blocks, `UID:${event.id}@runtrace`)
    pushLine(blocks, `DTSTAMP:${stamp}`)
    pushLine(blocks, `DTSTART;VALUE=DATE:${formatIcsDate(event.start_date)}`)
    const endDate = isDateOnly(event.end_date || '') ? event.end_date : event.start_date
    pushLine(blocks, `DTEND;VALUE=DATE:${formatIcsDate(addDays(endDate, 1))}`)
    pushLine(blocks, `SUMMARY:${escapeIcsText(event.name)}`)
    const location = eventLocation(event)
    if (location) {
      pushLine(blocks, `LOCATION:${escapeIcsText(location)}`)
    }
    pushLine(blocks, 'TRANSP:TRANSPARENT')
    pushLine(blocks, 'END:VEVENT')
  }

  if (includeRegistrationDeadline) {
    for (const category of categories) {
      const event = eventsById.get(category && category.event_id)
      const deadline = category ? registrationDate(category.registration_end) : null
      if (!event || !deadline) {
        continue
      }
      const summary = category.name ? `报名截止：${event.name}（${category.name}）` : `报名截止：${event.name}`
      pushLine(blocks, 'BEGIN:VEVENT')
      pushLine(blocks, `UID:${category.id}-registration@runtrace`)
      pushLine(blocks, `DTSTAMP:${stamp}`)
      pushLine(blocks, `DTSTART;VALUE=DATE:${formatIcsDate(deadline)}`)
      pushLine(blocks, `DTEND;VALUE=DATE:${formatIcsDate(addDays(deadline, 1))}`)
      pushLine(blocks, `SUMMARY:${escapeIcsText(summary)}`)
      pushLine(blocks, 'TRANSP:TRANSPARENT')
      pushLine(blocks, 'END:VEVENT')
    }
  }

  pushLine(blocks, 'END:VCALENDAR')
  return `${blocks.join('\r\n')}\r\n`
}
