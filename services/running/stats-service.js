/**
 * 个人跑马统计（全部来自真实 race_records，默认排除软删除记录）。
 *
 * 页面只负责展示，计算与取数都在这里完成，方便用真实 SQLite 测试。
 */

import { formatDistance, formatDuration, MARATHON_RANGE, HALF_RANGE } from './record-form.js'

/**
 * 汇总个人跑马统计。
 *
 * @param {object} options
 * @param {object} options.repositories createRepositories 返回的集合
 * @param {string|number|null} [options.year] 年度统计的年份；为空时取最近一个有成绩的年份
 * @returns {Promise<object>} 统计结果
 */
export async function computeStats({ repositories, year = null } = {}) {
  const { raceRecords } = repositories

  const [
    totalRuns,
    totalDistanceKilometers,
    cityCount,
    marathonCount,
    halfCount,
    bestMarathon,
    bestHalf,
    years
  ] = await Promise.all([
    raceRecords.countRuns(),
    raceRecords.totalDistance(),
    raceRecords.countCities(),
    raceRecords.countMarathon(),
    raceRecords.countHalfMarathon(),
    raceRecords.findBestMarathon(),
    raceRecords.findBestHalfMarathon(),
    raceRecords.listYears()
  ])

  const selectedYear = pickDefaultYear(years, year)
  let yearRuns = 0
  let yearDistanceKilometers = 0

  if (selectedYear !== null) {
    ;[yearRuns, yearDistanceKilometers] = await Promise.all([
      raceRecords.countRunsInYear(selectedYear),
      raceRecords.totalDistanceInYear(selectedYear)
    ])
  }

  return {
    totalRuns,
    totalDistanceKilometers,
    cityCount,
    marathonCount,
    halfCount,
    bestMarathon,
    bestHalf,
    years,
    year: selectedYear,
    yearRuns,
    yearDistanceKilometers
  }
}

/**
 * 选出年度统计使用的年份。
 * @param {number[]} years 有成绩的年份（降序）
 * @param {string|number|null} preferred 用户选择的年份
 * @returns {number|null} 年份
 */
export function pickDefaultYear(years, preferred = null) {
  if (preferred !== null && preferred !== undefined && preferred !== '') {
    const value = Number(preferred)
    return Number.isFinite(value) ? value : null
  }
  return Array.isArray(years) && years.length > 0 ? years[0] : null
}

/**
 * 距离展示：保留一位小数，整数不带小数点。
 * @param {number} kilometers 公里数
 * @returns {string} 例如 63.3 / 42
 */
export function formatStatDistance(kilometers) {
  const value = Number(kilometers)
  if (!Number.isFinite(value)) {
    return '0'
  }
  const rounded = Math.round(value * 10) / 10
  return formatDistance(rounded) || '0'
}

/**
 * 最佳成绩展示文本。
 * @param {object|null} record 成绩
 * @returns {string} 例如 03:45:20；没有成绩时返回空字符串
 */
export function formatBestTime(record) {
  if (!record || record.finish_time_seconds === null || record.finish_time_seconds === undefined) {
    return ''
  }
  return formatDuration(record.finish_time_seconds)
}

/**
 * 为页面准备统计卡片数据（纯格式化，不访问数据库）。
 * @param {object} stats computeStats 的结果
 * @returns {object} 展示用数据
 */
export function toStatsViewModel(stats) {
  return {
    totalRuns: String(stats.totalRuns),
    totalDistance: formatStatDistance(stats.totalDistanceKilometers),
    cityCount: String(stats.cityCount),
    marathonCount: String(stats.marathonCount),
    halfCount: String(stats.halfCount),
    bestMarathon: formatBestTime(stats.bestMarathon),
    bestHalf: formatBestTime(stats.bestHalf),
    bestMarathonMeta: stats.bestMarathon
      ? `${stats.bestMarathon.event_name} · ${stats.bestMarathon.race_date}`
      : '',
    bestHalfMeta: stats.bestHalf
      ? `${stats.bestHalf.event_name} · ${stats.bestHalf.race_date}`
      : '',
    year: stats.year,
    yearRuns: String(stats.yearRuns),
    yearDistance: formatStatDistance(stats.yearDistanceKilometers)
  }
}

export { MARATHON_RANGE, HALF_RANGE }
