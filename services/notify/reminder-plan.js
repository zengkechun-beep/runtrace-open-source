/**
 * 提醒计划（纯函数）。
 *
 * 输入「我关注的赛事 / 比赛项目 / 关系」三份行数据与今天的日期，
 * 输出今天该发哪些提醒。不读数据库、不碰 plus、不发通知，便于单测。
 *
 * 规则（只覆盖三件真正会误事的事）：
 * 1. 报名开始当天；
 * 2. 报名截止前 N 天（含当天，默认 3 天）；
 * 3. 开赛前一天。
 *
 * 每条提醒的 key 里带日期，配合 app_settings 做到「同一件事同一天只提醒一次」。
 */

import { isDateOnly } from '../../db/utils/time.js'

/** 提醒规则标识（写进 key，便于排查与统计） */
export const REMINDER_RULES = Object.freeze({
  REGISTRATION_OPEN: 'registration_open',
  REGISTRATION_CLOSING: 'registration_closing',
  RACE_DAY: 'race_day'
})

/** 报名截止提前几天提醒 */
export const CLOSING_LOOKAHEAD_DAYS = 3

/** 开赛提前几天提醒 */
export const RACE_LOOKAHEAD_DAYS = 1

/** 规则展示顺序：越靠前越紧急 */
const RULE_ORDER = [
  REMINDER_RULES.RACE_DAY,
  REMINDER_RULES.REGISTRATION_CLOSING,
  REMINDER_RULES.REGISTRATION_OPEN
]

const MILLISECONDS_PER_DAY = 24 * 60 * 60 * 1000

/**
 * 把 `YYYY-MM-DD` 解析为 UTC 零点毫秒数。
 * @param {string} dateText
 * @returns {number}
 */
function parseDateToUtcMillis(dateText) {
  if (!isDateOnly(dateText)) {
    throw new Error(`提醒日期格式不正确：${String(dateText)}（需要 YYYY-MM-DD）`)
  }
  const [year, month, day] = dateText.split('-').map(Number)
  return Date.UTC(year, month - 1, day)
}

/**
 * 日期加减天数，返回 `YYYY-MM-DD`。
 * @param {string} dateText
 * @param {number} days
 * @returns {string}
 */
export function addDays(dateText, days) {
  const shifted = new Date(parseDateToUtcMillis(dateText) + days * MILLISECONDS_PER_DAY)
  const year = shifted.getUTCFullYear()
  const month = String(shifted.getUTCMonth() + 1).padStart(2, '0')
  const day = String(shifted.getUTCDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

/**
 * 两个日期相差多少天（后者减前者）。
 * @param {string} fromText
 * @param {string} toText
 * @returns {number}
 */
export function daysBetween(fromText, toText) {
  return Math.round((parseDateToUtcMillis(toText) - parseDateToUtcMillis(fromText)) / MILLISECONDS_PER_DAY)
}

/**
 * 本地日期字符串（提醒面向用户本机时区，不用 UTC 日期）。
 * @param {Date} [date]
 * @returns {string} `YYYY-MM-DD`
 */
export function localDateText(date = new Date()) {
  const year = date.getFullYear()
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

/**
 * 生成提醒 key：同一条规则、同一场赛事、同一个项目、同一天只发一次。
 * @param {object} params
 * @returns {string}
 */
export function reminderKey({ rule, eventId, categoryId = null, date }) {
  return `${rule}|${eventId}|${categoryId || '-'}|${date}`
}

/**
 * 把报名时间统一成日期。
 *
 * 报名开始/截止在库里是 ISO 8601 UTC 时间（带 Z），但用户关心的是「哪一天」；
 * 这里只取前 10 位，兼容 `YYYY-MM-DD` 与 `YYYY-MM-DDTHH:mm:ss.SSSZ` 两种写法。
 *
 * @param {*} value
 * @returns {string|null} `YYYY-MM-DD`，无法识别时返回 null
 */
export function toRegistrationDate(value) {
  if (typeof value !== 'string') {
    return null
  }
  const candidate = value.slice(0, 10)
  return isDateOnly(candidate) ? candidate : null
}

/** 赛事名 + 项目名，用于提醒正文 */
function describeTarget(eventName, categoryName) {
  return categoryName ? `${eventName}（${categoryName}）` : eventName
}

/**
 * 生成今天的提醒列表。
 *
 * @param {object} params
 * @param {Array<object>} params.events 赛事行（需 id、name、start_date、end_date、venue、event_status）
 * @param {Array<object>} params.categories 比赛项目行（需 id、event_id、name、registration_start、registration_end）
 * @param {Array<object>} params.relations 用户与赛事的关系行（需 event_id、category_id、user_status）
 * @param {string} params.today 今天的本地日期 `YYYY-MM-DD`
 * @param {number} [params.closingLookaheadDays] 报名截止提前天数
 * @param {number} [params.raceLookaheadDays] 开赛提前天数
 * @returns {Array<object>} 提醒（已按紧急度排序，可空）
 */
export function buildReminders({
  events = [],
  categories = [],
  relations = [],
  today,
  closingLookaheadDays = CLOSING_LOOKAHEAD_DAYS,
  raceLookaheadDays = RACE_LOOKAHEAD_DAYS
} = {}) {
  if (!isDateOnly(today)) {
    throw new Error(`today 必须是 YYYY-MM-DD：${String(today)}`)
  }
  if (events.length === 0 || relations.length === 0) {
    return []
  }

  const eventsById = new Map(events.filter((event) => event && !event.deleted_at).map((event) => [event.id, event]))
  /** event_id → 该项目是否被用户单独指定过 */
  const selectedCategoryId = new Map()
  const interestedEventIds = new Set()

  for (const relation of relations) {
    if (!relation || !eventsById.has(relation.event_id)) {
      continue
    }
    if (relation.user_status === 'completed') {
      continue
    }
    interestedEventIds.add(relation.event_id)
    if (relation.category_id) {
      selectedCategoryId.set(relation.event_id, relation.category_id)
    }
  }

  const categoriesByEvent = new Map()
  for (const category of categories) {
    if (!category || !interestedEventIds.has(category.event_id)) {
      continue
    }
    if (!categoriesByEvent.has(category.event_id)) {
      categoriesByEvent.set(category.event_id, [])
    }
    categoriesByEvent.get(category.event_id).push(category)
  }

  const reminders = []
  const raceDay = addDays(today, raceLookaheadDays)
  const closingLastDay = addDays(today, closingLookaheadDays)

  for (const eventId of interestedEventIds) {
    const event = eventsById.get(eventId)
    const eventCategories = categoriesByEvent.get(eventId) || []
    const onlyCategoryId = selectedCategoryId.get(eventId)
    const effectiveCategories = onlyCategoryId
      ? eventCategories.filter((category) => category.id === onlyCategoryId)
      : eventCategories

    // 规则 3：开赛前一天
    if (event.start_date === raceDay && event.event_status !== 'completed') {
      reminders.push({
        key: reminderKey({
          rule: REMINDER_RULES.RACE_DAY,
          eventId,
          categoryId: onlyCategoryId || null,
          date: today
        }),
        rule: REMINDER_RULES.RACE_DAY,
        eventId,
        categoryId: onlyCategoryId || null,
        eventName: event.name,
        date: event.start_date,
        title: raceLookaheadDays === 1 ? '明天开赛' : `${raceLookaheadDays} 天后开赛`,
        body: event.venue ? `${event.name} · ${event.venue}` : event.name
      })
    }

    for (const category of effectiveCategories) {
      const registrationStart = toRegistrationDate(category.registration_start)
      const registrationEnd = toRegistrationDate(category.registration_end)

      // 规则 1：报名开始当天
      if (registrationStart && registrationStart === today) {
        reminders.push({
          key: reminderKey({
            rule: REMINDER_RULES.REGISTRATION_OPEN,
            eventId,
            categoryId: category.id,
            date: today
          }),
          rule: REMINDER_RULES.REGISTRATION_OPEN,
          eventId,
          categoryId: category.id,
          eventName: event.name,
          categoryName: category.name,
          date: today,
          title: '今天开始报名',
          body: describeTarget(event.name, category.name)
        })
      }

      // 规则 2：报名截止前 N 天（含当天）
      if (registrationEnd && registrationEnd >= today && registrationEnd <= closingLastDay) {
        const remaining = daysBetween(today, registrationEnd)
        const title = remaining === 0 ? '今天报名截止' : remaining === 1 ? '明天报名截止' : `${remaining} 天后报名截止`
        reminders.push({
          key: reminderKey({
            rule: REMINDER_RULES.REGISTRATION_CLOSING,
            eventId,
            categoryId: category.id,
            date: today
          }),
          rule: REMINDER_RULES.REGISTRATION_CLOSING,
          eventId,
          categoryId: category.id,
          eventName: event.name,
          categoryName: category.name,
          date: registrationEnd,
          remainingDays: remaining,
          title,
          body: `${describeTarget(event.name, category.name)} ${registrationEnd} 截止`
        })
      }
    }
  }

  return reminders.sort((left, right) => {
    const orderDiff = RULE_ORDER.indexOf(left.rule) - RULE_ORDER.indexOf(right.rule)
    if (orderDiff !== 0) {
      return orderDiff
    }
    return left.eventName.localeCompare(right.eventName, 'zh-Hans-CN')
  })
}
