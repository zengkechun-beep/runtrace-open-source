/**
 * 成绩分享卡（纯函数）：把一条完赛记录变成卡片字段与一段可直接粘贴的文案。
 *
 * 不碰 canvas、不读数据库：页面负责把字段画出来，复制按钮用 text。
 */

import { formatDistance, formatDuration } from '../running/record-form.js'
import { resolveMedalProfile } from '../running/medal-design.js'

/** 分享卡里最多展示几个指标（手机一屏放得下） */
export const SHARE_STAT_LIMIT = 3

/**
 * 城市/省份合并成一行，去掉重复。
 * @param {object} record
 * @returns {string}
 */
function placeOf(record) {
  const province = (record.province || '').trim()
  const city = (record.city || '').trim()
  if (!city) {
    return province
  }
  if (!province || province === city || province.startsWith(city) || city.startsWith(province)) {
    return city
  }
  return `${province} ${city}`
}

/**
 * 生成分享卡。
 *
 * @param {object} record 完赛记录行
 * @param {object} [options]
 * @param {Date} [options.now] 生成时间（只用于文案里的「第 N 次」等扩展位，目前不展示）
 * @returns {{headline:string, subtitle:string, place:string, stats:Array<{label:string,value:string}>,
 *            accent:string, badge:string, text:string, fallback:boolean}}
 */
export function buildShareCard(record, options = {}) {
  void options
  if (!record || !record.event_name) {
    return {
      headline: '还没有成绩可以分享',
      subtitle: '先记录一条完赛成绩吧',
      place: '',
      stats: [],
      accent: '#0866bc',
      badge: '',
      text: '',
      fallback: true
    }
  }

  const eventName = String(record.event_name).trim()
  const profile = resolveMedalProfile(record.distance_km)
  const distance = formatDistance(record.distance_km)
  const finish = formatDuration(record.finish_time_seconds)
  const net = formatDuration(record.net_time_seconds)
  const gun = formatDuration(record.gun_time_seconds)
  const place = placeOf(record)
  const projectName = (record.project_name || '').trim()

  const stats = []
  if (distance) {
    stats.push({ label: '距离', value: `${distance} km` })
  }
  if (finish) {
    stats.push({ label: '完赛成绩', value: finish })
  }
  if (finish && net && net !== finish) {
    stats.push({ label: '净计时', value: net })
  } else if (finish && gun && gun !== finish) {
    stats.push({ label: '枪声成绩', value: gun })
  }

  const headline = `${eventName} 完赛`
  const subtitleParts = []
  if (record.race_date) {
    subtitleParts.push(record.race_date)
  }
  if (projectName) {
    subtitleParts.push(projectName)
  }
  if (place) {
    subtitleParts.push(place)
  }

  const firstLine = distance && finish ? `我在${eventName}跑完了 ${distance} 公里，成绩 ${finish}。` : `我在${eventName}完赛了。`
  const secondLine = net && net !== finish ? `（净计时 ${net}）` : ''
  const thirdLine = subtitleParts.length > 0 ? `${subtitleParts.join(' · ')}` : ''
  const text = [firstLine + secondLine, thirdLine, `—— 来自跑迹 RunTrace`].filter(Boolean).join('\n')

  return {
    headline,
    subtitle: subtitleParts.join(' · '),
    place,
    stats: stats.slice(0, SHARE_STAT_LIMIT),
    accent: profile.from,
    badge: profile.label,
    text,
    fallback: false
  }
}
