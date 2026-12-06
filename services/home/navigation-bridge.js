/**
 * 首页与其它 tab 页之间的轻量跳转参数桥。
 *
 * tabBar 页面之间的切换要用 uni.switchTab，而 switchTab 不支持带查询参数，
 * 所以这里用一个内存中的「待处理条件」把首页的搜索词 / 城市传给赛事中心，
 * 赛事中心在 onShow 里消费一次即清空（不写数据库、不污染全局变量）。
 */

let pendingEventQuery = null

/**
 * 登记待处理的赛事查询条件。
 *
 * @param {object} query 条件（city / keyword）
 * @returns {void}
 */
export function setPendingEventQuery(query = {}) {
  const city = typeof query.city === 'string' ? query.city.trim() : ''
  const keyword = typeof query.keyword === 'string' ? query.keyword.trim() : ''
  if (!city && !keyword) {
    pendingEventQuery = null
    return
  }
  pendingEventQuery = {
    city: city || '',
    keyword: keyword || '',
    createdAt: Date.now()
  }
}

/**
 * 取出并清空待处理的赛事查询条件。
 *
 * @returns {{city: string, keyword: string, createdAt: number} | null} 条件
 */
export function consumePendingEventQuery() {
  const query = pendingEventQuery
  pendingEventQuery = null
  return query
}

/**
 * 仅用于测试：清空未消费的条件。
 *
 * @returns {void}
 */
export function resetPendingEventQuery() {
  pendingEventQuery = null
}

/**
 * 把一个待处理条件应用到赛事中心的筛选表单。
 *
 * 首页跳转视为一次全新筛选：先把其它条件恢复成「全部」，
 * 避免上一次遗留的关键词把本次的城市结果过滤成空列表；
 * 未知城市会被追加到城市选项里。
 *
 * 注意：赛事中心用字符串 `'all'` 作为「全部」哨兵值（与
 * `DISTANCE_OPTIONS` / `REGISTRATION_STATUS_OPTIONS` / `DATE_PRESET_OPTIONS`
 * 以及 `hasActiveFilters()` 保持一致），这里不能重置成空字符串，
 * 否则「全部」会被误判为已选筛选条件。
 *
 * @param {object} form 赛事中心筛选表单（就地修改）
 * @param {{city?: string, keyword?: string} | null} pending 待处理条件
 * @param {Array<{value: string, label: string}>} cities 城市选项
 * @returns {Array<{value: string, label: string}>} 可能追加过城市的新数组
 */
export function applyPendingFilters(form, pending, cities) {
  if (!pending) {
    return cities
  }
  form.keyword = pending.keyword || ''
  form.city = 'all'
  form.distance = 'all'
  form.datePreset = 'upcoming'
  form.dateFrom = ''
  form.dateTo = ''
  form.registrationStatus = 'all'

  if (pending.city) {
    const known = cities.some((city) => city.value === pending.city || city.label === pending.city)
    if (!known) {
      cities = cities.concat([{ value: pending.city, label: pending.city }])
    }
    form.city = pending.city
  }
  return cities
}
