/**
 * 离线数据快照：真实 SQLite + 手工构造快照（不经过网络，直接验证写入语义）。
 */

import assert from 'node:assert/strict'
import { after, before, describe, test } from 'node:test'

import { cleanupTempDirs } from '../support/temp-db.js'
import { createRepositoryScene } from '../support/repository-fixture.js'
import { createSnapshotApi } from '../../services/sync/snapshot-api.js'
import { applySnapshot, parseSnapshot, SNAPSHOT_ERROR_CODES } from '../../services/sync/snapshot-service.js'
import { loadSyncState } from '../../services/sync/sync-state.js'

const EVENT_A = '11111111-1111-4111-8111-111111111111'
const EVENT_B = '22222222-2222-4222-8222-222222222222'
const CAT_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1'

function serverEvent(overrides = {}) {
  return {
    id: EVENT_A,
    name: '2026 广州马拉松',
    province: '广东',
    city: '广州',
    venue: '天河体育中心',
    latitude: 23.14,
    longitude: 113.32,
    start_date: '2026-12-20',
    end_date: '2026-12-20',
    organizer: '广州市体育局',
    official_url: 'https://example.com/gz',
    registration_url: 'https://example.com/gz/register',
    event_status: 'upcoming',
    verification_status: 'official_confirmed',
    source: 'server',
    source_url: null,
    sync_version: 20,
    ...overrides
  }
}

function serverCategory(overrides = {}) {
  return {
    id: CAT_A,
    event_id: EVENT_A,
    name: '马拉松',
    distance_km: 42.195,
    registration_fee: 200,
    participant_limit: 30000,
    registration_status: 'open',
    ...overrides
  }
}

function item({ event = serverEvent(), categories = [serverCategory()], deleted = false } = {}) {
  return { event, categories, deleted }
}

function snapshot({ version = 20, generatedAt = '2026-11-29T02:00:00+00:00', items = [], total = null } = {}) {
  return {
    version,
    generated_at: generatedAt,
    total: total === null ? items.length : total,
    sha256: 'a'.repeat(64),
    items
  }
}

describe('离线数据快照（真实 SQLite）', () => {
  let scene

  before(async () => {
    scene = await createRepositoryScene({ prefix: 'runtrace-snapshot-' })
  })

  after(async () => {
    await scene.close()
    cleanupTempDirs()
  })

  test('快照写入赛事、项目与游标', async () => {
    const summary = await applySnapshot({
      repositories: scene.repos,
      snapshot: snapshot({ version: 20, items: [item({ categories: [serverCategory()] })] })
    })

    assert.equal(summary.createdEvents, 1)
    assert.equal(summary.createdCategories, 1)
    assert.equal(summary.version, 20)
    assert.equal(summary.source, 'snapshot')

    const events = await scene.repos.events.findAll({ limit: 10 })
    const stored = events.find((row) => row.id === EVENT_A)
    assert.ok(stored)
    assert.equal(stored.server_id, EVENT_A)
    assert.equal(stored.is_custom, 0)

    const state = await loadSyncState(scene.repos)
    assert.equal(state.updatedSince, 20)
    assert.equal(state.updatedAfterId, null)
    assert.equal(state.lastSyncedAt, '2026-11-29T02:00:00+00:00')
  })

  test('快照版本比本地旧时拒绝写入', async () => {
    const before = await scene.repos.events.count({}, { includeDeleted: true })
    await assert.rejects(
      () =>
        applySnapshot({
          repositories: scene.repos,
          snapshot: snapshot({ version: 5, items: [item({ event: serverEvent({ name: '旧数据' }) })] })
        }),
      (error) => error.code === SNAPSHOT_ERROR_CODES.STALE
    )
    const afterCount = await scene.repos.events.count({}, { includeDeleted: true })
    assert.equal(afterCount, before)
    const events = await scene.repos.events.findAll({ where: { id: EVENT_A } })
    assert.equal(events[0].name, '2026 广州马拉松')
  })

  test('快照里消失的赛事被软删除，用户自建赛事保留', async () => {
    const custom = await scene.repos.events.createEvent({
      name: '自建：周末拉练',
      city: '广州',
      event_status: 'upcoming',
      verification_status: 'pending',
      is_custom: 1
    })

    const summary = await applySnapshot({
      repositories: scene.repos,
      snapshot: snapshot({
        version: 21,
        items: [item({ event: serverEvent({ id: EVENT_B, name: '2026 深圳马拉松', city: '深圳', sync_version: 21 }), categories: [] })]
      })
    })

    assert.equal(summary.removedEvents, 1)
    const rows = await scene.repos.events.findAll({ includeDeleted: true, limit: 20 })
    const removed = rows.find((row) => row.id === EVENT_A)
    assert.ok(removed.deleted_at, '快照里没有的赛事必须留下软删除标记')
    const kept = rows.find((row) => row.id === custom.id)
    assert.equal(kept.deleted_at, null, '用户自建赛事不能被快照删除')
    assert.ok(rows.find((row) => row.id === EVENT_B))
  })

  test('快照墓碑把本地赛事软删除', async () => {
    await applySnapshot({
      repositories: scene.repos,
      snapshot: snapshot({ version: 22, items: [item({ event: serverEvent({ id: EVENT_B, sync_version: 22 }), deleted: true })] })
    })
    const rows = await scene.repos.events.findAll({ where: { id: EVENT_B }, includeDeleted: true })
    assert.ok(rows[0].deleted_at)
  })

  test('条数与声明不一致时拒绝', () => {
    assert.throws(
      () => parseSnapshot(snapshot({ items: [item()], total: 3 })),
      (error) => error.code === SNAPSHOT_ERROR_CODES.INVALID
    )
    assert.throws(
      () => parseSnapshot({ version: -1, items: [] }),
      (error) => error.code === SNAPSHOT_ERROR_CODES.INVALID
    )
    assert.throws(
      () => parseSnapshot(null),
      (error) => error.code === SNAPSHOT_ERROR_CODES.INVALID
    )
  })
})

describe('快照地址客户端', () => {
  test('地址必须是 http(s) 且非空', () => {
    assert.throws(() => createSnapshotApi({ url: '' }))
    assert.throws(() => createSnapshotApi({ url: 'ftp://example.com/a.json' }))
    assert.ok(createSnapshotApi({ url: 'https://example.com/snapshot.json' }))
  })

  test('拉取并解析 JSON 字符串，错误码沿用同步错误码', async () => {
    const api = createSnapshotApi({
      url: 'https://example.com/snapshot.json',
      transport: async () => ({ status: 200, body: JSON.stringify(snapshot({ items: [item()] })) })
    })
    const payload = await api.fetchSnapshot()
    assert.equal(payload.version, 20)
    assert.equal(payload.items.length, 1)

    const failing = createSnapshotApi({
      url: 'https://example.com/snapshot.json',
      transport: async () => ({ status: 500, body: 'boom' })
    })
    await assert.rejects(() => failing.fetchSnapshot(), (error) => error.status === 500)
  })
})
