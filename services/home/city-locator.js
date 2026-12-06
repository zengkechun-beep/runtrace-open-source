/**
 * 广东省城市定位辅助。
 *
 * 首页需要展示「当前城市」，但 App 在没有位置授权时必须照常可用，因此这里只做两件事：
 * 1. 提供广东省 21 个地级市的近似中心坐标；
 * 2. 把用户授权后拿到的经纬度就近归到某个城市。
 *
 * 说明：这是就近匹配，不是行政区划反查，坐标只精确到市中心，用于首页展示足够。
 * 坐标超出广东省范围时返回 null，由调用方回退到「手动选择/上次使用的城市」。
 */

/** 广东省 21 个地级市近似中心坐标（纬度、经度）。 */
export const GUANGDONG_CITY_CENTERS = Object.freeze([
  { city: '广州', latitude: 23.1291, longitude: 113.2644 },
  { city: '深圳', latitude: 22.5431, longitude: 114.0579 },
  { city: '珠海', latitude: 22.2707, longitude: 113.5767 },
  { city: '汕头', latitude: 23.3541, longitude: 116.682 },
  { city: '佛山', latitude: 23.0215, longitude: 113.1214 },
  { city: '韶关', latitude: 24.8104, longitude: 113.5972 },
  { city: '湛江', latitude: 21.2707, longitude: 110.3594 },
  { city: '肇庆', latitude: 23.0469, longitude: 112.4653 },
  { city: '江门', latitude: 22.5787, longitude: 113.0815 },
  { city: '茂名', latitude: 21.6633, longitude: 110.9255 },
  { city: '惠州', latitude: 23.1115, longitude: 114.4162 },
  { city: '梅州', latitude: 24.2886, longitude: 116.1228 },
  { city: '汕尾', latitude: 22.7863, longitude: 115.3753 },
  { city: '河源', latitude: 23.7437, longitude: 114.7003 },
  { city: '阳江', latitude: 21.8594, longitude: 111.9822 },
  { city: '清远', latitude: 23.6818, longitude: 113.056 },
  { city: '东莞', latitude: 23.0207, longitude: 113.7518 },
  { city: '中山', latitude: 22.5176, longitude: 113.3928 },
  { city: '潮州', latitude: 23.6567, longitude: 116.6226 },
  { city: '揭阳', latitude: 23.5497, longitude: 116.3727 },
  { city: '云浮', latitude: 22.9153, longitude: 112.0444 }
])

/** 广东省大致经纬度范围，用于判断定位结果是否可用。 */
export const GUANGDONG_BOUNDS = Object.freeze({
  minLatitude: 20.0,
  maxLatitude: 25.7,
  minLongitude: 109.4,
  maxLongitude: 117.6
})

const EARTH_RADIUS_KM = 6371

function toRadians(degrees) {
  return (degrees * Math.PI) / 180
}

/**
 * 计算两点间球面距离（千米，Haversine）。
 *
 * @param {number} latitude1 纬度 1
 * @param {number} longitude1 经度 1
 * @param {number} latitude2 纬度 2
 * @param {number} longitude2 经度 2
 * @returns {number} 距离（千米）
 */
export function distanceInKilometers(latitude1, longitude1, latitude2, longitude2) {
  const deltaLat = toRadians(latitude2 - latitude1)
  const deltaLng = toRadians(longitude2 - longitude1)
  const a =
    Math.sin(deltaLat / 2) * Math.sin(deltaLat / 2) +
    Math.cos(toRadians(latitude1)) *
      Math.cos(toRadians(latitude2)) *
      Math.sin(deltaLng / 2) *
      Math.sin(deltaLng / 2)
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.min(1, Math.sqrt(a)))
}

/**
 * 判断坐标是否落在广东省范围内。
 *
 * @param {number} latitude 纬度
 * @param {number} longitude 经度
 * @returns {boolean} 是否在范围内
 */
export function isInsideGuangdong(latitude, longitude) {
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) {
    return false
  }
  return (
    latitude >= GUANGDONG_BOUNDS.minLatitude &&
    latitude <= GUANGDONG_BOUNDS.maxLatitude &&
    longitude >= GUANGDONG_BOUNDS.minLongitude &&
    longitude <= GUANGDONG_BOUNDS.maxLongitude
  )
}

/**
 * 把定位坐标就近归类到广东省城市。
 *
 * @param {number} latitude 纬度
 * @param {number} longitude 经度
 * @param {object} [options]
 * @param {Array<{city: string, latitude: number, longitude: number}>} [options.centers] 城市中心点
 * @returns {{city: string, distanceKm: number} | null} 命中城市，超出范围返回 null
 */
export function nearestGuangdongCity(latitude, longitude, { centers = GUANGDONG_CITY_CENTERS } = {}) {
  if (!isInsideGuangdong(latitude, longitude)) {
    return null
  }
  let best = null
  for (const center of centers) {
    const distanceKm = distanceInKilometers(latitude, longitude, center.latitude, center.longitude)
    if (best === null || distanceKm < best.distanceKm) {
      best = { city: center.city, distanceKm }
    }
  }
  return best
}

/**
 * 归一化用户选择/保存的城市名称。
 *
 * @param {*} value 原始值
 * @param {object} [options]
 * @param {string} [options.fallback] 兜底城市
 * @returns {string} 城市名
 */
export function normalizeCity(value, { fallback = '广州' } = {}) {
  if (typeof value === 'string') {
    const trimmed = value.trim()
    if (trimmed.length > 0) {
      return trimmed
    }
  }
  return fallback
}
