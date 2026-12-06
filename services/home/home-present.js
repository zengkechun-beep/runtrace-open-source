/**
 * 首页 / 足迹页的纯展示换算。
 *
 * 只做字符串与日期计算，不访问数据库，便于单测覆盖边界。
 */

export const WEEKEND_NAMES = ['周日', '周一', '周二', '周三', '周四', '周五', '周六']

const MONTH_NAMES = [
  'JANUARY',
  'FEBRUARY',
  'MARCH',
  'APRIL',
  'MAY',
  'JUNE',
  'JULY',
  'AUGUST',
  'SEPTEMBER',
  'OCTOBER',
  'NOVEMBER',
  'DECEMBER'
]

const CITY_PINYIN = {
  广州: 'GUANGZHOU',
  佛山: 'FOSHAN',
  深圳: 'SHENZHEN',
  东莞: 'DONGGUAN',
  珠海: 'ZHUHAI',
  中山: 'ZHONGSHAN',
  惠州: 'HUIZHOU',
  江门: 'JIANGMEN',
  肇庆: 'ZHAOQING',
  汕头: 'SHANTOU',
  湛江: 'ZHANJIANG',
  清远: 'QINGYUAN',
  韶关: 'SHAOGUAN',
  梅州: 'MEIZHOU',
  河源: 'HEYUAN',
  阳江: 'YANGJIANG',
  茂名: 'MAOMING',
  揭阳: 'JIEYANG',
  汕尾: 'SHANWEI',
  潮州: 'CHAOZHOU',
  云浮: 'YUNFU',
  香港: 'HONG KONG',
  澳门: 'MACAO',
  北京: 'BEIJING',
  上海: 'SHANGHAI',
  天津: 'TIANJIN',
  重庆: 'CHONGQING',
  成都: 'CHENGDU',
  杭州: 'HANGZHOU',
  南京: 'NANJING',
  苏州: 'SUZHOU',
  武汉: 'WUHAN',
  西安: "XI'AN",
  长沙: 'CHANGSHA',
  厦门: 'XIAMEN',
  福州: 'FUZHOU',
  泉州: 'QUANZHOU',
  青岛: 'QINGDAO',
  大连: 'DALIAN',
  沈阳: 'SHENYANG',
  长春: 'CHANGCHUN',
  哈尔滨: 'HARBIN',
  昆明: 'KUNMING',
  贵阳: 'GUIYANG',
  南宁: 'NANNING',
  海口: 'HAIKOU',
  三亚: 'SANYA',
  兰州: 'LANZHOU',
  银川: 'YINCHUAN',
  西宁: 'XINING',
  乌鲁木齐: 'URUMQI',
  拉萨: 'LHASA',
  太原: 'TAIYUAN',
  郑州: 'ZHENGZHOU',
  石家庄: 'SHIJIAZHUANG'
}

/** 把 'YYYY-MM-DD' 拆成数字，非法返回 null。 */
export function parseDateOnly(value) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value || ''))
  if (!match) {
    return null
  }
  return { year: Number(match[1]), month: Number(match[2]), day: Number(match[3]) }
}

function toDateOnly(year, month, day) {
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
}

/** 纯日期加减（忽略时区，按 UTC 计算）。 */
export function addDays(dateText, days) {
  const parsed = parseDateOnly(dateText)
  if (!parsed) {
    return dateText
  }
  const date = new Date(Date.UTC(parsed.year, parsed.month - 1, parsed.day))
  date.setUTCDate(date.getUTCDate() + Number(days || 0))
  return toDateOnly(date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate())
}

/** 'YYYY-MM-DD' → 0(周日)…6(周六)。 */
export function weekdayOf(dateText) {
  const parsed = parseDateOnly(dateText)
  if (!parsed) {
    return null
  }
  return new Date(Date.UTC(parsed.year, parsed.month - 1, parsed.day)).getUTCDay()
}

/**
 * 今天所在的「本周末」：周六与周日。
 * 周日当天仍算本周末（回看今天），周六算今天与明天，其余算下一个周六日。
 */
export function weekendRange(today) {
  const weekday = weekdayOf(today)
  if (weekday === null) {
    return { start: today, end: today }
  }
  if (weekday === 6) {
    return { start: today, end: addDays(today, 1) }
  }
  if (weekday === 0) {
    return { start: addDays(today, -1), end: today }
  }
  const toSaturday = 6 - weekday
  const start = addDays(today, toSaturday)
  return { start, end: addDays(start, 1) }
}

/**
 * 选首页精选：优先本周末，其次最近一场未来的赛事。
 * @param {Array} events 赛事卡片（含 startDate）
 * @param {string} today 'YYYY-MM-DD'
 */
export function pickFeaturedEvent(events, today) {
  const list = (events || []).filter((event) => parseDateOnly(event && event.startDate))
  if (!list.length) {
    return { event: null, isWeekend: false }
  }
  const upcoming = list
    .filter((event) => event.startDate >= today)
    .sort((a, b) => String(a.startDate).localeCompare(String(b.startDate)))
  if (!upcoming.length) {
    return { event: null, isWeekend: false }
  }
  const range = weekendRange(today)
  const weekendEvent = upcoming.find((event) => event.startDate >= range.start && event.startDate <= range.end)
  if (weekendEvent) {
    return { event: weekendEvent, isWeekend: true }
  }
  return { event: upcoming[0], isWeekend: false }
}

/** 项目短称：半马 / 全马 / 10公里 / 项目。 */
export function projectShortLabel(event) {
  const text = [
    event && event.projectName,
    ...((event && event.projectTags) || []).map((tag) => tag && (tag.label || tag.projectName))
  ]
    .filter(Boolean)
    .join(' ')
  if (/半马|半程/.test(text)) {
    return '半马'
  }
  if (/全马|全程|马拉松/.test(text)) {
    return '全马'
  }
  if (/10\s*(公里|千米|km|k\b)/i.test(text)) {
    return '10公里'
  }
  if (/5\s*(公里|千米|km|k\b)/i.test(text)) {
    return '5公里'
  }
  return '一场'
}

/** 项目全称（精选卡第二行副标题用）。 */
export function projectFullLabel(event) {
  const short = projectShortLabel(event)
  if (short === '半马') {
    return '半程马拉松'
  }
  if (short === '全马') {
    return '全程马拉松'
  }
  const firstTag = ((event && event.projectTags) || [])[0]
  if (firstTag && firstTag.label) {
    return firstTag.label
  }
  return '路跑'
}

export function featureHeading(event) {
  const city = (event && (event.city || event.province)) || '下一座城'
  return `去${city}，`
}

export function featureSubheading(event) {
  return `跑一场${projectFullLabel(event)}。`
}

/** '2026-12-06' → '12.06' */
export function formatDotDate(dateText) {
  const parsed = parseDateOnly(dateText)
  if (!parsed) {
    return ''
  }
  return `${String(parsed.month).padStart(2, '0')}.${String(parsed.day).padStart(2, '0')}`
}

/** '2026-11-22' → '22 NOVEMBER 2026' */
export function formatEnglishDate(dateText) {
  const parsed = parseDateOnly(dateText)
  if (!parsed) {
    return ''
  }
  return `${String(parsed.day).padStart(2, '0')} ${MONTH_NAMES[parsed.month - 1]} ${parsed.year}`
}

/** '2026-11-22' → '2026.11.22' */
export function formatSlashDate(dateText) {
  const parsed = parseDateOnly(dateText)
  if (!parsed) {
    return ''
  }
  return `${parsed.year}.${String(parsed.month).padStart(2, '0')}.${String(parsed.day).padStart(2, '0')}`
}

/** 城市英文名（用于城市纪念卡），无对应时回退为大写拼音式占位。 */
export function cityPinyin(city) {
  const name = String(city || '').trim()
  if (!name) {
    return ''
  }
  if (CITY_PINYIN[name]) {
    return CITY_PINYIN[name]
  }
  const ascii = name.replace(/[^\x20-\x7E]/g, '').trim()
  return ascii ? ascii.toUpperCase() : ''
}

/** 章节编号：1 → '01'。 */
export function formatChapter(index) {
  const value = Number(index) + 1
  return String(value).padStart(2, '0')
}

const CHINESE_DIGITS = ['零', '一', '二', '三', '四', '五', '六', '七', '八', '九']

/**
 * 城市序号的中文写法：0 → 第一，11 → 第十一，20 → 第二十，21 → 第二十一。
 * 足迹页希望读到“第一座，佛山。”而不是“第1座”。
 */
export function formatCityOrdinal(index) {
  const value = Number(index) + 1
  if (!Number.isFinite(value) || value < 1) {
    return '一'
  }
  if (value < 10) {
    return CHINESE_DIGITS[value]
  }
  if (value === 10) {
    return '十'
  }
  if (value < 20) {
    return `十${CHINESE_DIGITS[value - 10]}`
  }
  const tens = Math.floor(value / 10)
  const ones = value % 10
  const head = `${CHINESE_DIGITS[tens]}十`
  return ones ? `${head}${CHINESE_DIGITS[ones]}` : head
}

/**
 * 平均配速：四舍五入到秒，返回 { minutes, seconds, text }。
 * text 形如 4′29″；无法计算时返回空文本。
 */
export function formatPace(finishSeconds, distanceKm) {
  const seconds = Number(finishSeconds)
  const distance = Number(distanceKm)
  if (!Number.isFinite(seconds) || !Number.isFinite(distance) || seconds <= 0 || distance <= 0) {
    return { minutes: 0, seconds: 0, text: '' }
  }
  const pace = Math.round(seconds / distance)
  const minutes = Math.floor(pace / 60)
  const rest = pace % 60
  return {
    minutes,
    seconds: rest,
    text: `${minutes}′${String(rest).padStart(2, '0')}″`
  }
}

/** 距某场比赛还有几天（负数为已过）。 */
export function daysUntil(dateText, today) {
  const a = parseDateOnly(dateText)
  const b = parseDateOnly(today)
  if (!a || !b) {
    return 0
  }
  const left = Date.UTC(a.year, a.month - 1, a.day)
  const right = Date.UTC(b.year, b.month - 1, b.day)
  return Math.round((left - right) / 86400000)
}

export default {
  parseDateOnly,
  addDays,
  weekdayOf,
  weekendRange,
  pickFeaturedEvent,
  projectShortLabel,
  projectFullLabel,
  featureHeading,
  featureSubheading,
  formatDotDate,
  formatEnglishDate,
  formatSlashDate,
  cityPinyin,
  formatChapter,
  formatPace,
  daysUntil
}
