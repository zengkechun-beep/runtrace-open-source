/**
 * 极简 ZIP 读写（只支持 STORE 存储方式，无压缩）。
 *
 * 为什么自己实现：
 * - 备份要求“单个完整备份文件”，且必须在 App 端与测试端得到同一份格式；
 * - 三方库与 plus.zip 在不同平台上的目录层级规则不一致，难以保证恢复时可解析；
 * - STORE 方式对照片、数据库这类已压缩数据几乎不损失体积，收益是可预期与可测试。
 *
 * 格式约束：
 * - ZIP32，UTF-8 文件名（通用标志位 0x0800）；
 * - 不写数据描述符（尺寸与 CRC 在本地头里先写）；
 * - 只支持单文件 < 4GB、条目数 < 65535，超出时抛错而不是静默截断。
 */

import { concatBytes, utf8Decode, utf8Encode } from '../../db/utils/binary.js'
import { crc32 } from '../../db/utils/hash.js'

export const LOCAL_FILE_SIGNATURE = 0x04034b50
export const CENTRAL_FILE_SIGNATURE = 0x02014b50
export const END_OF_CENTRAL_SIGNATURE = 0x06054b50

const LOCAL_HEADER_SIZE = 30
const CENTRAL_HEADER_SIZE = 46
const END_RECORD_SIZE = 22
const UTF8_FLAG = 0x0800

function toDosDateTime(date) {
  const value = date instanceof Date ? date : new Date()
  const year = Math.max(1980, value.getUTCFullYear())
  const dosTime =
    (value.getUTCHours() << 11) | (value.getUTCMinutes() << 5) | Math.floor(value.getUTCSeconds() / 2)
  const dosDate = ((year - 1980) << 9) | ((value.getUTCMonth() + 1) << 5) | value.getUTCDate()
  return { dosTime, dosDate }
}

function writeUint32(view, offset, value) {
  view.setUint32(offset, value >>> 0, true)
}

function writeUint16(view, offset, value) {
  view.setUint16(offset, value & 0xffff, true)
}

/**
 * 生成 ZIP 字节。
 *
 * @param {Array<{ name: string, data: Uint8Array|number[]|string }>} entries 条目
 * @param {object} [options]
 * @param {Date} [options.now] 写入文件头的时间，默认当前时间
 * @returns {Uint8Array} ZIP 字节
 */
export function createZip(entries, { now = new Date() } = {}) {
  if (!Array.isArray(entries) || entries.length === 0) {
    throw new Error('ZIP 至少需要一个条目')
  }
  if (entries.length > 65535) {
    throw new Error(`ZIP 条目数量过多：${entries.length}`)
  }

  const { dosTime, dosDate } = toDosDateTime(now)
  const parts = []
  const centralParts = []
  const names = new Set()
  let offset = 0

  for (const entry of entries) {
    const name = String(entry && entry.name ? entry.name : '').replace(/^\/+/, '')
    if (!name) {
      throw new Error('ZIP 条目缺少文件名')
    }
    if (names.has(name)) {
      throw new Error(`ZIP 条目名重复：${name}`)
    }
    names.add(name)

    const data =
      typeof entry.data === 'string'
        ? utf8Encode(entry.data)
        : entry.data instanceof Uint8Array
          ? entry.data
          : Uint8Array.from(entry.data || [])
    if (data.length > 0xffffffff) {
      throw new Error(`ZIP 条目过大：${name}`)
    }

    const nameBytes = utf8Encode(name)
    const crc = crc32(data)

    const local = new Uint8Array(LOCAL_HEADER_SIZE + nameBytes.length)
    const localView = new DataView(local.buffer)
    writeUint32(localView, 0, LOCAL_FILE_SIGNATURE)
    writeUint16(localView, 4, 20)
    writeUint16(localView, 6, UTF8_FLAG)
    writeUint16(localView, 8, 0) // STORE
    writeUint16(localView, 10, dosTime)
    writeUint16(localView, 12, dosDate)
    writeUint32(localView, 14, crc)
    writeUint32(localView, 18, data.length)
    writeUint32(localView, 22, data.length)
    writeUint16(localView, 26, nameBytes.length)
    writeUint16(localView, 28, 0)
    local.set(nameBytes, LOCAL_HEADER_SIZE)

    parts.push(local, data)

    const central = new Uint8Array(CENTRAL_HEADER_SIZE + nameBytes.length)
    const centralView = new DataView(central.buffer)
    writeUint32(centralView, 0, CENTRAL_FILE_SIGNATURE)
    writeUint16(centralView, 4, 20)
    writeUint16(centralView, 6, 20)
    writeUint16(centralView, 8, UTF8_FLAG)
    writeUint16(centralView, 10, 0)
    writeUint16(centralView, 12, dosTime)
    writeUint16(centralView, 14, dosDate)
    writeUint32(centralView, 16, crc)
    writeUint32(centralView, 20, data.length)
    writeUint32(centralView, 24, data.length)
    writeUint16(centralView, 28, nameBytes.length)
    writeUint16(centralView, 30, 0)
    writeUint16(centralView, 32, 0)
    writeUint16(centralView, 34, 0)
    writeUint16(centralView, 36, 0)
    writeUint32(centralView, 38, 0)
    writeUint32(centralView, 42, offset)
    central.set(nameBytes, CENTRAL_HEADER_SIZE)

    centralParts.push(central)
    offset += local.length + data.length
  }

  const centralDirectory = concatBytes(centralParts)
  const end = new Uint8Array(END_RECORD_SIZE)
  const endView = new DataView(end.buffer)
  writeUint32(endView, 0, END_OF_CENTRAL_SIGNATURE)
  writeUint16(endView, 4, 0)
  writeUint16(endView, 6, 0)
  writeUint16(endView, 8, entries.length)
  writeUint16(endView, 10, entries.length)
  writeUint32(endView, 12, centralDirectory.length)
  writeUint32(endView, 16, offset)
  writeUint16(endView, 20, 0)

  return concatBytes([...parts, centralDirectory, end])
}

function findEndRecord(view) {
  const minimum = Math.max(0, view.byteLength - (END_RECORD_SIZE + 0xffff))
  for (let offset = view.byteLength - END_RECORD_SIZE; offset >= minimum; offset -= 1) {
    if (view.getUint32(offset, true) === END_OF_CENTRAL_SIGNATURE) {
      return offset
    }
  }
  return -1
}

/**
 * 解析 ZIP 字节，返回条目清单与问题列表（不抛错，便于“恢复前校验”汇总问题）。
 *
 * @param {Uint8Array|number[]} bytes ZIP 字节
 * @returns {{ files: Array<{ name: string, size: number, crc32: number }>, entries: Map<string, Uint8Array>, problems: string[] }}
 */
export function readZip(bytes) {
  const data = bytes instanceof Uint8Array ? bytes : Uint8Array.from(bytes || [])
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength)
  const problems = []
  const files = []
  const entries = new Map()

  if (data.length < END_RECORD_SIZE) {
    return { files, entries, problems: ['备份文件太小，不是有效的 ZIP 文件'] }
  }

  const endOffset = findEndRecord(view)
  if (endOffset < 0) {
    return { files, entries, problems: ['备份文件缺少 ZIP 结尾记录，文件可能已损坏'] }
  }

  const total = view.getUint16(endOffset + 10, true)
  const centralOffset = view.getUint32(endOffset + 16, true)
  const centralSize = view.getUint32(endOffset + 12, true)

  if (centralOffset + centralSize > data.length) {
    problems.push('ZIP 中央目录越界，文件可能被截断')
  }

  let pointer = centralOffset
  for (let index = 0; index < total; index += 1) {
    if (pointer + CENTRAL_HEADER_SIZE > data.length) {
      problems.push('ZIP 中央目录条目不完整')
      break
    }
    if (view.getUint32(pointer, true) !== CENTRAL_FILE_SIGNATURE) {
      problems.push(`第 ${index + 1} 个 ZIP 条目头签名不正确`)
      break
    }

    const crc = view.getUint32(pointer + 16, true)
    const size = view.getUint32(pointer + 24, true)
    const nameLength = view.getUint16(pointer + 28, true)
    const extraLength = view.getUint16(pointer + 30, true)
    const commentLength = view.getUint16(pointer + 32, true)
    const localOffset = view.getUint32(pointer + 42, true)
    const nameStart = pointer + CENTRAL_HEADER_SIZE
    const nameEnd = nameStart + nameLength

    if (nameEnd > data.length) {
      problems.push(`第 ${index + 1} 个 ZIP 条目名越界`)
      break
    }
    const name = utf8Decode(data.subarray(nameStart, nameEnd))

    if (localOffset + LOCAL_HEADER_SIZE > data.length) {
      problems.push(`条目 ${name} 的本地头越界`)
    } else if (view.getUint32(localOffset, true) !== LOCAL_FILE_SIGNATURE) {
      problems.push(`条目 ${name} 的本地头签名不正确`)
    } else {
      const localNameLength = view.getUint16(localOffset + 26, true)
      const localExtraLength = view.getUint16(localOffset + 28, true)
      const dataStart = localOffset + LOCAL_HEADER_SIZE + localNameLength + localExtraLength
      const dataEnd = dataStart + size
      if (dataEnd > data.length) {
        problems.push(`条目 ${name} 的数据越界`)
      } else {
        const payload = data.subarray(dataStart, dataEnd)
        const actual = crc32(payload)
        if (actual !== crc) {
          problems.push(`条目 ${name} 的校验值不匹配`)
        } else {
          entries.set(name, payload)
        }
        files.push({ name, size, crc32: crc })
      }
    }

    pointer = nameEnd + extraLength + commentLength
  }

  return { files, entries, problems }
}

/**
 * 只读取条目清单，不保留条目内容。
 * @param {Uint8Array|number[]} bytes ZIP 字节
 * @returns {{ files: Array<{ name: string, size: number, crc32: number }>, problems: string[] }}
 */
export function listZipEntries(bytes) {
  const result = readZip(bytes)
  return { files: result.files, problems: result.problems }
}

export default {
  createZip,
  readZip,
  listZipEntries
}
