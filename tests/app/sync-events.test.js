/**
 * App 端赛事同步：真实 SQLite + 替身同步服务（只在网络层打桩，数据库全是真的）。
 */

import assert from 'node:assert/strict'
import { after, before, describe, test } from 'node:test'

import { cleanupTempDirs } from '../support/temp-db.js'
import { createRepositoryScene, seedRecord } from '../support/repository-fixture.js'
import { loadSyncState, SYNC_KEYS } from '../../services/sync/sync-state.js'
import { syncEvents, SyncServiceError } from '../../services/sync/sync-service.js'
import { mapCategoryRow, mapEventRow } from '../../services/sync/sync-mapper.js'

const EVENT_A = '11111111-1111-4111-8111-111111111111'
const EVENT_B = '22222222-2222-4222-8222-222222222222'
const CAT_A_FULL = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1'
const CAT_A_HALF = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2'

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
    sync_version: 10,
    ...overrides
  }
}

function serverCategory(id, overrides = {}) {
  return {
    id,
    event_id: EVENT_A,
    name: '马拉松',
    distance_km: 42.195,
    registration_fee: 200,
    participant_limit: 30000,
    registration_start: '2026-09-01T00:00:00+00:00',
    registration_end: '2026-10-31T00:00:00+00:00',
    registration_status: 'open',
    route_data: { type: 'FeatureCollection', features: [] },
    ...overrides
  }
}

/** 顺序返回预设页面；记录每次请求的游标，便于断言分页参数。 */
function createStubApi(pages) {
  const calls = []
  const queue = [...pages]
  return {
    calls,
    async fetchEventPage(params) {
      calls.push(params)
      const next = queue.shift()
      if (!next) return { items: [], has_more: false, next_updated_since: params.updatedSince, next_updated_after_id: null }
      if (next instanceof Error) throw next
      return next
    }
  }
}

function page(items, { hasMore = false, nextSince = 10, nextAfterId = null } = {}) {
  return {
    items,
    has_more: hasMore,
    next_updated_since: nextSince,
    next_updated_after_id: nextAfterId
  }
}

function item({ event = serverEvent(), categories = [serverCategory(CAT_A_FULL)], deleted = false } = {}) {
  return { event, categories, deleted }
}

describe('赛事同步（真实 SQLite）', () => {
  let scene

  before(async () => {
    scene = await createRepositoryScene({ prefix: 'runtrace-sync-' })
  })

  after(async () => {
    await scene.close()
    cleanupTempDirs()
  })

  test('首次同步写入赛事与项目', async () => {
    const api = createStubApi([page([item({ categories: [serverCategory(CAT_A_FULL), serverCategory(CAT_A_HALF, { name: '半程马拉松', distance_km: 21.0975 })] })])])
    const summary = await syncEvents({ repositories: scene.repos, api })

    assert.equal(summary.createdEvents, 1)
    assert.equal(summary.createdCategories, 2)
    const events = await scene.repos.events.findAll({ limit: 10 })
    assert.equal(events.length, 1)
    assert.equal(events[0].id, EVENT_A)
    assert.equal(events[0].server_id, EVENT_A)
    assert.equal(events[0].name, '2026 广州马拉松')
    assert.equal(events[0].is_custom, 0)
    assert.ok(events[0].last_synced_at)

    const categories = await scene.repos.raceCategories.findByEvent(EVENT_A)
    assert.deepEqual(
      categories.map((row) => row.id).sort(),
      [CAT_A_FULL, CAT_A_HALF].sort()
    )
    assert.equal(categories.find((row) => row.id === CAT_A_FULL).registration_status, 'open')
  })

  test('重复同步不产生重复数据', async () => {
    const api = createStubApi([
      page([item({ categories: [serverCategory(CAT_A_FULL), serverCategory(CAT_A_HALF, { name: '半程马拉松', distance_km: 21.0975 })] })]),
      page([item({ categories: [serverCategory(CAT_A_FULL), serverCategory(CAT_A_HALF, { name: '半程马拉松', distance_km: 21.0975 })] })])
    ])
    await syncEvents({ repositories: scene.repos, api })
    const second = await syncEvents({ repositories: scene.repos, api })

    assert.equal(second.createdEvents, 0)
    assert.equal(second.updatedEvents, 1)
    const events = await scene.repos.events.findAll({ limit: 10 })
    assert.equal(events.length, 1)
    const categories = await scene.repos.raceCategories.findByEvent(EVENT_A)
    assert.equal(categories.length, 2)
  })

  test('更新覆盖旧数据', async () => {
    const api = createStubApi([
      page([item({ event: serverEvent({ name: '2026 广州马拉松（改期）', venue: '海心沙' }) })])
    ])
    await syncEvents({ repositories: scene.repos, api })

    const event = await scene.repos.events.findOne({ server_id: EVENT_A })
    assert.equal(event.name, '2026 广州马拉松（改期）')
    assert.equal(event.venue, '海心沙')
  })

  test('已审核的起终点周边资料同步并缓存到赛事，不触碰本地相册', async () => {
    const places = [{
      kind: 'hotel', anchor: 'start', name: '测试酒店',
      source_url: 'https://example.org/hotel', distance_m: 600
    }]
    const api = createStubApi([page([item({ event: serverEvent({ nearby_places: places }) })])])
    await syncEvents({ repositories: scene.repos, api })
    const event = await scene.repos.events.findOne({ server_id: EVENT_A })
    assert.deepEqual(JSON.parse(event.nearby_places), places)
    assert.equal((await scene.repos.albums.findAll()).length, 0)
  })

  test('全马和半马各自的终点同步后保持独立', async () => {
    const api = createStubApi([page([item({ categories: [
      serverCategory(CAT_A_FULL, { start_venue: '体育中心', finish_venue: '体育中心' }),
      serverCategory(CAT_A_HALF, { name: '半程马拉松', distance_km: 21.0975, start_venue: '体育中心', finish_venue: '观景台' })
    ] })])])
    await syncEvents({ repositories: scene.repos, api })
    const full = await scene.repos.raceCategories.findById(CAT_A_FULL)
    const half = await scene.repos.raceCategories.findById(CAT_A_HALF)
    assert.equal(full.finish_venue, '体育中心')
    assert.equal(half.finish_venue, '观景台')
  })

  test('项目新增与删除同步到本地', async () => {
    const api = createStubApi([
      page([
        item({
          categories: [serverCategory(CAT_A_FULL), serverCategory(CAT_A_HALF, { name: '半程马拉松', distance_km: 21.0975 })]
        })
      ]),
      page([item({ categories: [serverCategory(CAT_A_FULL)] })])
    ])
    await syncEvents({ repositories: scene.repos, api })
    const second = await syncEvents({ repositories: scene.repos, api })

    assert.equal(second.removedCategories, 1)
    const categories = await scene.repos.raceCategories.findByEvent(EVENT_A)
    assert.deepEqual(categories.map((row) => row.id), [CAT_A_FULL])
  })

  test('服务端删除赛事 → 本地软删除，收藏与参赛状态保留', async () => {
    await scene.repos.userEvents.favorite(EVENT_A, { notes: '想去' })
    await scene.repos.userEvents.setRegistered(EVENT_A, { category_id: CAT_A_FULL })

    const api = createStubApi([page([item({ deleted: true })])])
    const summary = await syncEvents({ repositories: scene.repos, api })

    assert.equal(summary.deletedEvents, 1)
    const event = await scene.repos.events.findById(EVENT_A)
    assert.ok(event.deleted_at, '赛事应被软删除')

    const active = await scene.repos.events.findActiveEvent(EVENT_A)
    assert.equal(active, null)

    const favorite = await scene.repos.userEvents.findRelation(EVENT_A, null)
    assert.equal(favorite.user_status, 'favorite')
    const participation = await scene.repos.userEvents.findRelation(EVENT_A, CAT_A_FULL)
    assert.equal(participation.user_status, 'registered')
  })

  test('服务端删除赛事不会删除用户完赛记录', async () => {
    const record = await seedRecord(scene.repos, { event_id: EVENT_A })
    const api = createStubApi([page([item({ deleted: true })])])
    await syncEvents({ repositories: scene.repos, api })

    const records = await scene.repos.raceRecords.findAll({ limit: 10 })
    assert.equal(records.length, 1)
    assert.equal(records[0].id, record.id)
    assert.equal(records[0].event_name, record.event_name)
  })

  test('同步失败时保留本地数据并抛出可识别错误', async () => {
    const beforeCount = (await scene.repos.events.findAll({ limit: 20, includeDeleted: true })).length
    const failing = new Error('网络不可用，暂时无法同步（可继续使用本地缓存）')
    failing.code = 'SYNC_NETWORK_UNAVAILABLE'
    const api = createStubApi([failing])

    await assert.rejects(
      () => syncEvents({ repositories: scene.repos, api }),
      (error) => {
        assert.ok(error instanceof SyncServiceError)
        assert.equal(error.code, 'SYNC_NETWORK_UNAVAILABLE')
        return true
      }
    )
    const afterCount = (await scene.repos.events.findAll({ limit: 20, includeDeleted: true })).length
    assert.equal(afterCount, beforeCount)
  })

  test('游标与最后同步时间持久化到 app_settings', async () => {
    const state = await loadSyncState(scene.repos)
    assert.ok(state.updatedSince >= 0)
    assert.ok(state.lastSyncedAt)
    const raw = await scene.repos.appSettings.getJson(SYNC_KEYS.CURSOR, null)
    assert.ok(raw)
    assert.equal(typeof raw.updated_since, 'number')
  })

  test('多页同步合并并推进游标', async () => {
    await scene.repos.appSettings.deleteSetting(SYNC_KEYS.CURSOR)
    const eventB = serverEvent({ id: EVENT_B, name: '2026 深圳半程马拉松', city: '深圳' })
    const api = createStubApi([
      page([item({ categories: [serverCategory(CAT_A_FULL)] })], {
        hasMore: true,
        nextSince: 20,
        nextAfterId: EVENT_A
      }),
      page([item({ event: eventB, categories: [serverCategory('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1', { event_id: EVENT_B, name: '半程马拉松', distance_km: 21.0975 })] })], {
        hasMore: false,
        nextSince: 21,
        nextAfterId: EVENT_B
      })
    ])

    const summary = await syncEvents({ repositories: scene.repos, api })
    assert.equal(summary.pages, 2)
    assert.equal(api.calls[0].updatedSince, 0)
    assert.equal(api.calls[1].updatedSince, 20)
    assert.equal(api.calls[1].updatedAfterId, EVENT_A)

    const state = await loadSyncState(scene.repos)
    assert.equal(state.updatedSince, 21)
    assert.equal(state.updatedAfterId, EVENT_B)
  })

  test('全量校准忽略已保存游标，从 0 重新拉取', async () => {
    // 先让本地游标停在一个"超前"的位置：模拟换手机 / 恢复备份后
    // 本地只剩少量赛事、但游标已经指向 500，增量同步永远拉不到更早的行。
    await scene.repos.appSettings.setJson(SYNC_KEYS.CURSOR, {
      updated_since: 500,
      updated_after_id: EVENT_A
    })
    const eventB = serverEvent({ id: EVENT_B, name: '2026 珠海半程马拉松', city: '珠海' })
    const api = createStubApi([
      page([item({ event: eventB, categories: [serverCategory('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb9', { event_id: EVENT_B, name: '半程马拉松', distance_km: 21.0975 })] })], {
        hasMore: false,
        nextSince: 501,
        nextAfterId: EVENT_B
      })
    ])

    const summary = await syncEvents({ repositories: scene.repos, api, full: true })

    assert.equal(api.calls[0].updatedSince, 0, '全量校准必须从游标 0 开始')
    assert.equal(api.calls[0].updatedAfterId, null)
    assert.equal(summary.full, true)
    assert.equal(summary.previousUpdatedSince, 500)
    assert.ok(summary.fetched >= 1)
    const state = await loadSyncState(scene.repos)
    assert.equal(state.updatedSince, 501)
  })

  test('映射层：时间转 UTC、未知枚举降级、日期保持', () => {
    const row = mapEventRow(
      serverEvent({
        start_date: '2026-12-20',
        event_status: 'unknown-status',
        verification_status: 'nope'
      })
    )
    assert.equal(row.start_date, '2026-12-20')
    assert.equal(row.event_status, 'upcoming')
    assert.equal(row.verification_status, 'pending')
    assert.equal(row.server_id, row.id)

    const category = mapCategoryRow(
      serverCategory(CAT_A_FULL, { registration_start: '2026-09-01T08:00:00+08:00' }),
      EVENT_A
    )
    assert.equal(category.registration_start, '2026-09-01T00:00:00.000Z')
    assert.equal(category.route_data.includes('FeatureCollection'), true)
  })

  test('空响应不写数据也不报错', async () => {
    const api = createStubApi([page([], { hasMore: false, nextSince: 21 })])
    const summary = await syncEvents({ repositories: scene.repos, api })
    assert.equal(summary.fetched, 0)
    assert.equal(summary.pages, 1)
  })

  test('空响应不会把游标重置为 0（服务端返回 next_updated_since: null）', async () => {
    // 服务端在没有新数据时返回 next_updated_since: null；Number(null) === 0，
    // 一旦按数字处理就会把游标写回 0，下一次同步退化成全量重拉。
    await scene.repos.appSettings.setJson(SYNC_KEYS.CURSOR, {
      updated_since: 42,
      updated_after_id: null
    })
    const api = createStubApi([page([], { hasMore: false, nextSince: null })])

    const summary = await syncEvents({ repositories: scene.repos, api })
    assert.equal(summary.fetched, 0)
    assert.equal(summary.updatedSince, 42)

    const state = await loadSyncState(scene.repos)
    assert.equal(state.updatedSince, 42)
    assert.equal(state.updatedAfterId, null)
  })
})
