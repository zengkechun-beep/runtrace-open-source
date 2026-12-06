/**
 * 电子奖牌的视觉规范（纯函数，不访问数据库、不依赖第三方库）。
 *
 * 设计约束：
 * 1. 首版统一模板：圆形奖牌，跑迹蓝绿为主色、橙色为辅助色；
 * 2. 不同赛事靠「项目配色 + 城市地标字符 + 奖牌编号 + 文字」区分；
 * 3. 不使用任何赛事 Logo、官方奖牌图片或商业素材，城市元素只用通用字符；
 * 4. 所有文字都经过长度裁剪，页面再用单行省略兜底，保证长赛事名不溢出、奖牌之间不互相覆盖。
 *
 * 奖牌展示字段（赛事名称 / 日期 / 项目 / 成绩 / 城市）全部由完赛记录实时派生，
 * 本模块不保存任何成绩副本，奖牌表只保存模板与照片路径等设计信息。
 */

/** 奖牌模板标识（写入 medals.design_template / design_version） */
export const MEDAL_TEMPLATE = Object.freeze({
  name: 'runtrace-classic-circle',
  version: 1,
  shape: 'circle'
})

/** 奖牌文字最大长度（超出用省略号裁剪，避免长名称溢出卡片） */
export const MEDAL_TEXT_LIMITS = Object.freeze({
  eventName: 16,
  projectName: 10,
  cityName: 8,
  code: 16
})

/** 项目配色（主色渐变 + 辅助色），键为项目档位 */
export const MEDAL_PROFILES = Object.freeze({
  marathon: Object.freeze({
    key: 'marathon',
    label: '全程马拉松',
    from: '#8A6A34',
    to: '#C9A666',
    accent: '#B08A4A'
  }),
  half_marathon: Object.freeze({
    key: 'half_marathon',
    label: '半程马拉松',
    from: '#946B35',
    to: '#C8A96B',
    accent: '#B08A4A'
  }),
  ten_k: Object.freeze({
    key: 'ten_k',
    label: '十公里',
    from: '#5E7466',
    to: '#9FB8A8',
    accent: '#B08A4A'
  }),
  five_k: Object.freeze({
    key: 'five_k',
    label: '五公里',
    from: '#3F5C57',
    to: '#8FA8A2',
    accent: '#B08A4A'
  }),
  other: Object.freeze({
    key: 'other',
    label: '其他项目',
    from: '#4B5553',
    to: '#98A29D',
    accent: '#B08A4A'
  })
})

/** 距离档位（公里），与成绩统计口径保持一致 */
const DISTANCE_BANDS = Object.freeze([
  ['marathon', 42, 43],
  ['half_marathon', 21, 22],
  ['ten_k', 9.5, 10.5],
  ['five_k', 4.5, 5.5]
])

/**
 * 城市通用视觉元素（单字符，避免任何赛事或商业素材）。
 * 未收录的城市统一使用「城」。
 */
export const CITY_MOTIFS = Object.freeze({
  广州: Object.freeze({ glyph: '塔', label: '城市塔影' }),
  深圳: Object.freeze({ glyph: '海', label: '海岸线' }),
  珠海: Object.freeze({ glyph: '海', label: '海岸线' }),
  汕头: Object.freeze({ glyph: '港', label: '港湾' }),
  佛山: Object.freeze({ glyph: '山', label: '山形' }),
  韶关: Object.freeze({ glyph: '山', label: '山形' }),
  湛江: Object.freeze({ glyph: '港', label: '港湾' }),
  肇庆: Object.freeze({ glyph: '湖', label: '湖光' }),
  江门: Object.freeze({ glyph: '桥', label: '桥梁' }),
  茂名: Object.freeze({ glyph: '海', label: '海岸线' }),
  惠州: Object.freeze({ glyph: '湖', label: '湖光' }),
  梅州: Object.freeze({ glyph: '山', label: '山形' }),
  汕尾: Object.freeze({ glyph: '海', label: '海岸线' }),
  河源: Object.freeze({ glyph: '江', label: '江河' }),
  阳江: Object.freeze({ glyph: '海', label: '海岸线' }),
  清远: Object.freeze({ glyph: '山', label: '山形' }),
  东莞: Object.freeze({ glyph: '园', label: '城市绿廊' }),
  中山: Object.freeze({ glyph: '园', label: '城市绿廊' }),
  潮州: Object.freeze({ glyph: '桥', label: '桥梁' }),
  揭阳: Object.freeze({ glyph: '桥', label: '桥梁' }),
  云浮: Object.freeze({ glyph: '山', label: '山形' }),
  北京: Object.freeze({ glyph: '城', label: '城楼剪影' }),
  上海: Object.freeze({ glyph: '江', label: '江畔' }),
  天津: Object.freeze({ glyph: '河', label: '河岸' }),
  重庆: Object.freeze({ glyph: '山', label: '山城' }),
  杭州: Object.freeze({ glyph: '湖', label: '湖光' }),
  南京: Object.freeze({ glyph: '桥', label: '桥梁' }),
  厦门: Object.freeze({ glyph: '海', label: '海岸线' }),
  成都: Object.freeze({ glyph: '园', label: '城市绿廊' }),
  武汉: Object.freeze({ glyph: '江', label: '江河' }),
  西安: Object.freeze({ glyph: '城', label: '城墙' })
})

/** 默认城市元素 */
export const DEFAULT_CITY_MOTIF = Object.freeze({ glyph: '城', label: '城市轮廓' })

/**
 * 按距离解析项目档位。
 * @param {*} distanceKilometers 距离（公里）
 * @returns {object} 项目配色档位
 */
export function resolveMedalProfile(distanceKilometers) {
  const distance = Number(distanceKilometers)
  if (Number.isFinite(distance)) {
    for (const [key, min, max] of DISTANCE_BANDS) {
      if (distance >= min && distance < max) {
        return MEDAL_PROFILES[key]
      }
    }
  }
  return MEDAL_PROFILES.other
}

/**
 * 解析城市视觉元素。
 * @param {string} [city] 城市名
 * @returns {{glyph: string, label: string}} 视觉元素
 */
export function resolveCityMotif(city) {
  const name = typeof city === 'string' ? city.trim() : ''
  if (name === '') {
    return DEFAULT_CITY_MOTIF
  }
  return CITY_MOTIFS[name] || DEFAULT_CITY_MOTIF
}

/**
 * 裁剪文字，超长用省略号收尾（同时保证不会因为超长而溢出奖牌）。
 * @param {*} value 原始值
 * @param {number} max 最大字符数
 * @returns {string} 裁剪后的文本
 */
export function clampMedalText(value, max) {
  const text = value === null || value === undefined ? '' : String(value).trim()
  const limit = Number.isInteger(max) && max > 0 ? max : MEDAL_TEXT_LIMITS.eventName
  if (text.length <= limit) {
    return text
  }
  return `${text.slice(0, Math.max(1, limit - 1))}…`
}

/**
 * 奖牌视觉编号：RT-年份-记录 ID 末 4 位（大写）。
 *
 * 完全由完赛记录派生，不写入数据库；同一条记录永远得到同一个编号，
 * 不同记录几乎不会重复，便于用户口头识别某枚奖牌。
 *
 * @param {object} record 完赛记录
 * @returns {string} 例如 RT-2026-9F3A
 */
export function buildMedalCode(record) {
  const raceDate = record && record.race_date ? String(record.race_date) : ''
  const year = /^\d{4}/.test(raceDate) ? raceDate.slice(0, 4) : '----'
  const id = record && record.id ? String(record.id).replace(/-/g, '') : ''
  const tail = id ? id.slice(-4).toUpperCase() : '0000'
  return `RT-${year}-${tail}`
}

/**
 * 取比赛日期所在年份。
 * @param {object} record 完赛记录
 * @returns {string} 例如 '2026'；无法识别时返回 ''
 */
export function resolveRaceYear(record) {
  const raceDate = record && record.race_date ? String(record.race_date) : ''
  return /^\d{4}/.test(raceDate) ? raceDate.slice(0, 4) : ''
}

/**
 * 编辑奖牌展示数据（赛事名称、日期、项目、成绩、城市全部来自完赛记录）。
 *
 * @param {object} record 完赛记录（race_records 行）
 * @param {object} [medal] 奖牌行（可为空，表示还没有奖牌记录）
 * @returns {object} 展示用奖牌数据
 */
export function buildMedalView(record = {}, medal = null) {
  const profile = resolveMedalProfile(record.distance_km)
  const motif = resolveCityMotif(record.city)
  const year = resolveRaceYear(record)
  const eventName = record.event_name === null || record.event_name === undefined ? '' : String(record.event_name)

  return {
    recordId: record.id || '',
    code: clampMedalCode(buildMedalCode(record)),
    templateName: MEDAL_TEMPLATE.name,
    templateVersion: MEDAL_TEMPLATE.version,
    shape: MEDAL_TEMPLATE.shape,
    palette: { from: profile.from, to: profile.to, accent: profile.accent },
    profileKey: profile.key,
    profileLabel: profile.label,
    motif: { glyph: motif.glyph, label: motif.label },
    eventName,
    eventNameShort: clampMedalText(eventName, MEDAL_TEXT_LIMITS.eventName),
    cityText: clampMedalText(record.city, MEDAL_TEXT_LIMITS.cityName),
    projectName: clampMedalText(record.project_name, MEDAL_TEXT_LIMITS.projectName),
    dateText: raceDateText(record.race_date),
    year,
    distanceKm: Number.isFinite(Number(record.distance_km)) ? Number(record.distance_km) : null,
    hasRealPhoto: Boolean(medal && medal.real_medal_photo_path),
    realMedalPhotoPath: medal && medal.real_medal_photo_path ? medal.real_medal_photo_path : '',
    medalId: medal && medal.id ? medal.id : '',
    generatedAt: medal && medal.generated_at ? medal.generated_at : ''
  }
}

/** 裁剪奖牌编号 */
function clampMedalCode(code) {
  return clampMedalText(code, MEDAL_TEXT_LIMITS.code)
}

/**
 * 日期展示（YYYY-MM-DD）；无法识别时返回原值。
 * @param {*} raceDate 比赛日期
 * @returns {string} 展示文本
 */
function raceDateText(raceDate) {
  const text = raceDate === null || raceDate === undefined ? '' : String(raceDate)
  return /^\d{4}-\d{2}-\d{2}$/.test(text) ? text : text.slice(0, 10)
}

export default {
  MEDAL_TEMPLATE,
  MEDAL_TEXT_LIMITS,
  MEDAL_PROFILES,
  CITY_MOTIFS,
  DEFAULT_CITY_MOTIF,
  resolveMedalProfile,
  resolveCityMotif,
  clampMedalText,
  buildMedalCode,
  resolveRaceYear,
  buildMedalView
}
