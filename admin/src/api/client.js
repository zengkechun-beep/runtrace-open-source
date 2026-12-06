const KEY_STORAGE = 'runtrace.admin.key'

export class ApiError extends Error {
  constructor(message, { status = 0, code = '', details = null } = {}) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.code = code
    this.details = details
  }
}

export function getAdminKey() {
  return sessionStorage.getItem(KEY_STORAGE) || ''
}

export function setAdminKey(value) {
  const trimmed = String(value || '').trim()
  if (!trimmed) {
    sessionStorage.removeItem(KEY_STORAGE)
    return ''
  }
  sessionStorage.setItem(KEY_STORAGE, trimmed)
  return trimmed
}

export function clearAdminKey() {
  sessionStorage.removeItem(KEY_STORAGE)
}

function buildHeaders(body, extra = {}) {
  const headers = { ...extra }
  if (body !== undefined && body !== null && !(body instanceof FormData)) {
    headers['Content-Type'] = 'application/json'
  }
  const key = getAdminKey()
  if (key) headers['X-Admin-Key'] = key
  return headers
}

async function parseError(response) {
  let payload = null
  try {
    payload = await response.json()
  } catch {
    payload = null
  }
  const error = payload && payload.error ? payload.error : null
  const details = error && Array.isArray(error.details) ? error.details : null
  const detailText = details
    ? details
        .map((item) => (item && item.message ? item.message : JSON.stringify(item)))
        .join('；')
    : ''
  const message =
    [error && error.message, detailText].filter(Boolean).join('：') ||
    `请求失败（HTTP ${response.status}）`
  return new ApiError(message, {
    status: response.status,
    code: (error && error.code) || '',
    details
  })
}

/**
 * 统一请求入口：自动带管理密钥、统一错误结构、401 时清理密钥。
 */
export async function request(path, { method = 'GET', body = null, headers = {} } = {}) {
  const response = await fetch(`/api/v1${path}`, {
    method,
    headers: buildHeaders(body, headers),
    body:
      body === null || body === undefined
        ? undefined
        : body instanceof FormData
          ? body
          : JSON.stringify(body)
  })

  if (response.status === 401) {
    clearAdminKey()
    throw new ApiError('管理密钥缺失或已失效，请重新输入', { status: 401, code: 'UNAUTHORIZED' })
  }
  if (!response.ok) throw await parseError(response)
  if (response.status === 204) return null
  return response.json()
}

export function buildQuery(params) {
  const search = new URLSearchParams()
  Object.entries(params || {}).forEach(([key, value]) => {
    if (value === undefined || value === null || value === '') return
    search.set(key, String(value))
  })
  const query = search.toString()
  return query ? `?${query}` : ''
}
