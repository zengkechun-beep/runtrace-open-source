/**
 * 快照地址客户端：从任意只读地址（对象存储 / 网盘直链 / 自建静态服务）拉全量快照。
 *
 * 与 sync-api 的区别：
 * - 地址是完整的快照 URL，不拼 /api/v1 前缀，也不依赖本机服务在线；
 * - 同一份解析与错误码，方便页面上统一提示。
 */

import { SyncError, SYNC_ERROR_CODES, defaultTransport, mapTransportError, parseResponse } from './sync-api.js'

/**
 * 内置的公开快照地址（这台电脑每天上传一次的只读 JSON）。
 * 设置页留空时就用它，新装 App 点「同步」也能在有网时拿到赛事。
 */
export const SNAPSHOT_DEFAULT_URL =
  'https://runtrace-snapshot.oss-cn-shenzhen.aliyuncs.com/runtrace/snapshot-latest.json'

function normalizeSnapshotUrl(url) {
  const value = String(url || '').trim()
  if (!value) {
    throw new SyncError('尚未配置快照地址', { code: SYNC_ERROR_CODES.NOT_CONFIGURED })
  }
  if (!/^https?:\/\//i.test(value)) {
    throw new SyncError('快照地址必须以 http:// 或 https:// 开头', {
      code: SYNC_ERROR_CODES.NOT_CONFIGURED
    })
  }
  return value
}

/**
 * @param {{ url: string, transport?: Function, timeout?: number }} options
 */
export function createSnapshotApi({ url, transport = defaultTransport, timeout = 30000 } = {}) {
  const target = normalizeSnapshotUrl(url)

  return {
    url: target,
    async fetchSnapshot() {
      let raw
      try {
        raw = await transport({
          url: target,
          method: 'GET',
          headers: { Accept: 'application/json' },
          timeout
        })
      } catch (error) {
        throw mapTransportError(error)
      }
      const payload = parseResponse(raw)
      if (!Array.isArray(payload.items)) {
        throw new SyncError('快照格式不正确（缺少 items）', {
          code: SYNC_ERROR_CODES.INVALID_RESPONSE
        })
      }
      return payload
    }
  }
}
