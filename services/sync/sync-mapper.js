/**
 * 服务端数据 → 本地 SQLite 列的统一转换。
 *
 * 约定：
 * - 服务端赛事 UUID 直接作为本地 `events.id`，同时写入 `server_id`（部分唯一索引保证幂等）；
 * - 服务端项目 UUID 直接作为本地 `race_categories.id`，`event_id` 指向同一个赛事 id；
 * - 时间统一转成 UTC ISO 8601（毫秒 3 位，以 Z 结尾），日期保持 `YYYY-MM-DD`；
 * - 枚举做白名单校验，遇到未知值降级为安全默认值，避免整次同步失败。
 */

import { stringifyJson } from '../../db/utils/json.js'
import { nowIso } from '../../db/utils/time.js'

export const EVENT_STATUSES = ['upcoming', 'ongoing', 'completed', 'postponed', 'cancelled']
export const VERIFICATION_STATUSES = ['official_confirmed', 'pending', 'possibly_outdated']
export const REGISTRATION_STATUSES = ['not_started', 'open', 'closed', 'draw_pending', 'completed']

function isBlank(value) {
  return value === undefined || value === null || value === ''
}

function toIsoUtc(value, field) {
  if (isBlank(value)) return null
  const text = String(value)
  const date = new Date(text)
  if (Number.isNaN(date.getTime())) {
    throw new Error(`同步数据中的 ${field} 不是合法时间：${text}`)
  }
  return date.toISOString().replace(/\.(\d{3})Z$/, '.$1Z')
}

function toDateOnly(value, field) {
  if (isBlank(value)) return null
  const text = String(value)
  const matched = /^(\d{4})-(\d{2})-(\d{2})/.exec(text)
  if (!matched) {
    throw new Error(`同步数据中的 ${field} 不是合法日期：${text}`)
  }
  return `${matched[1]}-${matched[2]}-${matched[3]}`
}

function toNumber(value, field) {
  if (isBlank(value)) return null
  const number = Number(value)
  if (!Number.isFinite(number)) {
    throw new Error(`同步数据中的 ${field} 不是合法数字：${value}`)
  }
  return number
}

function toInteger(value, field) {
  const number = toNumber(value, field)
  return number === null ? null : Math.trunc(number)
}

function pickEnum(value, allowed, fallback) {
  const candidate = typeof value === 'string' ? value.trim() : ''
  return allowed.includes(candidate) ? candidate : fallback
}

function toText(value, fallback = null) {
  if (isBlank(value)) return fallback
  return String(value)
}

/** 把同步响应里的赛事映射成本地 `events` 行（不含 created_at/updated_at 的创建语义）。 */
export function mapEventRow(raw, { syncedAt = nowIso() } = {}) {
  if (!raw || typeof raw !== 'object') {
    throw new Error('同步数据中的赛事为空')
  }
  const id = toText(raw.id)
  if (!id) {
    throw new Error('同步数据中的赛事缺少 id')
  }
  const name = toText(raw.name)
  const city = toText(raw.city)
  if (!name) throw new Error(`同步数据中的赛事 ${id} 缺少名称`)
  if (!city) throw new Error(`同步数据中的赛事 ${id} 缺少城市`)
  return {
    id,
    server_id: id,
    name,
    province: toText(raw.province),
    city,
    venue: toText(raw.venue),
    latitude: toNumber(raw.latitude, 'latitude'),
    longitude: toNumber(raw.longitude, 'longitude'),
    start_date: toDateOnly(raw.start_date, 'start_date'),
    end_date: toDateOnly(raw.end_date, 'end_date'),
    organizer: toText(raw.organizer),
    cover_image: toText(raw.cover_image),
    official_url: toText(raw.official_url),
    registration_url: toText(raw.registration_url),
    nearby_places: stringifyJson(Array.isArray(raw.nearby_places) ? raw.nearby_places : [], { field: 'nearby_places' }),
    event_status: pickEnum(raw.event_status, EVENT_STATUSES, 'upcoming'),
    verification_status: pickEnum(raw.verification_status, VERIFICATION_STATUSES, 'pending'),
    source: toText(raw.source, 'server'),
    source_url: toText(raw.source_url),
    is_custom: 0,
    last_synced_at: syncedAt
  }
}

/** 把同步响应里的项目映射成本地 `race_categories` 行。 */
export function mapCategoryRow(raw, eventId, { syncedAt = nowIso() } = {}) {
  if (!raw || typeof raw !== 'object') {
    throw new Error('同步数据中的比赛项目为空')
  }
  const id = toText(raw.id)
  if (!id) throw new Error('同步数据中的比赛项目缺少 id')
  const distance = toNumber(raw.distance_km, 'distance_km')
  if (distance === null || distance < 0) {
    throw new Error(`同步数据中的比赛项目 ${id} 距离不合法`)
  }
  const routeData = isBlank(raw.route_data) ? null : stringifyJson(raw.route_data, { field: 'route_data' })
  return {
    id,
    event_id: eventId,
    name: toText(raw.name) || '未命名项目',
    distance_km: distance,
    registration_fee: toNumber(raw.registration_fee, 'registration_fee'),
    participant_limit: toInteger(raw.participant_limit, 'participant_limit'),
    registration_start: toIsoUtc(raw.registration_start, 'registration_start'),
    registration_end: toIsoUtc(raw.registration_end, 'registration_end'),
    registration_status: pickEnum(raw.registration_status, REGISTRATION_STATUSES, null),
    route_data: routeData,
    start_venue: toText(raw.start_venue),
    finish_venue: toText(raw.finish_venue),
    start_latitude: toNumber(raw.start_latitude, 'start_latitude'),
    start_longitude: toNumber(raw.start_longitude, 'start_longitude'),
    finish_latitude: toNumber(raw.finish_latitude, 'finish_latitude'),
    finish_longitude: toNumber(raw.finish_longitude, 'finish_longitude')
  }
}

/** 把一页同步结果拆成「赛事行 + 每个赛事的项目行」。 */
export function mapSyncPage(payload, { syncedAt = nowIso() } = {}) {
  const items = Array.isArray(payload && payload.items) ? payload.items : []
  return items.map((item) => {
    const eventRaw = item && item.event ? item.event : null
    const categoriesRaw = Array.isArray(item && item.categories) ? item.categories : []
    const event = mapEventRow(eventRaw, { syncedAt })
    return {
      eventId: event.id,
      deleted: Boolean(item && item.deleted),
      event,
      categories: categoriesRaw.map((category) => mapCategoryRow(category, event.id, { syncedAt }))
    }
  })
}
