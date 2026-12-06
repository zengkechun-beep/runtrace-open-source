/**
 * 赛事中心的业务服务层。
 *
 * 职责：
 * - 把页面表单（关键词 / 城市 / 日期预设 / 距离档位 / 报名状态）翻译成
 *   EventRepository 的查询条件，所有筛选与分页都在数据库内完成。
 * - 组装列表卡片与详情视图模型：补充比赛项目、收藏状态、用户参赛状态与各种中文文案。
 * - 收藏与参赛状态分别落在 user_events 的不同行上（见下方说明），互不覆盖。
 *
 * 说明（收藏与参赛状态为什么不会互相覆盖）：
 * - user_events 的唯一约束是「(event_id) 在 category_id 为 NULL 时唯一」与
 *   「(event_id, category_id) 在有项目时唯一」。
 * - 收藏是赛事级行为，写入 category_id = NULL 的行；
 *   参赛状态是项目级行为，写入具体 category_id 的行。
 * - 因此两者落在不同行，修改参赛状态不会清掉收藏，取消收藏也不会丢掉参赛状态。
 */

import { DatabaseValidationError } from '../../db/utils/errors.js'
import { nowIso } from '../../db/utils/time.js'

/** 广东省地级市（首期赛事范围） */
export const GUANGDONG_CITIES = [
  '广州',
  '深圳',
  '珠海',
  '汕头',
  '佛山',
  '韶关',
  '湛江',
  '肇庆',
  '江门',
  '茂名',
  '惠州',
  '梅州',
  '汕尾',
  '河源',
  '阳江',
  '清远',
  '东莞',
  '中山',
  '潮州',
  '揭阳',
  '云浮'
]

/** 赛事中心默认省份（列表首期范围） */
export const DEFAULT_PROVINCE = '广东'

/** 距离筛选档位 */
export const DISTANCE_OPTIONS = [
  { value: 'all', label: '全部项目' },
  { value: 'marathon', label: '全马' },
  { value: 'half_marathon', label: '半马' },
  { value: 'ten_k', label: '10km' },
  { value: 'five_k', label: '5km' },
  { value: 'other', label: '其他项目' }
]

/** 项目报名状态选项（与 race_categories.registration_status 枚举一致） */
export const REGISTRATION_STATUS_OPTIONS = [
  { value: 'all', label: '全部状态' },
  { value: 'not_started', label: '报名尚未开始' },
  { value: 'open', label: '报名中' },
  { value: 'closed', label: '报名已截止' },
  { value: 'draw_pending', label: '报名信息待确认' }
]

/** 日期预设 */
export const DATE_PRESET_OPTIONS = [
  { value: 'all', label: '全部时间' },
  { value: 'upcoming', label: '近期赛事' },
  { value: 'this_month', label: '本月' },
  { value: 'custom', label: '自定义日期' }
]

/** 赛事状态文案 */
export const EVENT_STATUS_LABELS = {
  upcoming: '近期赛事',
  ongoing: '进行中',
  completed: '已结束',
  postponed: '已延期',
  cancelled: '已取消'
}

/** 核实状态文案 */
export const VERIFICATION_LABELS = {
  official_confirmed: '官方确认',
  pending: '待核实',
  possibly_outdated: '可能过期'
}

/** 项目报名状态文案 */
export const REGISTRATION_LABELS = {
  not_started: '报名尚未开始',
  open: '报名中',
  closed: '报名已截止',
  draw_pending: '报名信息待确认',
  completed: '报名已结束'
}

/** 数据来源文案 */
export const SOURCE_LABELS = {
  official: '官方发布',
  aggregator: '第三方汇总',
  manual: '用户手动添加'
}

/** 用户参赛状态文案（收藏单独表示，不属于参赛状态） */
export const USER_STATUS_LABELS = {
  favorite: '已收藏',
  registered: '已报名',
  selected: '已中签',
  not_selected: '未中签',
  completed: '已完赛'
}

/** 用户可选择的参赛状态（不含 favorite） */
export const PARTICIPATION_OPTIONS = [
  { value: 'registered', label: '已报名' },
  { value: 'selected', label: '已中签' },
  { value: 'not_selected', label: '未中签' },
  { value: 'completed', label: '已完赛' }
]

/** 项目名称 → 距离档位（用于标签配色与展示） */
const DISTANCE_LABELS = {
  marathon: '全马',
  half_marathon: '半马',
  ten_k: '10km',
  five_k: '5km',
  other: '其他'
}

/**
 * 计算日期预设对应的查询区间。
 *
 * @param {'all'|'upcoming'|'this_month'|'custom'} preset 预设
 * @param {object} [options]
 * @param {string} [options.from] 自定义开始日期（YYYY-MM-DD）
 * @param {string} [options.to] 自定义结束日期（YYYY-MM-DD）
 * @param {string} [options.today] 今天（YYYY-MM-DD），便于测试注入
 * @returns {{startDateFrom?: string, startDateTo?: string}} 传给 Repository 的日期条件
 */
export function resolveDateRange(preset, { from, to, today } = {}) {
  const current = today || formatDateOnly(new Date())

  if (preset === 'upcoming') {
    return { startDateFrom: current }
  }

  if (preset === 'this_month') {
    return { startDateFrom: `${current.slice(0, 7)}-01`, startDateTo: monthEnd(current) }
  }

  if (preset === 'custom') {
    const result = {}
    if (typeof from === 'string' && from.length > 0) {
      result.startDateFrom = from
    }
    if (typeof to === 'string' && to.length > 0) {
      result.startDateTo = to
    }
    if (result.startDateFrom && result.startDateTo && result.startDateFrom > result.startDateTo) {
      throw new DatabaseValidationError('自定义日期的开始日期不能晚于结束日期', { field: 'date' })
    }
    return result
  }

  return {}
}

/**
 * 把列表页筛选表单转换成 Repository 查询条件。
 *
 * @param {object} form 页面表单
 * @param {object} [options]
 * @param {string} [options.today] 今天（YYYY-MM-DD）
 * @param {string} [options.province] 省份限制，默认广东
 * @returns {object} searchEvents 参数（含 limit/offset）
 */
export function buildEventQuery(form = {}, { today, province = DEFAULT_PROVINCE } = {}) {
  const dateRange = resolveDateRange(form.datePreset || 'all', {
    from: form.dateFrom,
    to: form.dateTo,
    today
  })

  const query = {
    province,
    limit: form.limit,
    offset: form.offset
  }

  const keyword = typeof form.keyword === 'string' ? form.keyword.trim() : ''
  if (keyword.length > 0) {
    query.keyword = keyword
  }
  if (form.city && form.city !== 'all') {
    query.city = form.city
  }
  if (dateRange.startDateFrom) {
    query.startDateFrom = dateRange.startDateFrom
  }
  if (dateRange.startDateTo) {
    query.startDateTo = dateRange.startDateTo
  }
  if (form.distance && form.distance !== 'all') {
    query.distanceRange = form.distance
  }
  if (form.registrationStatus && form.registrationStatus !== 'all') {
    query.registrationStatus = form.registrationStatus
  }

  return query
}

/**
 * 判断某条筛选是否处于激活状态（用于页面上的筛选标记）。
 *
 * @param {object} form 表单
 * @returns {boolean}
 */
export function hasActiveFilters(form = {}) {
  return Boolean(
    (form.city && form.city !== 'all') ||
      (form.distance && form.distance !== 'all') ||
      (form.registrationStatus && form.registrationStatus !== 'all') ||
      (form.datePreset && form.datePreset !== 'all')
  )
}

/**
 * 查询赛事列表并组装卡片数据。
 *
 * @param {object} repositories createRepositories() 的返回值
 * @param {object} form 页面表单
 * @param {object} [options]
 * @param {string} [options.today] 今天（YYYY-MM-DD）
 * @returns {Promise<{events: Array<object>, total: number, hasMore: boolean}>}
 */
export async function listEventCards(repositories, form = {}, { today } = {}) {
  const query = buildEventQuery(form, { today })
  const events = await repositories.events.searchEvents(query)
  const total = await repositories.events.countSearchEvents(query)

  const eventIds = events.map((event) => event.id)
  const categories = await repositories.raceCategories.findByEvents(eventIds)
  const relations = eventIds.length > 0
    ? await repositories.userEvents.findAll({ where: { event_id: eventIds } })
    : []

  const categoryMap = groupBy(categories, 'event_id')
  const relationMap = new Map(relations.map((relation) => [relationKey(relation.event_id, relation.category_id), relation]))

  const cards = events.map((event) =>
    buildEventCard(event, {
      categories: categoryMap.get(event.id) || [],
      favorite: isFavorited(relationMap, event.id),
      participationStatus: findParticipationStatus(relationMap, event.id)
    })
  )

  const limit = query.limit
  const offset = query.offset || 0
  const hasMore = typeof limit === 'number' ? offset + cards.length < total : false

  return { events: cards, total, hasMore }
}

/**
 * 组装单个赛事卡片。
 *
 * @param {object} event 赛事行
 * @param {object} [extra]
 * @param {Array<object>} [extra.categories] 比赛项目
 * @param {boolean} [extra.favorite] 是否已收藏
 * @param {string|null} [extra.participationStatus] 用户参赛状态
 * @returns {object} 卡片视图模型
 */
export function buildEventCard(event, { categories = [], favorite = false, participationStatus = null } = {}) {
  return {
    id: event.id,
    name: event.name,
    coverImage: event.cover_image || '',
    province: event.province || '',
    city: event.city || '',
    startDate: event.start_date || '',
    endDate: event.end_date || '',
    dateText: event.start_date ? formatDateText(event.start_date, event.end_date) : '日期待定',
    venue: event.venue || '',
    organizer: event.organizer || '暂无信息',
    eventStatus: event.event_status || '',
    eventStatusLabel: EVENT_STATUS_LABELS[event.event_status] || '暂无信息',
    verificationStatus: event.verification_status || '',
    verificationLabel: VERIFICATION_LABELS[event.verification_status] || '暂无信息',
    sourceLabel: SOURCE_LABELS[event.source] || '暂无信息',
    lastSyncedAt: event.last_synced_at || '',
    updatedAt: event.updated_at || '',
    registrationUrl: event.registration_url || '',
    officialUrl: event.official_url || '',
    isFavorite: favorite,
    participationStatus: participationStatus || '',
    participationLabel: participationStatus ? USER_STATUS_LABELS[participationStatus] || '' : '',
    categories: categories.map(buildCategoryView),
    projectTags: categories.map(buildProjectTag),
    registrationSummary: summarizeRegistration(categories)
  }
}

/**
 * 组装比赛项目视图模型。
 *
 * @param {object} category 项目行
 * @returns {object} 项目视图
 */
export function buildCategoryView(category) {
  return {
    id: category.id,
    name: category.name,
    startVenue: category.start_venue || '',
    finishVenue: category.finish_venue || '',
    distanceKm: category.distance_km,
    distanceText: formatDistance(category.distance_km),
    feeText: formatFee(category.registration_fee),
    limitText: formatLimit(category.participant_limit),
    registrationStartText: category.registration_start ? formatDateTimeText(category.registration_start) : '暂无信息',
    registrationEndText: category.registration_end ? formatDateTimeText(category.registration_end) : '暂无信息',
    registrationPeriodText: formatRegistrationPeriod(category.registration_start, category.registration_end),
    registrationStatus: category.registration_status || '',
    registrationStatusLabel: REGISTRATION_LABELS[category.registration_status] || '暂无信息'
  }
}

/**
 * 组装项目标签（列表卡片上的小标签）。
 *
 * @param {object} category 项目行
 * @returns {{key: string, label: string, distanceText: string}}
 */
export function buildProjectTag(category) {
  const distanceKm = category.distance_km
  let key = 'other'
  if (distanceKm >= 42 && distanceKm < 43) {
    key = 'marathon'
  } else if (distanceKm >= 21 && distanceKm < 22) {
    key = 'half_marathon'
  } else if (distanceKm >= 9.5 && distanceKm < 10.5) {
    key = 'ten_k'
  } else if (distanceKm >= 4.5 && distanceKm < 5.5) {
    key = 'five_k'
  }

  return {
    key,
    label: category.name || DISTANCE_LABELS[key],
    distanceText: formatDistance(distanceKm)
  }
}

/**
 * 查询赛事详情视图模型（赛事 + 项目 + 收藏 + 参赛状态）。
 *
 * @param {object} repositories Repository 集合
 * @param {string} eventId 赛事 ID
 * @returns {Promise<object>} 详情视图模型
 * @throws {DatabaseValidationError} 赛事不存在或已删除（DB_NOT_FOUND）
 */
export async function loadEventDetail(repositories, eventId) {
  const event = await repositories.events.requireEvent(eventId)
  if (event.deleted_at !== null && event.deleted_at !== undefined) {
    throw new DatabaseValidationError('赛事不存在或已删除', { field: 'id' })
  }

  const categories = await repositories.raceCategories.findByEvent(eventId)
  const relations = await repositories.userEvents.findByEvent(eventId)
  const favoriteRelation = relations.find((relation) => relation.category_id === null || relation.category_id === undefined) || null
  const favorite = Boolean(favoriteRelation && favoriteRelation.user_status === 'favorite')

  const statusByCategory = {}
  relations.forEach((relation) => {
    if (relation.category_id && relation.user_status !== 'favorite') {
      statusByCategory[relation.category_id] = relation.user_status
    }
  })

  const participationStatus = Object.values(statusByCategory)[0] || null

  // 旧版本地赛事没有周边信息；损坏的缓存也只影响此区域，不阻断赛事详情。
  let nearbyPlaces = []
  try {
    const parsed = JSON.parse(event.nearby_places || '[]')
    if (Array.isArray(parsed)) nearbyPlaces = parsed.filter((place) =>
      place && ['hotel', 'food', 'transport', 'sightseeing'].includes(place.kind) && ['start', 'finish'].includes(place.anchor) &&
      typeof place.name === 'string' && place.name.trim().length > 0 && /^https:\/\//i.test(place.source_url || '')
    )
  } catch (_) { /* 保留赛事详情，周边区域显示暂无信息 */ }

  return {
    ...buildEventCard(event, { categories, favorite, participationStatus }),
    hasRegistrationUrl: Boolean(event.registration_url),
    hasOfficialUrl: Boolean(event.official_url),
    nearbyPlaces,
    categories: categories.map((category) => ({
      ...buildCategoryView(category),
      userStatus: statusByCategory[category.id] || '',
      userStatusLabel: statusByCategory[category.id]
        ? USER_STATUS_LABELS[statusByCategory[category.id]] || ''
        : ''
    })),
    statusByCategory
  }
}

/**
 * 切换收藏状态。
 *
 * @param {object} repositories Repository 集合
 * @param {string} eventId 赛事 ID
 * @returns {Promise<{favorite: boolean, relation: object|null}>} 切换后的收藏状态
 */
export async function toggleFavorite(repositories, eventId) {
  const relation = await repositories.userEvents.findRelation(eventId, null)
  if (relation && relation.user_status === 'favorite') {
    await repositories.userEvents.unfavorite(eventId, { category_id: null })
    return { favorite: false, relation: null }
  }

  const created = await repositories.userEvents.favorite(eventId, { category_id: null })
  return { favorite: true, relation: created }
}

/**
 * 设置用户参赛状态（必须指定比赛项目，避免与赛事级收藏互相覆盖）。
 *
 * @param {object} repositories Repository 集合
 * @param {object} input
 * @param {string} input.eventId 赛事 ID
 * @param {string} input.categoryId 项目 ID
 * @param {string} input.userStatus 参赛状态（registered / selected / not_selected / completed）
 * @returns {Promise<object>} 关系记录
 */
export async function setParticipationStatus(repositories, { eventId, categoryId, userStatus }) {
  const allowed = PARTICIPATION_OPTIONS.map((option) => option.value)
  if (!allowed.includes(userStatus)) {
    throw new DatabaseValidationError(`不支持的参赛状态：${userStatus}`, { field: 'user_status' })
  }
  if (typeof categoryId !== 'string' || categoryId.length === 0) {
    throw new DatabaseValidationError('请先选择参赛项目，再设置参赛状态', { field: 'category_id' })
  }

  const registered = userStatus === 'registered'
  return repositories.userEvents.setStatus({
    event_id: eventId,
    category_id: categoryId,
    user_status: userStatus,
    registration_time: registered ? nowIso() : undefined
  })
}

/**
 * 读取筛选面板可选城市：数据库真实存在 + 内置广东城市合并，保证选项不会全部落空。
 *
 * @param {object} repositories Repository 集合
 * @returns {Promise<Array<{value: string, label: string}>>} 城市选项
 */
export async function loadCityOptions(repositories) {
  const stored = await repositories.events.listCities({ province: DEFAULT_PROVINCE })
  const merged = new Set(GUANGDONG_CITIES)
  stored.forEach((city) => merged.add(city))
  return [{ value: 'all', label: '全部城市' }].concat(
    Array.from(merged)
      .filter((city) => typeof city === 'string' && city.length > 0)
      .map((city) => ({ value: city, label: city }))
  )
}

/**
 * 生成打开官方报名链接的地址（空值时返回空串，不拼接任何虚构地址）。
 *
 * @param {object} event 赛事
 * @returns {string} 可打开的 URL
 */
export function resolveRegistrationUrl(event) {
  const url = event && typeof event.registration_url === 'string' ? event.registration_url.trim() : ''
  if (url.length === 0) {
    return ''
  }
  if (!/^https?:\/\//i.test(url)) {
    return ''
  }
  return url
}

/**
 * 页面错误文案。
 *
 * @param {*} error 错误对象
 * @param {string} [fallback] 兜底文案
 * @returns {string}
 */
export function describeEventError(error, fallback = '加载失败，请稍后重试') {
  if (error && typeof error.message === 'string' && error.message.length > 0) {
    return error.message
  }
  return fallback
}

/**
 * 格式化日期文本（同日只显示一天）。
 *
 * @param {string} startDate 开始日期
 * @param {string} [endDate] 结束日期
 * @returns {string}
 */
export function formatDateText(startDate, endDate) {
  if (!endDate || endDate === startDate) {
    return startDate
  }
  return `${startDate} ~ ${endDate}`
}

/**
 * 格式化距离。
 *
 * @param {number} km 距离
 * @returns {string}
 */
export function formatDistance(km) {
  if (typeof km !== 'number' || Number.isNaN(km)) {
    return '暂无信息'
  }
  // 保留 4 位小数后再去掉多余的 0，保证 21.0975 不被截成 21.098
  const rounded = Math.round(km * 10000) / 10000
  return `${String(rounded).replace(/\.?0+$/, '')} km`
}

/**
 * 格式化报名费用。
 *
 * @param {number|null|undefined} fee 费用
 * @returns {string}
 */
export function formatFee(fee) {
  if (typeof fee !== 'number' || Number.isNaN(fee)) {
    return '暂无信息'
  }
  return `¥${fee}`
}

/**
 * 格式化参赛名额。
 *
 * @param {number|null|undefined} limit 名额
 * @returns {string}
 */
export function formatLimit(limit) {
  if (typeof limit !== 'number' || Number.isNaN(limit)) {
    return '暂无信息'
  }
  return `${limit} 人`
}

/**
 * 格式化报名时间区间。
 *
 * @param {string|null} start 开始时间
 * @param {string|null} end 结束时间
 * @returns {string}
 */
export function formatRegistrationPeriod(start, end) {
  if (!start && !end) {
    return '暂无信息'
  }
  if (start && end) {
    return `${formatDateTimeText(start)} ~ ${formatDateTimeText(end)}`
  }
  return start ? `${formatDateTimeText(start)} 起` : `截止 ${formatDateTimeText(end)}`
}

/**
 * 汇总项目报名状态（列表卡片上的一句话）。
 *
 * @param {Array<object>} categories 项目列表
 * @returns {string}
 */
export function summarizeRegistration(categories) {
  if (!Array.isArray(categories) || categories.length === 0) {
    return '暂无报名信息'
  }
  const statuses = categories.map((category) => category.registration_status).filter(Boolean)
  if (statuses.includes('open')) {
    return '报名中'
  }
  if (statuses.includes('draw_pending')) {
    return '报名信息待确认'
  }
  if (statuses.length > 0 && statuses.every((status) => status === 'closed' || status === 'completed')) {
    return '报名已截止'
  }
  if (statuses.includes('not_started')) {
    return '报名尚未开始'
  }
  return '暂无报名信息'
}

/**
 * ISO 时间 → 本地可读文本（只保留到分钟）。
 *
 * @param {string} iso ISO 8601 UTC 时间
 * @returns {string}
 */
export function formatDateTimeText(iso) {
  if (typeof iso !== 'string' || iso.length < 10) {
    return '暂无信息'
  }
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) {
    return iso
  }
  const pad = (value) => String(value).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}

/**
 * 当前日期（本地时区，YYYY-MM-DD）。
 *
 * @param {Date} [date] 日期
 * @returns {string}
 */
export function formatDateOnly(date = new Date()) {
  const pad = (value) => String(value).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

/**
 * 当月最后一天（YYYY-MM-DD）。
 *
 * @param {string} date 任意一天（YYYY-MM-DD）
 * @returns {string}
 */
export function monthEnd(date) {
  const [year, month] = date.split('-').map((part) => Number(part))
  const lastDay = new Date(year, month, 0).getDate()
  return `${year}-${String(month).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`
}

function groupBy(rows, key) {
  const map = new Map()
  rows.forEach((row) => {
    const value = row[key]
    if (!map.has(value)) {
      map.set(value, [])
    }
    map.get(value).push(row)
  })
  return map
}

function relationKey(eventId, categoryId) {
  return `${eventId}::${categoryId || ''}`
}

function isFavorited(relationMap, eventId) {
  const relation = relationMap.get(relationKey(eventId, null))
  return Boolean(relation && relation.user_status === 'favorite')
}

function findParticipationStatus(relationMap, eventId) {
  for (const relation of relationMap.values()) {
    if (relation.event_id === eventId && relation.category_id && relation.user_status !== 'favorite') {
      return relation.user_status
    }
  }
  return null
}

export default {
  GUANGDONG_CITIES,
  DEFAULT_PROVINCE,
  DISTANCE_OPTIONS,
  REGISTRATION_STATUS_OPTIONS,
  DATE_PRESET_OPTIONS,
  PARTICIPATION_OPTIONS,
  resolveDateRange,
  buildEventQuery,
  hasActiveFilters,
  listEventCards,
  buildEventCard,
  buildCategoryView,
  loadEventDetail,
  toggleFavorite,
  setParticipationStatus,
  loadCityOptions,
  resolveRegistrationUrl,
  describeEventError
}
