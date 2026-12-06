/**
 * 「我的」页面里的事件列表服务：我的收藏、我的报名/计划。
 *
 * 复用 events / race_categories / user_events 三个 Repository，
 * 一次批量取赛事与项目，避免逐条查询（不做 N+1）。
 */
import { USER_STATUS_LABELS, buildEventCard } from '../events/event-service.js'

/** 参与类状态（收藏单独一列存放，不算报名状态）。 */
export const PARTICIPATION_STATUSES = Object.freeze(['registered', 'selected', 'not_selected', 'completed'])

/** 每个列表的默认上限。 */
export const PROFILE_LIST_LIMIT = 100

/**
 * 批量取赛事行，过滤掉已软删除的赛事。
 *
 * @param {object} repositories Repository 集合
 * @param {string[]} eventIds 赛事 id
 * @returns {Promise<Map<string, object>>} id → 赛事行
 */
async function loadActiveEvents(repositories, eventIds) {
  const uniqueIds = [...new Set(eventIds.filter(Boolean))]
  if (uniqueIds.length === 0) {
    return new Map()
  }
  const rows = await repositories.events.findAll({ where: { id: uniqueIds }, limit: PROFILE_LIST_LIMIT })
  return new Map(rows.filter((row) => !row.deleted_at).map((row) => [row.id, row]))
}

/**
 * 按赛事分组项目。
 *
 * @param {Array<object>} categories 项目行
 * @returns {Map<string, Array<object>>} event_id → 项目列表
 */
function groupCategoriesByEvent(categories) {
  const grouped = new Map()
  for (const category of categories) {
    if (!grouped.has(category.event_id)) {
      grouped.set(category.event_id, [])
    }
    grouped.get(category.event_id).push(category)
  }
  return grouped
}

/**
 * 我的收藏赛事。
 *
 * @param {object} params
 * @param {object} params.repositories Repository 集合
 * @param {number} [params.limit] 上限
 * @returns {Promise<Array<object>>} 赛事卡片（按开始日期升序）
 */
export async function listFavoriteEvents({ repositories, limit = PROFILE_LIST_LIMIT } = {}) {
  const relations = await repositories.userEvents.findByStatus('favorite', { limit })
  const events = await loadActiveEvents(repositories, relations.map((relation) => relation.event_id))
  if (events.size === 0) {
    return []
  }
  const categories = await repositories.raceCategories.findByEvents([...events.keys()])
  const byEvent = groupCategoriesByEvent(categories)
  const cards = []
  for (const [eventId, event] of events) {
    cards.push({
      ...buildEventCard(event, { categories: byEvent.get(eventId) || [], favorite: true }),
      favoritedAt: (relations.find((relation) => relation.event_id === eventId) || {}).created_at || ''
    })
  }
  return cards.sort(compareByStartDate)
}

/**
 * 我的报名/计划：同一赛事可能有多条（不同项目），按赛事聚合展示。
 *
 * @param {object} params
 * @param {object} params.repositories Repository 集合
 * @param {number} [params.limit] 上限
 * @returns {Promise<Array<object>>} 赛事卡片，附带 plans 明细
 */
export async function listPlanEvents({ repositories, limit = PROFILE_LIST_LIMIT } = {}) {
  const relations = await repositories.userEvents.listPlans({ limit })
  const participation = relations.filter((relation) => PARTICIPATION_STATUSES.includes(relation.user_status))
  const events = await loadActiveEvents(repositories, participation.map((relation) => relation.event_id))
  if (events.size === 0) {
    return []
  }
  const categories = await repositories.raceCategories.findByEvents([...events.keys()])
  const categoryById = new Map(categories.map((category) => [category.id, category]))
  const byEvent = groupCategoriesByEvent(categories)
  const plansByEvent = new Map()
  for (const relation of participation) {
    if (!plansByEvent.has(relation.event_id)) {
      plansByEvent.set(relation.event_id, [])
    }
    plansByEvent.get(relation.event_id).push(relation)
  }

  const cards = []
  for (const [eventId, event] of events) {
    const plans = (plansByEvent.get(eventId) || []).map((relation) => {
      const category = relation.category_id ? categoryById.get(relation.category_id) : null
      return {
        relationId: relation.id,
        categoryId: relation.category_id || '',
        categoryName: category ? category.name : '未指定项目',
        status: relation.user_status,
        statusLabel: USER_STATUS_LABELS[relation.user_status] || relation.user_status,
        registrationTime: relation.registration_time || ''
      }
    })
    cards.push({
      ...buildEventCard(event, { categories: byEvent.get(eventId) || [] }),
      plans: plans.sort((left, right) => left.categoryName.localeCompare(right.categoryName, 'zh-Hans-CN')),
      planSummary: plans.map((plan) => `${plan.categoryName} · ${plan.statusLabel}`).join('；')
    })
  }
  return cards.sort(compareByStartDate)
}

/**
 * 统计某组状态对应「仍然存在（未被软删除）」的赛事数量。
 *
 * 与列表页保持一致：关系行仍指向已删除赛事时，不计入展示数量，
 * 否则会出现「我的收藏 4」但列表只有 3 条的口径不一致。
 *
 * @param {object} repositories Repository 集合
 * @param {string[]} statuses 状态
 * @param {number} [limit] 每个状态扫描上限
 * @returns {Promise<number>} 赛事数量
 */
async function countActiveEventsForStatuses(repositories, statuses, limit = PROFILE_LIST_LIMIT) {
  const eventIds = new Set()
  for (const status of statuses) {
    const relations = await repositories.userEvents.findByStatus(status, { limit })
    for (const relation of relations) {
      if (relation.event_id) {
        eventIds.add(relation.event_id)
      }
    }
  }
  if (eventIds.size === 0) {
    return 0
  }
  const active = await loadActiveEvents(repositories, [...eventIds])
  return active.size
}

/**
 * 我的收藏数量（按仍然存在的赛事计）。
 *
 * @param {object} repositories Repository 集合
 * @returns {Promise<number>} 数量
 */
export async function countFavoriteEvents(repositories) {
  return countActiveEventsForStatuses(repositories, ['favorite'])
}

/**
 * 我的报名/计划数量（按仍然存在的赛事计，同一赛事多个项目只算一场）。
 *
 * @param {object} repositories Repository 集合
 * @returns {Promise<number>} 数量
 */
export async function countPlanEvents(repositories) {
  return countActiveEventsForStatuses(repositories, PARTICIPATION_STATUSES)
}

/**
 * 赛事按开始日期升序（无日期排最后）。
 *
 * @param {object} left 左
 * @param {object} right 右
 * @returns {number} 比较结果
 */
function compareByStartDate(left, right) {
  const leftDate = left.startDate || '9999-12-31'
  const rightDate = right.startDate || '9999-12-31'
  if (leftDate === rightDate) {
    return String(left.name || '').localeCompare(String(right.name || ''), 'zh-Hans-CN')
  }
  return leftDate < rightDate ? -1 : 1
}
