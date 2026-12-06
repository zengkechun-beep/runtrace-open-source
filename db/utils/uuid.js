/**
 * UUID v4 生成与校验。
 *
 * 约束：
 * 1. 只生成标准 UUID v4（版本位 4、变体位 10xx）。
 * 2. 只使用平台提供的安全随机源，优先级为：
 *    ① `crypto.randomUUID()`（H5 / Node.js）
 *    ② `crypto.getRandomValues()`（H5 / Node.js）
 *    ③ App 端原生 UUID：Android `java.util.UUID.randomUUID()`（内部基于 SecureRandom）、
 *       iOS `NSUUID.UUIDString()`（平台提供）
 * 3. 目标环境缺少以上任一安全随机能力时明确报错，绝不降级为 Math.random，
 *    也不允许用「时间戳 + 随机数」拼接冒充 UUID。
 */

import { DatabaseValidationError, ERROR_CODES } from './errors.js'

/** UUID v4 严格格式（小写/大写均可） */
export const UUID_V4_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

/** 十六进制字节表，用于格式化 */
const HEX_BYTE = []
for (let i = 0; i < 256; i += 1) {
  HEX_BYTE[i] = (i + 0x100).toString(16).slice(1)
}

/**
 * 获取当前环境的 crypto 能力。
 * 浏览器与 Node.js 提供 globalThis.crypto；
 * uni-app App 端（weex JS 引擎）通常没有 crypto，需要用 plus 原生接口兜底。
 *
 * @returns {{ randomUUID: Function|null, getRandomValues: Function|null }|null}
 */
function resolveCrypto() {
  const cryptoObject = typeof globalThis !== 'undefined' ? globalThis.crypto : undefined
  if (!cryptoObject) return null

  const randomUUID =
    typeof cryptoObject.randomUUID === 'function' ? cryptoObject.randomUUID.bind(cryptoObject) : null
  const getRandomValues =
    typeof cryptoObject.getRandomValues === 'function'
      ? cryptoObject.getRandomValues.bind(cryptoObject)
      : null

  if (!randomUUID && !getRandomValues) return null
  return { randomUUID, getRandomValues }
}

/**
 * 获取 App 端 plus 运行时（不存在时返回 null）。
 *
 * @returns {object|null}
 */
function resolvePlusRuntime() {
  if (typeof plus === 'undefined' || !plus || typeof plus !== 'object') return null
  return plus
}

/**
 * 通过 App 端原生接口生成 UUID v4。
 * Android 使用 java.util.UUID.randomUUID()（内部基于 SecureRandom）；
 * iOS 使用 NSUUID.UUIDString()。两者都是平台提供的安全随机能力。
 *
 * @param {object} plusRuntime
 * @returns {string|null} 失败时返回 null，由调用方决定是否报错
 */
function generateUuidFromPlus(plusRuntime) {
  const android = plusRuntime.android
  if (android && typeof android.importClass === 'function') {
    try {
      const NativeUuid = android.importClass('java.util.UUID')
      const id = String(NativeUuid.randomUUID().toString())
      if (isUuid(id)) return id.toLowerCase()
    } catch (error) {
      // 忽略并继续尝试下一种原生接口
    }
  }

  const ios = plusRuntime.ios
  if (ios && typeof ios.importClass === 'function') {
    try {
      const NativeUuid = ios.importClass('NSUUID')
      const raw = String(NativeUuid.UUID().UUIDString())
      if (isUuid(raw)) return raw.toLowerCase()
    } catch (error) {
      // 忽略并继续
    }
  }

  return null
}

/**
 * 构造「缺少安全随机源」错误。
 *
 * @param {*} [cause]
 * @returns {DatabaseValidationError}
 */
function randomUnavailableError(cause) {
  return new DatabaseValidationError(
    '当前运行环境缺少安全随机数能力（crypto.getRandomValues 或 App 原生 UUID 接口），无法安全生成 UUID v4',
    { field: 'id', code: ERROR_CODES.RANDOM_UNAVAILABLE, cause }
  )
}

/**
 * 判断字符串是否为合法 UUID v4。
 * @param {*} value
 * @returns {boolean}
 */
export function isUuid(value) {
  return typeof value === 'string' && UUID_V4_PATTERN.test(value)
}

/**
 * 生成 UUID v4。
 *
 * @returns {string} 形如 `3f2504e0-4f89-41d3-9a0c-0305e82c3301` 的小写字符串
 * @throws {DatabaseValidationError} 当前环境缺少安全随机数能力
 */
export function generateUuid() {
  const cryptoObject = resolveCrypto()
  let cryptoFailure = null

  if (cryptoObject && cryptoObject.randomUUID) {
    try {
      const id = cryptoObject.randomUUID()
      if (isUuid(id)) return id.toLowerCase()
    } catch (error) {
      // 某些环境（非安全上下文）randomUUID 会抛错，稍后尝试 getRandomValues 或原生接口
      cryptoFailure = error
    }
  }

  if (cryptoObject && cryptoObject.getRandomValues) {
    const bytes = new Uint8Array(16)
    cryptoObject.getRandomValues(bytes)

    // 版本位：高 4 位固定为 0100（v4）
    bytes[6] = (bytes[6] & 0x0f) | 0x40
    // 变体位：高 2 位固定为 10
    bytes[8] = (bytes[8] & 0x3f) | 0x80

    return (
      HEX_BYTE[bytes[0]] +
      HEX_BYTE[bytes[1]] +
      HEX_BYTE[bytes[2]] +
      HEX_BYTE[bytes[3]] +
      '-' +
      HEX_BYTE[bytes[4]] +
      HEX_BYTE[bytes[5]] +
      '-' +
      HEX_BYTE[bytes[6]] +
      HEX_BYTE[bytes[7]] +
      '-' +
      HEX_BYTE[bytes[8]] +
      HEX_BYTE[bytes[9]] +
      '-' +
      HEX_BYTE[bytes[10]] +
      HEX_BYTE[bytes[11]] +
      HEX_BYTE[bytes[12]] +
      HEX_BYTE[bytes[13]] +
      HEX_BYTE[bytes[14]] +
      HEX_BYTE[bytes[15]]
    ).toLowerCase()
  }

  const plusRuntime = resolvePlusRuntime()
  if (plusRuntime) {
    const nativeId = generateUuidFromPlus(plusRuntime)
    if (nativeId) return nativeId
  }

  throw randomUnavailableError(cryptoFailure)
}

/**
 * 校验 UUID，非法时抛出带字段名的错误。
 * @param {*} value
 * @param {string} [field]
 * @returns {string} 原值
 */
export function assertUuid(value, field = 'id') {
  if (!isUuid(value)) {
    throw new DatabaseValidationError(`${field} 必须是合法的 UUID v4 字符串`, { field })
  }
  return value
}
