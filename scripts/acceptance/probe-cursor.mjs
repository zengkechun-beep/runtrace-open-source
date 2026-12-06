import { createRepositoryScene } from '../../tests/support/repository-fixture.js'
import { createSyncApi } from '../../services/sync/sync-api.js'
import { syncEvents } from '../../services/sync/sync-service.js'
import { loadSyncState } from '../../services/sync/sync-state.js'

const transport = async ({ url, method='GET', headers={}, timeout=15000 }) => {
  const r = await fetch(url, { method, headers, signal: AbortSignal.timeout(timeout) })
  return { status: r.status, body: await r.text() }
}
const api = createSyncApi({ baseUrl: 'http://127.0.0.1:8000', transport })
const scene = await createRepositoryScene({ prefix: 'runtrace-probe-' })
const s1 = await syncEvents({ repositories: scene.repos, api, pageSize: 50 })
console.log('sync1', { fetched: s1.fetched, created: s1.createdEvents, cursor: s1.updatedSince, after: s1.updatedAfterId })
console.log('state1', await loadSyncState(scene.repos))
const s2 = await syncEvents({ repositories: scene.repos, api, pageSize: 50 })
console.log('sync2', { fetched: s2.fetched, updated: s2.updatedEvents, cursor: s2.updatedSince, prev: s2.previousUpdatedSince })
console.log('state2', await loadSyncState(scene.repos))
await scene.close()
