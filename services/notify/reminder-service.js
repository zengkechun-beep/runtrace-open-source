/**
 * 每日提醒服务：读「我的报名计划 + 我的收藏」，算今天该提醒什么，发本地通知并记账。
 *
 * 去重靠 app_settings：每条提醒发过就写一行 `notify.sent.<key>`，
 * 下次启动再算，同样的 key 直接跳过 —— 所以同一天多次开 App 也不会重复弹。
 *
 * 只做「启动时检查」而不是后台定时：没有后台唤醒权限时，这是唯一可靠的做法。
 */
import { nowIso } from '../../db/utils/time.js'
import { buildReminders, localDateText } from './reminder-plan.js'
import { sendLocalNotification } from './notifier.js'

/** 提醒总开关：值为 '0' / 'false' 时关闭，缺省视为开启 */
export const NOTIFY_ENABLED_KEY = 'notify.enabled'

/** 已发送记录的 key 前缀 */
export const NOTIFY_SENT_PREFIX = 'notify.sent.'

/** 已发送记录保留天数（超过就清掉，避免 app_settings 无限增长） */
export const SENT_RETENTION_DAYS = 14

/**
 * 提醒是否开启。
 * @param {object} repositories
 * @returns {Promise<boolean>}
 */
export async function isReminderEnabled(repositories) {
  const value = await repositories.appSettings.getValue(NOTIFY_ENABLED_KEY)
  if (value === null || value === undefined || value === '') {
    return true
  }
  return !(value === '0' || value === 'false' || value === 'off')
}

/**
 * 收集用户关心的赛事：报名/计划 + 收藏。
 *
 * @param {object} repositories
 * @param {number} limit 每个列表的上限
 * @returns {Promise<Array<object>>} 关系行
 */
async function loadRelations(repositories, limit) {
  const [plans, favorites] = await Promise.all([
    repositories.userEvents.listPlans({ limit }),
    repositories.userEvents.findByStatus('favorite', { limit })
  ])
  const merged = new Map()
  for (const relation of [...plans, ...favorites]) {
    if (!relation) {
      continue
    }
    const key = `${relation.event_id}|${relation.category_id || '-'}`
    if (!merged.has(key)) {
      merged.set(key, relation)
    }
  }
  return [...merged.values()]
}

/**
 * 清掉过期的已发送记录。
 *
 * @param {object} repositories
 * @param {string} today `YYYY-MM-DD`
 * @returns {Promise<number>} 清掉的条数
 */
export async function pruneSentReminders(repositories, today) {
  const rows = await repositories.appSettings.listSettings()
  const cutoff = new Date(`${today}T00:00:00Z`).getTime() - SENT_RETENTION_DAYS * 24 * 60 * 60 * 1000
  let removed = 0
  for (const row of rows) {
    if (!row || typeof row.key !== 'string' || !row.key.startsWith(NOTIFY_SENT_PREFIX)) {
      continue
    }
    const parts = row.key.split('|')
    const dateText = parts[parts.length - 1]
    const timestamp = new Date(`${dateText}T00:00:00Z`).getTime()
    if (!Number.isFinite(timestamp) || timestamp >= cutoff) {
      continue
    }
    await repositories.appSettings.deleteSetting(row.key)
    removed += 1
  }
  return removed
}

/**
 * 执行一次每日提醒检查。
 *
 * @param {object} params
 * @param {object} params.repositories
 * @param {Date} [params.now] 当前时间（测试注入）
 * @param {Function} [params.send] 发送函数（测试注入），返回 boolean
 * @param {number} [params.limit] 关系列表上限
 * @returns {Promise<{enabled:boolean, due:number, sent:number, skipped:number, failed:number, reminders:Array<object>}>}
 */
export async function runDailyReminders({
  repositories,
  now = new Date(),
  send = sendLocalNotification,
  limit = 100
} = {}) {
  const summary = { enabled: false, due: 0, sent: 0, skipped: 0, failed: 0, reminders: [] }
  if (!(await isReminderEnabled(repositories))) {
    return summary
  }
  summary.enabled = true

  const today = localDateText(now)
  const relations = await loadRelations(repositories, limit)
  if (relations.length === 0) {
    return summary
  }

  const eventIds = [...new Set(relations.map((relation) => relation.event_id).filter(Boolean))]
  const [events, categories] = await Promise.all([
    repositories.events.findAll({ where: { id: eventIds }, limit: 1000 }),
    repositories.raceCategories.findByEvents(eventIds)
  ])

  const reminders = buildReminders({ events, categories, relations, today })
  summary.due = reminders.length
  summary.reminders = reminders
  if (reminders.length === 0) {
    return summary
  }

  const sentAt = nowIso(now)
  for (const reminder of reminders) {
    const sentKey = `${NOTIFY_SENT_PREFIX}${reminder.key}`
    if (await repositories.appSettings.hasSetting(sentKey)) {
      summary.skipped += 1
      continue
    }
    if (!send(reminder)) {
      summary.failed += 1
      continue
    }
    await repositories.appSettings.setValue(sentKey, sentAt)
    summary.sent += 1
  }

  await pruneSentReminders(repositories, today)
  return summary
}
