/**
 * 地区名称归一化（只用于统计与展示）。
 *
 * 设计约束（第十二阶段任务书）：
 * 1. 只做「已知别名 → 标准名称」的确定性映射，不做模糊匹配，避免把两个不同城市错误合并。
 * 2. 无法识别的名称原样返回（trim 后），由调用方归入「未归类」，不擅自猜测省份。
 * 3. 不修改数据库中的原始快照字段，归一化只发生在读取后的计算层。
 */

/** 34 个省级行政区（标准简称，按大陆常用顺序） */
export const PROVINCES = Object.freeze([
  '北京', '天津', '河北', '山西', '内蒙古', '辽宁', '吉林', '黑龙江',
  '上海', '江苏', '浙江', '安徽', '福建', '江西', '山东', '河南',
  '湖北', '湖南', '广东', '广西', '海南', '重庆', '四川', '贵州',
  '云南', '西藏', '陕西', '甘肃', '青海', '宁夏', '新疆', '台湾',
  '香港', '澳门'
])

/** 广东省 21 个地级市（标准名称） */
export const GUANGDONG_CITIES = Object.freeze([
  '广州', '深圳', '珠海', '汕头', '佛山', '韶关', '湛江', '肇庆',
  '江门', '茂名', '惠州', '梅州', '汕尾', '河源', '阳江', '清远',
  '东莞', '中山', '潮州', '揭阳', '云浮'
])

/** 直辖市：省级与市级同名 */
export const MUNICIPALITIES = Object.freeze(['北京', '上海', '天津', '重庆'])

/** 省份标准名 → 常见别名（含英文、含旧称 / 全称） */
const PROVINCE_ALIASES = Object.freeze({
  北京: ['beijing', '北京市', 'peking'],
  天津: ['tianjin', '天津市'],
  河北: ['hebei', '河北省'],
  山西: ['shanxi', '山西省'],
  内蒙古: ['neimenggu', 'inner mongolia', '内蒙古自治区'],
  辽宁: ['liaoning', '辽宁省'],
  吉林: ['jilin', '吉林省'],
  黑龙江: ['heilongjiang', '黑龙江省'],
  上海: ['shanghai', '上海市'],
  江苏: ['jiangsu', '江苏省'],
  浙江: ['zhejiang', '浙江省'],
  安徽: ['anhui', '安徽省'],
  福建: ['fujian', '福建省'],
  江西: ['jiangxi', '江西省'],
  山东: ['shandong', '山东省'],
  河南: ['henan', '河南省'],
  湖北: ['hubei', '湖北省'],
  湖南: ['hunan', '湖南省'],
  广东: ['guangdong', '广东省'],
  广西: ['guangxi', '广西壮族自治区'],
  海南: ['hainan', '海南省'],
  重庆: ['chongqing', '重庆市'],
  四川: ['sichuan', '四川省'],
  贵州: ['guizhou', '贵州省'],
  云南: ['yunnan', '云南省'],
  西藏: ['xizang', 'tibet', '西藏自治区'],
  陕西: ['shaanxi', '陕西省'],
  甘肃: ['gansu', '甘肃省'],
  青海: ['qinghai', '青海省'],
  宁夏: ['ningxia', '宁夏回族自治区'],
  新疆: ['xinjiang', '新疆维吾尔自治区'],
  台湾: ['taiwan', '台湾省'],
  香港: ['hongkong', 'hong kong', '香港特别行政区'],
  澳门: ['macao', 'macau', '澳门特别行政区']
})

/** 城市标准名 → 常见别名（英文 / 带「市」等） */
const CITY_ALIASES = Object.freeze({
  北京: ['beijing', '北京市', 'peking'],
  天津: ['tianjin', '天津市'],
  上海: ['shanghai', '上海市'],
  重庆: ['chongqing', '重庆市'],
  广州: ['guangzhou', '广州市', 'canton'],
  深圳: ['shenzhen', '深圳市'],
  珠海: ['zhuhai', '珠海市'],
  汕头: ['shantou', '汕头市'],
  佛山: ['foshan', '佛山市'],
  韶关: ['shaoguan', '韶关市'],
  湛江: ['zhanjiang', '湛江市'],
  肇庆: ['zhaoqing', '肇庆市'],
  江门: ['jiangmen', '江门市'],
  茂名: ['maoming', '茂名市'],
  惠州: ['huizhou', '惠州市'],
  梅州: ['meizhou', '梅州市'],
  汕尾: ['shanwei', '汕尾市'],
  河源: ['heyuan', '河源市'],
  阳江: ['yangjiang', '阳江市'],
  清远: ['qingyuan', '清远市'],
  东莞: ['dongguan', '东莞市'],
  中山: ['zhongshan', '中山市'],
  潮州: ['chaozhou', '潮州市'],
  揭阳: ['jieyang', '揭阳市'],
  云浮: ['yunfu', '云浮市'],
  香港: ['hongkong', 'hong kong', '香港特别行政区'],
  澳门: ['macao', 'macau', '澳门特别行政区'],
  台北: ['taipei']
})

const PROVINCE_SUFFIXES = ['壮族自治区', '回族自治区', '维吾尔自治区', '特别行政区', '自治区', '省', '市']
const ENGLISH_SUFFIX_PATTERN = /\s+(province|city|shi|sheng)$/i

/** 别名 → 标准名（全部小写键，便于英文大小写不敏感匹配） */
function buildAliasIndex(aliases) {
  const index = new Map()
  for (const [canonical, list] of Object.entries(aliases)) {
    for (const alias of list) {
      index.set(String(alias).trim().toLowerCase(), canonical)
    }
  }
  return index
}

const PROVINCE_ALIAS_INDEX = buildAliasIndex(PROVINCE_ALIASES)
const CITY_ALIAS_INDEX = buildAliasIndex(CITY_ALIASES)

const PROVINCE_SET = new Set(PROVINCES)
const CITY_SET = new Set([...GUANGDONG_CITIES, ...MUNICIPALITIES, '香港', '澳门'])

/**
 * 清理原始值：去掉首尾空白、全角空格、连续空白。
 * @param {unknown} value 原始值
 * @returns {string} 清理后的字符串（非字符串返回 ''）
 */
export function cleanRegionValue(value) {
  if (typeof value !== 'string') {
    return ''
  }
  return value.replace(/\u3000/g, ' ').replace(/\s+/g, ' ').trim()
}

function stripSuffix(value, suffixes) {
  let result = value
  for (const suffix of suffixes) {
    if (result.length > suffix.length && result.endsWith(suffix)) {
      result = result.slice(0, -suffix.length)
      break
    }
  }
  return result.replace(ENGLISH_SUFFIX_PATTERN, '').trim()
}

/**
 * 归一化省份名称。
 *
 * 已知省份 / 别名 → 标准简称；未知名称原样返回（trim 后），便于展示与「未归类」统计。
 * @param {unknown} value 原始省份
 * @returns {string} 标准省份名或原始名称（无法识别时）；空值返回 ''
 */
export function normalizeProvince(value) {
  const cleaned = cleanRegionValue(value)
  if (!cleaned) {
    return ''
  }
  if (PROVINCE_SET.has(cleaned)) {
    return cleaned
  }
  const lower = cleaned.toLowerCase()
  if (PROVINCE_ALIAS_INDEX.has(lower)) {
    return PROVINCE_ALIAS_INDEX.get(lower)
  }
  const stripped = stripSuffix(cleaned, PROVINCE_SUFFIXES)
  if (PROVINCE_SET.has(stripped)) {
    return stripped
  }
  if (PROVINCE_ALIAS_INDEX.has(stripped.toLowerCase())) {
    return PROVINCE_ALIAS_INDEX.get(stripped.toLowerCase())
  }
  // 城市名被误填进省份字段（如「Zhuhai」）：只有当它是已知城市时才纠正为所属省份。
  const city = normalizeCity(cleaned)
  const provinceOfCity = provinceForCity(city)
  if (provinceOfCity && city === stripped) {
    return provinceOfCity
  }
  return cleaned
}

/**
 * 归一化城市名称。
 * @param {unknown} value 原始城市
 * @returns {string} 标准城市名或原始名称（无法识别时）；空值返回 ''
 */
export function normalizeCity(value) {
  const cleaned = cleanRegionValue(value)
  if (!cleaned) {
    return ''
  }
  if (CITY_SET.has(cleaned)) {
    return cleaned
  }
  const lower = cleaned.toLowerCase()
  if (CITY_ALIAS_INDEX.has(lower)) {
    return CITY_ALIAS_INDEX.get(lower)
  }
  const stripped = stripSuffix(cleaned, ['市'])
  if (CITY_SET.has(stripped)) {
    return stripped
  }
  if (CITY_ALIAS_INDEX.has(stripped.toLowerCase())) {
    return CITY_ALIAS_INDEX.get(stripped.toLowerCase())
  }
  return stripped || cleaned
}

/**
 * 城市 → 省份（仅覆盖可确定的映射：广东省 21 市、直辖市、港澳）。
 * @param {string} city 已归一化的城市名
 * @returns {string|null} 省份；无法确定时返回 null（不猜测）
 */
export function provinceForCity(city) {
  const name = normalizeCity(city)
  if (!name) {
    return null
  }
  if (MUNICIPALITIES.includes(name)) {
    return name
  }
  if (name === '香港' || name === '澳门') {
    return name
  }
  if (GUANGDONG_CITIES.includes(name)) {
    return '广东'
  }
  return null
}

/**
 * 是否是可识别的省级行政区标准名。
 * @param {string} value 名称
 * @returns {boolean} 结果
 */
export function isKnownProvince(value) {
  return PROVINCE_SET.has(normalizeProvince(value))
}

/**
 * 是否是广东省地级市标准名。
 * @param {string} value 名称
 * @returns {boolean} 结果
 */
export function isGuangdongCity(value) {
  return GUANGDONG_CITIES.includes(normalizeCity(value))
}

function collectAliases(index, canonical, extraSuffixes) {
  const result = new Set([canonical])
  for (const suffix of extraSuffixes) {
    result.add(`${canonical}${suffix}`)
  }
  for (const [alias, mapped] of index.entries()) {
    if (mapped === canonical) {
      result.add(alias)
      result.add(alias.charAt(0).toUpperCase() + alias.slice(1))
    }
  }
  return Array.from(result)
}

/**
 * 省份的检索别名（用于 SQL IN 过滤）。
 *
 * 包含：标准名、带后缀写法、已知英文 / 旧称别名。
 * @param {string} value 省份（标准名或任意写法）
 * @returns {string[]} 别名列表（去重，含原始写法）
 */
export function provinceAliases(value) {
  const canonical = normalizeProvince(value)
  if (!canonical) {
    return []
  }
  const values = collectAliases(PROVINCE_ALIAS_INDEX, canonical, ['省', '市', '自治区'])
  values.push(cleanRegionValue(value))
  return Array.from(new Set(values.filter((item) => item && item.trim() !== '')))
}

/**
 * 城市的检索别名（用于 SQL IN 过滤）。
 * @param {string} value 城市（标准名或任意写法）
 * @returns {string[]} 别名列表（去重，含原始写法）
 */
export function cityAliases(value) {
  const canonical = normalizeCity(value)
  if (!canonical) {
    return []
  }
  const values = collectAliases(CITY_ALIAS_INDEX, canonical, ['市'])
  values.push(cleanRegionValue(value))
  return Array.from(new Set(values.filter((item) => item && item.trim() !== '')))
}
