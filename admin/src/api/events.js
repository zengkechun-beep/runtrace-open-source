import { buildQuery, request } from './client.js'

export const VERIFICATION_LABELS = {
  official_confirmed: '官方确认',
  pending: '待核实',
  possibly_outdated: '可能过期'
}

export const EVENT_STATUS_LABELS = {
  upcoming: '即将举办',
  ongoing: '进行中',
  completed: '已结束',
  postponed: '延期',
  cancelled: '已取消'
}

export const REGISTRATION_LABELS = {
  not_started: '报名尚未开始',
  open: '报名中',
  closed: '报名已截止',
  draw_pending: '待抽签',
  completed: '报名结束'
}

export const SOURCE_LABELS = {
  official_website: '官方网站',
  official_wechat: '官方微信公众号',
  official_notice: '官方赛事公告',
  authorized_data: '授权数据',
  runner_provided: '跑者提供',
  manual: '人工整理',
  other: '其他'
}

export const SOURCE_OPTIONS = Object.entries(SOURCE_LABELS).map(([value, label]) => ({ value, label }))
export const EVENT_STATUS_OPTIONS = Object.entries(EVENT_STATUS_LABELS).map(([value, label]) => ({ value, label }))
export const REGISTRATION_STATUS_OPTIONS = Object.entries(REGISTRATION_LABELS).map(([value, label]) => ({ value, label }))

export function labelOf(map, value, fallback = '—') {
  if (!value) return fallback
  return map[value] || value
}

export function listEvents(params) {
  return request(`/admin/events${buildQuery(params)}`)
}

export function getEvent(eventId) {
  return request(`/admin/events/${eventId}`)
}

export function listCategories(eventId) {
  return request(`/admin/events/${eventId}/categories`)
}

export function verifyEvent(eventId, verificationStatus, note) {
  return request(`/admin/events/${eventId}/verification`, {
    method: 'POST',
    body: note ? { verification_status: verificationStatus, note } : { verification_status: verificationStatus }
  })
}

export function createEvent(payload) {
  return request('/events', { method: 'POST', body: payload })
}

export function updateEvent(eventId, payload) {
  return request(`/events/${eventId}`, { method: 'PUT', body: payload })
}

export function deleteEvent(eventId) {
  return request(`/events/${eventId}`, { method: 'DELETE' })
}

export function createCategory(eventId, payload) {
  return request(`/events/${eventId}/categories`, { method: 'POST', body: payload })
}

export function updateCategory(categoryId, payload) {
  return request(`/categories/${categoryId}`, { method: 'PUT', body: payload })
}

export function deleteCategory(categoryId) {
  return request(`/categories/${categoryId}`, { method: 'DELETE' })
}

export function downloadTemplate() {
  return request('/admin/import/template')
}

export function precheckImport(file) {
  const form = new FormData()
  form.append('file', file)
  return request('/admin/import/precheck', { method: 'POST', body: form })
}

export function confirmImport(token) {
  return request('/admin/import/confirm', { method: 'POST', body: { token } })
}
