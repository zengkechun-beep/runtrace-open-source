import { createSyncApi, SYNC_ERROR_CODES } from './sync-api.js'
import { syncEvents } from './sync-service.js'
import { createSnapshotApi, SNAPSHOT_DEFAULT_URL } from './snapshot-api.js'
import { applySnapshot, SNAPSHOT_URL_KEY } from './snapshot-service.js'
import { loadSyncState } from './sync-state.js'

export const API_BASE_KEY = 'sync.api_base'
const pendingSeeds = new WeakMap()
const pendingUpdates = new WeakMap()

/** Only initialize an unused public catalogue; never replace existing user/server data. */
export function ensureBundledEvents(repositories, snapshot) {
  if (pendingSeeds.has(repositories)) return pendingSeeds.get(repositories)
  const task = (async () => {
    const state = await loadSyncState(repositories)
    if (state.lastSyncedAt || state.updatedSince > 0) return null
    const existing = await repositories.events.count({ is_custom: 0 }, { includeDeleted: true })
    if (existing) return null
    return applySnapshot({ repositories, snapshot })
  })()
  pendingSeeds.set(repositories, task)
  task.then(() => pendingSeeds.delete(repositories), () => pendingSeeds.delete(repositories))
  return task
}

function canUseSnapshot(error) {
  return [SYNC_ERROR_CODES.NETWORK_UNAVAILABLE, SYNC_ERROR_CODES.TIMEOUT, SYNC_ERROR_CODES.NOT_CONFIGURED].includes(error?.code)
}

/** Empty settings mean public snapshot, with no request to a developer's computer. */
export function updatePublicEvents({ repositories, full = false, transport } = {}) {
  if (pendingUpdates.has(repositories)) return pendingUpdates.get(repositories)
  const task = (async () => {
    if (pendingSeeds.has(repositories)) await pendingSeeds.get(repositories)
    const configured = String(await repositories.appSettings.getValue(API_BASE_KEY) || '').trim()
    if (configured) {
      try {
        const api = createSyncApi({ baseUrl: configured, transport })
        return { ...await syncEvents({ repositories, api, full }), source: 'api' }
      } catch (error) {
        if (!canUseSnapshot(error)) throw error
      }
    }
    const url = String(await repositories.appSettings.getValue(SNAPSHOT_URL_KEY) || '').trim() || SNAPSHOT_DEFAULT_URL
    const payload = await createSnapshotApi({ url, transport }).fetchSnapshot()
    const summary = await applySnapshot({ repositories, snapshot: payload })
    return { ...summary, lastSyncedAt: summary.appliedAt }
  })()
  pendingUpdates.set(repositories, task)
  task.then(() => pendingUpdates.delete(repositories), () => pendingUpdates.delete(repositories))
  return task
}
