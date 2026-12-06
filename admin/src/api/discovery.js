import { buildQuery, request } from './client.js'

export const listCandidates = (status = 'pending') =>
  request(`/admin/discovery/candidates${buildQuery({ status })}`)

export const scanSource = (url, source_name) =>
  request('/admin/discovery/scan', { method: 'POST', body: { url, source_name } })

export const listSources = () => request('/admin/discovery/sources')

export const registerSource = (url, source_name) =>
  request('/admin/discovery/sources', { method: 'POST', body: { url, source_name } })

export const setSourceEnabled = (id, enabled) =>
  request(`/admin/discovery/sources/${id}/enabled`, { method: 'PUT', body: { enabled } })

export const scanRegistered = () => request('/admin/discovery/scan-registered', { method: 'POST' })

export const publishCandidate = (id, body) =>
  request(`/admin/discovery/candidates/${id}/publish`, { method: 'POST', body })

export const publishReviewedCandidate = (id) =>
  request(`/admin/discovery/candidates/${id}/publish-reviewed`, {
    method: 'POST', body: { confirmed: true }
  })

export const rejectCandidate = (id, note) =>
  request(`/admin/discovery/candidates/${id}/reject`, { method: 'POST', body: { note } })

export const listNearbyDrafts = () => request('/admin/discovery/nearby-drafts')
export const getGuangdongCoverage = () => request('/admin/discovery/coverage')

export const publishNearbyDraft = (id) =>
  request(`/admin/discovery/nearby-drafts/${id}/publish`, { method: 'POST', body: { confirmed: true } })

export const rejectNearbyDraft = (id, note) =>
  request(`/admin/discovery/nearby-drafts/${id}/reject`, { method: 'POST', body: { note } })
