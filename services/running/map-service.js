/**
 * 跑马足迹数据服务（第十二阶段）。
 *
 * 数据口径（任务书要求）：
 * 1. 只统计「有效完赛记录」（race_records，默认排除软删除），收藏 / 报名关系不参与。
 * 2. 省份优先取成绩快照，快照为空且赛事仍存在时回落到 events.province（在 Repository 的 SQL 内完成）。
 * 3. 地区名称统一经 region-names 归一化后再聚合，避免 `Zhuhai` 与 `珠海` 被算成两个城市。
 * 4. 无法识别省份 / 城市的记录单独统计为「未归类」，绝不猜测归入广东或其他省份。
 * 5. 中国视图统计全部省份；广东视图只统计广东省内的完赛记录。
 */

import { DatabaseValidationError } from '../../db/utils/errors.js'
import {
  GUANGDONG_CITIES,
  MUNICIPALITIES,
  cityAliases,
  normalizeCity,
  normalizeProvince,
  provinceAliases
} from './region-names.js'

/** 地图视图范围 */
export const MAP_SCOPES = Object.freeze({
  CHINA: 'china',
  GUANGDONG: 'guangdong'
})

/** 未归类展示名 */
export const UNCLASSIFIED_NAME = '未归类'

/** 广东视图固定使用的省份标准名 */
const GUANGDONG = '广东'

function toCount(value) {
  const count = Number(value)
  return Number.isFinite(count) && count > 0 ? count : 0
}

function latestDate(a, b) {
  if (!a) {
    return b || null
  }
  if (!b) {
    return a
  }
  return a >= b ? a : b
}

function emptyRegion(name, province, city) {
  return {
    name,
    province,
    city,
    count: 0,
    latestRaceDate: null
  }
}

/**
 * 加载跑马地图数据。
 *
 * @param {object} options
 * @param {object} options.repositories `createRepositories()` 的返回值
 * @param {'china'|'guangdong'} [options.scope] 视图范围
 * @returns {Promise<object>} 地图数据
 */
export async function loadMapData({ repositories, scope = MAP_SCOPES.CHINA } = {}) {
  if (!repositories || !repositories.raceRecords) {
    throw new DatabaseValidationError('需要 repositories.raceRecords 才能加载跑马地图', {
      field: 'repositories'
    })
  }
  const resolvedScope = scope === MAP_SCOPES.GUANGDONG ? MAP_SCOPES.GUANGDONG : MAP_SCOPES.CHINA
  const records = repositories.raceRecords

  const allRuns = toCount(await records.countRuns())
  const provinceRows = await records.countByProvince()

  // 省份聚合：归一化后合并（例如 广东省 / Guangdong 合并为 广东）。
  const provinceMap = new Map()
  let classifiedRuns = 0
  for (const row of provinceRows) {
    const name = normalizeProvince(row.province)
    if (!name) {
      continue
    }
    const count = toCount(row.count)
    classifiedRuns += count
    const current = provinceMap.get(name) || emptyRegion(name, name, '')
    current.count += count
    current.latestRaceDate = latestDate(current.latestRaceDate, row.latest_race_date || null)
    provinceMap.set(name, current)
  }
  // 省份无法识别的记录：两个视图都列为「未归类」，但绝不猜测归入广东。
  const unclassifiedCount = Math.max(0, allRuns - classifiedRuns)
  const guangdongRuns = provinceMap.has(GUANGDONG) ? provinceMap.get(GUANGDONG).count : 0
  const totalRuns = resolvedScope === MAP_SCOPES.GUANGDONG ? guangdongRuns : allRuns

  const cityRows =
    resolvedScope === MAP_SCOPES.GUANGDONG
      ? await records.countByCity({ provinceIn: provinceAliases(GUANGDONG) })
      : await records.countByCity()

  // 城市聚合：先归一化，再按所属省份归位。
  // 注意：省份不可识别时不做「按城市名倒推省份」的猜测，否则会把未归类记录
  // 错误地并进广东（例如 city=Zhuhai、province 为空的历史成绩）。
  const cityMap = new Map()
  for (const row of cityRows) {
    const city = normalizeCity(row.city)
    const province = normalizeProvince(row.province)
    if (!city || !province) {
      continue
    }
    if (resolvedScope === MAP_SCOPES.GUANGDONG && province !== GUANGDONG) {
      continue
    }
    const key = `${province}|${city}`
    const current = cityMap.get(key) || emptyRegion(city, province, city)
    current.count += toCount(row.count)
    current.latestRaceDate = latestDate(current.latestRaceDate, row.latest_race_date || null)
    cityMap.set(key, current)
  }

  let regions
  let cityCount
  let provinceCount

  if (resolvedScope === MAP_SCOPES.GUANGDONG) {
    // 广东视图：固定展示 21 个地级市（含 0 场），便于用户看到「还没跑过哪些城市」。
    const cityByName = new Map()
    for (const region of cityMap.values()) {
      if (region.province === GUANGDONG) {
        cityByName.set(region.city, region)
      }
    }
    regions = GUANGDONG_CITIES.map((city) => cityByName.get(city) || emptyRegion(city, GUANGDONG, city))
    regions.sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'zh-Hans-CN'))
    cityCount = regions.filter((region) => region.count > 0).length
    provinceCount = cityCount > 0 ? 1 : 0
  } else {
    // 中国视图：省份为主层级，城市作为下钻数据。
    for (const city of cityMap.values()) {
      const province = provinceMap.get(city.province)
      if (!province) {
        continue
      }
      if (!province.cities) {
        province.cities = []
      }
      province.cities.push(city)
    }
    regions = Array.from(provinceMap.values())
    for (const region of regions) {
      region.cities = (region.cities || []).sort(
        (a, b) => b.count - a.count || a.name.localeCompare(b.name, 'zh-Hans-CN')
      )
      region.cityCount = region.cities.length
    }
    regions.sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'zh-Hans-CN'))
    provinceCount = regions.length
    cityCount = new Set(regions.flatMap((region) => region.cities.map((city) => `${city.province}|${city.city}`))).size
  }

  const maxCount = regions.reduce((max, region) => Math.max(max, region.count), 0)

  return {
    scope: resolvedScope,
    totalRuns,
    provinceCount,
    cityCount,
    unclassifiedCount,
    unknownCityCount: countUnknownCity(
      provinceRows,
      cityRows,
      resolvedScope === MAP_SCOPES.GUANGDONG ? GUANGDONG : null
    ),
    regions,
    maxCount,
    hasData: totalRuns > 0,
    guangdongCityCount: GUANGDONG_CITIES.length,
    municipalities: MUNICIPALITIES.length
  }
}

/**
 * 统计「省份可识别、但城市无法识别」的完赛次数。
 *
 * 只在需要时计算：用省份总次数减去该省份下已归属城市的次数。
 * @param {Array<object>} provinceRows 省份聚合行
 * @param {Array<object>} cityRows 城市聚合行
 * @param {string|null} [onlyProvince] 只统计该省份（null 表示全部）
 * @returns {number} 次数
 */
function countUnknownCity(provinceRows, cityRows, onlyProvince = null) {
  const provinceTotals = new Map()
  for (const row of provinceRows) {
    const name = normalizeProvince(row.province)
    if (!name) {
      continue
    }
    provinceTotals.set(name, (provinceTotals.get(name) || 0) + toCount(row.count))
  }
  const cityTotals = new Map()
  for (const row of cityRows) {
    const city = normalizeCity(row.city)
    const province = normalizeProvince(row.province)
    if (!city || !province) {
      continue
    }
    cityTotals.set(province, (cityTotals.get(province) || 0) + toCount(row.count))
  }
  let unknown = 0
  for (const [province, total] of provinceTotals.entries()) {
    if (onlyProvince && province !== onlyProvince) {
      continue
    }
    const known = cityTotals.get(province) || 0
    unknown += Math.max(0, total - known)
  }
  return unknown
}

/**
 * 计算地区在色阶中的等级（0 = 无记录，1..4 递增）。
 * @param {number} count 参赛次数
 * @param {number} maxCount 最大次数
 * @returns {number} 等级
 */
export function colorLevel(count, maxCount) {
  const value = toCount(count)
  const max = toCount(maxCount)
  if (value <= 0 || max <= 0) {
    return 0
  }
  return Math.min(4, Math.max(1, Math.ceil((value / max) * 4)))
}

/**
 * 格式化最近参赛日期。
 * @param {string|null} date YYYY-MM-DD
 * @returns {string} 展示文本
 */
export function formatLatestRaceDate(date) {
  if (!date) {
    return '暂无记录'
  }
  return String(date).slice(0, 10)
}

/**
 * 为完赛记录列表生成地区筛选参数（供 record-list 使用）。
 * @param {object} region 地区对象
 * @returns {{provinceIn: string[], cityIn: string[]}} 筛选别名
 */
export function buildRegionFilter(region) {
  const province = region && region.province ? region.province : ''
  const city = region && region.city ? region.city : ''
  return {
    provinceIn: province ? provinceAliases(province) : [],
    cityIn: city ? cityAliases(city) : []
  }
}
