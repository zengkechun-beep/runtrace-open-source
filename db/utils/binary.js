/**
 * 二进制工具：UTF-8 编解码与 Base64 编解码。
 *
 * 为什么不用 TextEncoder / TextDecoder / btoa / atob：
 * - 这些 API 在不同运行环境（HBuilderX、plus 运行时、Node）里的可用性不一致；
 * - 备份与恢复需要两端字节完全一致，手写实现可以保证行为确定、可测试。
 */

/**
 * 把字符串编码为 UTF-8 字节。
 * @param {string} text 文本
 * @returns {Uint8Array} 字节
 */
export function utf8Encode(text) {
  const value = String(text === null || text === undefined ? '' : text)
  const bytes = []
  for (let index = 0; index < value.length; index += 1) {
    let code = value.charCodeAt(index)
    // 处理代理对
    if (code >= 0xd800 && code <= 0xdbff && index + 1 < value.length) {
      const next = value.charCodeAt(index + 1)
      if (next >= 0xdc00 && next <= 0xdfff) {
        code = (code - 0xd800) * 0x400 + (next - 0xdc00) + 0x10000
        index += 1
      }
    }

    if (code < 0x80) {
      bytes.push(code)
    } else if (code < 0x800) {
      bytes.push(0xc0 | (code >> 6), 0x80 | (code & 0x3f))
    } else if (code < 0x10000) {
      bytes.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f))
    } else {
      bytes.push(
        0xf0 | (code >> 18),
        0x80 | ((code >> 12) & 0x3f),
        0x80 | ((code >> 6) & 0x3f),
        0x80 | (code & 0x3f)
      )
    }
  }
  return Uint8Array.from(bytes)
}

/**
 * 把 UTF-8 字节解码为字符串。
 * @param {Uint8Array|number[]} bytes 字节
 * @returns {string} 文本
 */
export function utf8Decode(bytes) {
  const input = bytes instanceof Uint8Array ? bytes : Uint8Array.from(bytes || [])
  let result = ''
  let index = 0

  while (index < input.length) {
    const first = input[index]
    if (first < 0x80) {
      result += String.fromCharCode(first)
      index += 1
      continue
    }

    if (first < 0xe0) {
      const second = input[index + 1] || 0
      result += String.fromCharCode(((first & 0x1f) << 6) | (second & 0x3f))
      index += 2
      continue
    }

    if (first < 0xf0) {
      const second = input[index + 1] || 0
      const third = input[index + 2] || 0
      result += String.fromCharCode(
        ((first & 0x0f) << 12) | ((second & 0x3f) << 6) | (third & 0x3f)
      )
      index += 3
      continue
    }

    const second = input[index + 1] || 0
    const third = input[index + 2] || 0
    const fourth = input[index + 3] || 0
    const code =
      ((first & 0x07) << 18) | ((second & 0x3f) << 12) | ((third & 0x3f) << 6) | (fourth & 0x3f)
    const offset = code - 0x10000
    result += String.fromCharCode(0xd800 + (offset >> 10), 0xdc00 + (offset & 0x3ff))
    index += 4
  }

  return result
}

const BASE64_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'

/**
 * 把字节编码为 Base64（不含 dataURL 前缀）。
 * @param {Uint8Array|number[]} bytes 字节
 * @returns {string} Base64 字符串
 */
export function bytesToBase64(bytes) {
  const input = bytes instanceof Uint8Array ? bytes : Uint8Array.from(bytes || [])
  let result = ''
  let index = 0

  while (index < input.length) {
    const byte1 = input[index]
    const byte2 = index + 1 < input.length ? input[index + 1] : null
    const byte3 = index + 2 < input.length ? input[index + 2] : null

    result += BASE64_ALPHABET[byte1 >> 2]
    result += BASE64_ALPHABET[((byte1 & 0x03) << 4) | ((byte2 || 0) >> 4)]
    result += byte2 === null ? '=' : BASE64_ALPHABET[((byte2 & 0x0f) << 2) | ((byte3 || 0) >> 6)]
    result += byte3 === null ? '=' : BASE64_ALPHABET[byte3 & 0x3f]

    index += 3
  }

  return result
}

/**
 * 把 Base64 解码为字节；容忍 dataURL 前缀与空白字符。
 * @param {string} text Base64 字符串
 * @returns {Uint8Array} 字节
 */
export function base64ToBytes(text) {
  let value = String(text === null || text === undefined ? '' : text).trim()
  const comma = value.indexOf(',')
  if (value.indexOf('base64') >= 0 && comma >= 0) {
    value = value.slice(comma + 1)
  }
  value = value.replace(/\s+/g, '').replace(/-/g, '+').replace(/_/g, '/')

  const lookup = new Int16Array(256).fill(-1)
  for (let i = 0; i < BASE64_ALPHABET.length; i += 1) {
    lookup[BASE64_ALPHABET.charCodeAt(i)] = i
  }

  const bytes = []
  let buffer = 0
  let bits = 0
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index)
    if (code === 61) {
      break // '='
    }
    const decoded = code < 256 ? lookup[code] : -1
    if (decoded < 0) {
      continue
    }
    buffer = (buffer << 6) | decoded
    bits += 6
    if (bits >= 8) {
      bits -= 8
      bytes.push((buffer >> bits) & 0xff)
    }
  }

  return Uint8Array.from(bytes)
}

/**
 * 拼接多段字节。
 * @param {Array<Uint8Array>} parts 片段
 * @returns {Uint8Array} 结果
 */
export function concatBytes(parts) {
  const list = (parts || []).filter(Boolean)
  const total = list.reduce((sum, part) => sum + part.length, 0)
  const result = new Uint8Array(total)
  let offset = 0
  for (const part of list) {
    result.set(part, offset)
    offset += part.length
  }
  return result
}

/**
 * 判断两个字节数组是否相同。
 * @param {Uint8Array} left 左
 * @param {Uint8Array} right 右
 * @returns {boolean} 是否相同
 */
export function bytesEqual(left, right) {
  const a = left instanceof Uint8Array ? left : Uint8Array.from(left || [])
  const b = right instanceof Uint8Array ? right : Uint8Array.from(right || [])
  if (a.length !== b.length) {
    return false
  }
  for (let index = 0; index < a.length; index += 1) {
    if (a[index] !== b[index]) {
      return false
    }
  }
  return true
}

export default {
  utf8Encode,
  utf8Decode,
  bytesToBase64,
  base64ToBytes,
  concatBytes,
  bytesEqual
}
