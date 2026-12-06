/**
 * 首页数据聚合服务。
 *
 * 目标：首页需要的所有数据都在这里一次性组装好，页面只负责渲染，
 * 不在 Vue 组件里拼 SQL、不重复实现业务统计。
 *
 * 数据来源全部是本地 SQLite（通过 Repository），离线可用：
 * - 推荐赛事：本地赛事库中「今天及以后」的广东赛事，按开始日期升序；
 * - 城市入口：广东省 21 个地级市 + 数据中出现的其他城市，附带赛事数量；
 * - 个人统计：复用 services/running/stats-service.js 的 computeStats；
 * - 最近记录与跑马足迹：一次读取完赛记录后同时派生，避免重复查询。
 */
import { computeStats, toStatsViewModel } from '../running/stats-service.js'
import { formatDuration } from '../running/record-form.js'
import {
  GUANGDONG_CITIES,
  buildEventCard,
  formatDistance
} from '../events/event-service.js'

/** 首页各区块的条数与扫描上限。 */
export const HOME_LIMITS = Object.freeze({
  recommended: 3,
  recentRecords: 3,
  footprintCities: 6,
  scanEvents: 200,
  scanRecords: 200
})

/** 单条记录在首页展示时的占位符。 */
export const HOME_PLACEHOLDER = '—'

/**
 * 生成今天的日期（YYYY-MM-DD）。
 *
 * @param {Date} [date]
 * @returns {string} 日期
 */
export function todayDateOnly(date = new Date()) {
  const year = date.getFullYear()
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

/**
 * 按城市汇总赛事数量，固定包含广东省 21 个地级市（便于首页网格稳定展示）。
 *
 * @param {Array<object>} events 赛事行
 * @param {object} [options]
 * @param {string[]} [options.cities] 固定城市顺序
 * @returns {Array<{city: string, count: number}>} 城市入口
 */
export function buildCityEntries(events = [], { cities = GUANGDONG_CITIES } = {}) {
  const counts = new Map(cities.map((city) => [city, 0]))
  const extras = new Map()
  for (const event of events) {
    const city = typeof event.city === 'string' ? event.city.trim() : ''
    if (!city) {
      continue
    }
    if (counts.has(city)) {
      counts.set(city, counts.get(city) + 1)
    } else {
      extras.set(city, (extras.get(city) || 0) + 1)
    }
  }
  const entries = [...counts].map(([city, count]) => ({ city, count }))
  for (const [city, count] of extras) {
    entries.push({ city, count })
  }
  return entries
}

/**
 * 从完赛记录派生跑马足迹（按参赛次数倒序，次数相同按城市名排序）。
 *
 * @param {Array<object>} records 完赛记录
 * @param {object} [options]
 * @param {number} [options.limit] 最多返回几个城市
 * @returns {{cities: Array<{city: string, count: number}>, totalCities: number, totalRecords: number}}
 */
export function buildFootprint(records = [], { limit = HOME_LIMITS.footprintCities } = {}) {
  const counts = new Map()
  for (const record of records) {
    const city = typeof record.city === 'string' ? record.city.trim() : ''
    if (!city) {
      continue
    }
    counts.set(city, (counts.get(city) || 0) + 1)
  }
  const all = [...counts]
    .map(([city, count]) => ({ city, count }))
    .sort((left, right) => right.count - left.count || left.city.localeCompare(right.city, 'zh-Hans-CN'))
  return {
    cities: all.slice(0, limit),
    totalCities: all.length,
    totalRecords: records.length
  }
}

/**
 * 把一条完赛记录转成首页展示模型。
 *
 * @param {object} record 完赛记录行
 * @returns {object} 展示模型
 */
export function buildHomeRecord(record = {}) {
  const seconds = record.finish_time_seconds
  return {
    id: record.id,
    eventName: record.event_name || '未命名赛事',
    dateText: record.race_date || HOME_PLACEHOLDER,
    projectName: record.project_name || '',
    city: record.city || '',
    distanceText:
      record.distance_km === null || record.distance_km === undefined
        ? HOME_PLACEHOLDER
        : formatDistance(record.distance_km),
    timeText: Number.isFinite(Number(seconds)) && Number(seconds) > 0 ? formatDuration(Number(seconds)) : HOME_PLACEHOLDER
  }
}

/**
 * 批量把赛事行组装成卡片（项目标签、收藏状态一次带出来）。
 *
 * @param {object} repositories Repository 集合
 * @param {Array<object>} eventRows 赛事行
 * @param {object} [options]
 * @param {Set<string>} [options.favoriteIds] 已收藏赛事 id
 * @param {number} [options.limit] 最多返回条数
 * @returns {Promise<Array<object>>} 赛事卡片
 */
export async function buildRecommendedCards(repositories, eventRows = [], { favoriteIds = new Set(), limit = HOME_LIMITS.recommended } = {}) {
  const rows = eventRows.slice(0, limit)
  if (rows.length === 0) {
    return []
  }
  const categories = await repositories.raceCategories.findByEvents(rows.map((row) => row.id))
  const categoriesByEvent = new Map()
  for (const category of categories) {
    if (!categoriesByEvent.has(category.event_id)) {
      categoriesByEvent.set(category.event_id, [])
    }
    categoriesByEvent.get(category.event_id).push(category)
  }
  return rows.map((row) =>
    buildEventCard(row, {
      categories: categoriesByEvent.get(row.id) || [],
      favorite: favoriteIds.has(row.id)
    })
  )
}

/**
 * 读取首页所需的全部数据。
 *
 * 只发起三次数据访问：未来赛事、完赛记录、统计聚合；页面不再重复查询。
 *
 * @param {object} params
 * @param {object} params.repositories Repository 集合
 * @param {string} [params.today] 今天（YYYY-MM-DD），便于测试注入
 * @param {string|null} [params.year] 统计年份，null 表示全部
 * @returns {Promise<object>} 首页数据
 */
export async function loadHomeData({ repositories, today = todayDateOnly(), year = null } = {}) {
  if (!repositories) {
    throw new Error('loadHomeData 需要 repositories')
  }

  const [eventRows, records, stats] = await Promise.all([
    repositories.events.searchEvents({ startDateFrom: today, limit: HOME_LIMITS.scanEvents }),
    repositories.raceRecords.listRecords({ limit: HOME_LIMITS.scanRecords }),
    computeStats({ repositories, year })
  ])

  const favoriteIds = new Set()
  if (eventRows.length > 0) {
    const favoriteRelations = await repositories.userEvents.findByStatus('favorite', { limit: HOME_LIMITS.scanEvents })
    for (const relation of favoriteRelations) {
      favoriteIds.add(relation.event_id)
    }
  }

  const recommended = await buildRecommendedCards(repositories, eventRows, { favoriteIds })
  const footprint = buildFootprint(records)

  return {
    today,
    recommended,
    recommendedTotal: eventRows.length,
    cityEntries: buildCityEntries(eventRows),
    stats,
    statsView: toStatsViewModel(stats),
    recentRecords: records.slice(0, HOME_LIMITS.recentRecords).map(buildHomeRecord),
    footprint,
    hasRecords: Number(stats.totalRuns) > 0,
    hasEvents: eventRows.length > 0
  }
}
