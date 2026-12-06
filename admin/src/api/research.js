import { buildQuery, request } from './client.js'

export const getResearchStatus = () => request('/admin/research/status')

export const listResearchJobs = (status = '') =>
  request(`/admin/research/jobs${buildQuery({ status, limit: 50 })}`)

export const createResearchJob = (body) =>
  request('/admin/research/jobs', { method: 'POST', body })

export const runResearchJob = (id) =>
  request(`/admin/research/jobs/${id}/run`, { method: 'POST' })

export const retryResearchJob = (id) =>
  request(`/admin/research/jobs/${id}/retry`, { method: 'POST' })

export const runQueuedJobs = (limit = 3) =>
  request(`/admin/research/run-queued${buildQuery({ limit })}`, { method: 'POST' })
