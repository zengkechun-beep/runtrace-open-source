/**
 * 足迹页展示服务：纯函数，不依赖数据库。
 *
 * 设计要点：
 * 1. 个人最佳只按「有效成绩 + 距离落在全马/半马区间」判定，与统计页口径一致；
 * 2. 完赛记录按年份分组，年份降序，年内保持传入顺序（调用方已按日期倒序）；
 * 3. 距离展示与统计页一致地保留一位小数，整数时不补 `.0`。
 */

import { HALF_RANGE, MARATHON_RANGE } from './record-form.js'

function withinRange(distance, range) {
  return Number.isFinite(distance) && distance >= range.min && distance <= range.max
}

function secondsOf(record) {
  const seconds = Number(record && record.finish_time_seconds)
  return Number.isFinite(seconds) && seconds > 0 ? seconds : null
}

/**
 * 找出当前记录里的半马/全马个人最佳。
 *
 * @param {Array<object>} records 完赛记录
 * @returns {{halfId: string, fullId: string, halfSeconds: number|null, fullSeconds: number|null}}
 */
export function pickPersonalBests(records) {
  let half = null
  let full = null
  for (const record of Array.isArray(records) ? records : []) {
    if (!record || !record.id) {
      continue
    }
    const seconds = secondsOf(record)
    if (seconds === null) {
      continue
    }
    const distance = Number(record.distance_km)
    if (withinRange(distance, HALF_RANGE)) {
      if (!half || seconds < half.seconds) {
        half = { id: record.id, seconds }
      }
    } else if (withinRange(distance, MARATHON_RANGE)) {
      if (!full || seconds < full.seconds) {
        full = { id: record.id, seconds }
      }
    }
  }
  return {
    halfId: half ? half.id : '',
    fullId: full ? full.id : '',
    halfSeconds: half ? half.seconds : null,
    fullSeconds: full ? full.seconds : null
  }
}

/**
 * 把完赛记录按年份分组（年份降序，组内保持传入顺序）。
 *
 * @param {Array<object>} records 完赛记录（建议按日期倒序传入）
 * @returns {Array<{year: string, runs: number, distanceKm: number, distanceText: string, records: Array<object>}>}
 */
export function groupRecordsByYear(records) {
  const groups = new Map()
  for (const record of Array.isArray(records) ? records : []) {
    if (!record || !record.id) {
      continue
    }
    const date = typeof record.race_date === 'string' ? record.race_date : ''
    const year = date.slice(0, 4)
    if (!/^\d{4}$/.test(year)) {
      continue
    }
    if (!groups.has(year)) {
      groups.set(year, { year, records: [], distanceKm: 0 })
    }
    const group = groups.get(year)
    group.records.push(record)
    group.distanceKm += Number(record.distance_km) || 0
  }

  return Array.from(groups.values())
    .sort((a, b) => b.year.localeCompare(a.year))
    .map((group) => {
      const distanceKm = Math.round(group.distanceKm * 10) / 10
      return {
        year: group.year,
        runs: group.records.length,
        distanceKm,
        distanceText: `${distanceKm}`,
        records: group.records
      }
    })
}

export default {
  pickPersonalBests,
  groupRecordsByYear
}
