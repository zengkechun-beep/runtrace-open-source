/**
 * 同步接口客户端：统一管理 HTTP 请求、超时、错误码与重试。
 *
 * - 只做「发请求 + 解析 JSON + 归一化错误」，不碰数据库；
 * - 生产环境用 uni.request（App 端），测试可注入自定义 transport。
 */

export const SYNC_API_DEFAULT_BASE_URL = 'http://10.0.2.2:8000'

export const SYNC_ERROR_CODES = {
  NETWORK_UNAVAILABLE: 'SYNC_NETWORK_UNAVAILABLE',
  TIMEOUT: 'SYNC_TIMEOUT',
  SERVER_ERROR: 'SYNC_SERVER_ERROR',
  INVALID_RESPONSE: 'SYNC_INVALID_RESPONSE',
  NOT_CONFIGURED: 'SYNC_NOT_CONFIGURED'
}

export class SyncError extends Error {
  constructor(message, { code, status = null, cause = null } = {}) {
    super(message)
    this.name = 'SyncError'
    this.code = code || SYNC_ERROR_CODES.SERVER_ERROR
    this.status = status
    this.cause = cause
  }
}

export function defaultTransport({ url, method = 'GET', headers = {}, data = null, timeout = 15000 }) {
  if (typeof uni === 'undefined' || typeof uni.request !== 'function') {
    return Promise.reject(
      new SyncError('当前环境不支持网络请求（缺少 uni.request）', {
        code: SYNC_ERROR_CODES.NOT_CONFIGURED
      })
    )
  }
  return new Promise((resolve, reject) => {
    uni.request({
      url,
      method,
      header: headers,
      data: data === null ? undefined : data,
      timeout,
      success: (response) => resolve({ status: response.statusCode, body: response.data }),
      fail: (error) => reject(error)
    })
  })
}

function normalizeBaseUrl(baseUrl) {
  const value = String(baseUrl || '').trim()
  if (!value) {
    throw new SyncError('尚未配置同步服务地址', { code: SYNC_ERROR_CODES.NOT_CONFIGURED })
  }
  return value.replace(/\/+$/, '')
}

function buildQuery(params) {
  const pairs = []
  Object.keys(params || {}).forEach((key) => {
    const value = params[key]
    if (value === undefined || value === null || value === '') return
    pairs.push(`${encodeURIComponent(key)}=${encodeURIComponent(String(value))}`)
  })
  return pairs.length ? `?${pairs.join('&')}` : ''
}

/**
 * 把 uni.request / fetch 的失败统一翻译成 SyncError（网络不可用 / 超时）。
 */
export function mapTransportError(error) {
  if (error instanceof SyncError) return error
  const text = String((error && (error.errMsg || error.message)) || '')
  const timedOut = /timeout/i.test(text)
  return new SyncError(
    timedOut ? '同步请求超时，请检查网络后重试' : '网络不可用，暂时无法同步（可继续使用本地缓存）',
    {
      code: timedOut ? SYNC_ERROR_CODES.TIMEOUT : SYNC_ERROR_CODES.NETWORK_UNAVAILABLE,
      cause: error
    }
  )
}

export function parseResponse({ status, body }) {
  if (status >= 500) {
    throw new SyncError(`同步服务异常（HTTP ${status}）`, {
      code: SYNC_ERROR_CODES.SERVER_ERROR,
      status
    })
  }
  let payload = body
  if (typeof payload === 'string') {
    try {
      payload = JSON.parse(payload)
    } catch (error) {
      throw new SyncError('同步服务返回了无法解析的数据', {
        code: SYNC_ERROR_CODES.INVALID_RESPONSE,
        status,
        cause: error
      })
    }
  }
  if (status >= 400) {
    const detailed = payload && payload.error ? payload.error : null
    throw new SyncError(detailed && detailed.message ? detailed.message : `同步失败（HTTP ${status}）`, {
      code: (detailed && detailed.code) || SYNC_ERROR_CODES.SERVER_ERROR,
      status
    })
  }
  if (!payload || typeof payload !== 'object') {
    throw new SyncError('同步服务返回了空响应', {
      code: SYNC_ERROR_CODES.INVALID_RESPONSE,
      status
    })
  }
  return payload
}

/**
 * 创建同步 API 客户端。
 *
 * @param {{ baseUrl?: string, transport?: Function, timeout?: number }} options
 */
export function createSyncApi({ baseUrl = SYNC_API_DEFAULT_BASE_URL, transport = defaultTransport, timeout = 15000 } = {}) {
  const root = normalizeBaseUrl(baseUrl)

  async function request(path, params = null) {
    const url = `${root}${path}${params ? buildQuery(params) : ''}`
    let raw
    try {
      raw = await transport({ url, method: 'GET', headers: { Accept: 'application/json' }, timeout })
    } catch (error) {
      throw mapTransportError(error)
    }
    return parseResponse(raw)
  }

  return {
    baseUrl: root,
    /**
     * 拉取一页增量赛事。
     * @param {{ updatedSince?: number, updatedAfterId?: string|null, pageSize?: number }} params
     */
    async fetchEventPage({ updatedSince = 0, updatedAfterId = null, pageSize = 50 } = {}) {
      const payload = await request('/api/v1/sync/events', {
        updated_since: updatedSince,
        updated_after_id: updatedAfterId,
        page_size: pageSize
      })
      if (!Array.isArray(payload.items)) {
        throw new SyncError('同步服务返回的数据格式不正确（缺少 items）', {
          code: SYNC_ERROR_CODES.INVALID_RESPONSE
        })
      }
      return payload
    },
    /** 健康检查（用于「测试连接」）。 */
    async ping() {
      return await request('/health')
    }
  }
}
