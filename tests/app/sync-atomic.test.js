/**
 * 同步事务原子性（真实 SQLite）。
 *
 * 目标：整批同步是一个事务——任何一步失败，赛事 / 项目 / 同步游标 / 用户数据
 * 都必须保持同步前的原样；修复后可以正常重跑。
 */

import assert from 'node:assert/strict'
import { afterEach, describe, test } from 'node:test'

import { cleanupTempDirs } from '../support/temp-db.js'
import {
  createRepositoryScene,
  seedRecord,
  silentLogger
} from '../support/repository-fixture.js'
import { loadSyncState } from '../../services/sync/sync-state.js'
import { syncEvents, SyncServiceError } from '../../services/sync/sync-service.js'

const EVENT_A = '11111111-1111-4111-8111-111111111111'
const EVENT_B = '22222222-2222-4222-8222-222222222222'
const CAT_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1'
const CAT_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1'

function serverEvent(id = EVENT_A, overrides = {}) {
  return {
    id,
    name: id === EVENT_A ? '2026 广州马拉松' : '2026 深圳半程马拉松',
    province: '广东',
    city: id === EVENT_A ? '广州' : '深圳',
    venue: '测试体育中心',
    start_date: '2026-12-20',
    end_date: '2026-12-20',
    event_status: 'upcoming',
    verification_status: 'official_confirmed',
    source: 'server',
    source_url: null,
    sync_version: 10,
    ...overrides
  }
}

function serverCategory(id, eventId = EVENT_A, overrides = {}) {
  return {
    id,
    event_id: eventId,
    name: '马拉松',
    distance_km: 42.195,
    registration_fee: 200,
    participant_limit: 30000,
    registration_status: 'open',
    ...overrides
  }
}

function page(items, { hasMore = false, nextSince = 10, nextAfterId = null } = {}) {
  return { items, has_more: hasMore, next_updated_since: nextSince, next_updated_after_id: nextAfterId }
}

function item({ event = serverEvent(), categories = [serverCategory(CAT_A)], deleted = false } = {}) {
  return { event, categories, deleted }
}

function createStubApi(pages) {
  const queue = [...pages]
  const calls = []
  return {
    calls,
    async fetchEventPage(params) {
      calls.push(params)
      const next = queue.shift()
      if (!next) {
        return { items: [], has_more: false, next_updated_since: params.updatedSince, next_updated_after_id: null }
      }
      if (next instanceof Error) throw next
      return next
    }
  }
}

async function withScene(fn) {
  const scene = await createRepositoryScene({ prefix: 'runtrace-atomic-' })
  try {
    return await fn(scene)
  } finally {
    await scene.close()
    cleanupTempDirs()
  }
}

function snapshotRows(rows, pick) {
  return rows.map((row) => pick(row))
}

/** 同步前快照：赛事 / 项目 / 游标 / 用户关系 / 完赛记录。 */
async function snapshot(scene) {
  const state = await loadSyncState(scene.repos)
  const events = await scene.repos.events.findAll({
    limit: 50,
    includeDeleted: true,
    orderBy: [['id', 'ASC']]
  })
  const categories = await scene.repos.raceCategories.findAll({
    limit: 200,
    includeDeleted: true,
    orderBy: [['id', 'ASC']]
  })
  const relations = await scene.repos.userEvents.findAll({ limit: 50, orderBy: [['id', 'ASC']] })
  const records = await scene.repos.raceRecords.findAll({
    limit: 50,
    includeDeleted: true,
    orderBy: [['id', 'ASC']]
  })

  return {
    cursor: state.updatedSince,
    afterId: state.updatedAfterId,
    lastSyncedAt: state.lastSyncedAt,
    events: snapshotRows(events, (row) => `${row.id}|${row.name}|${row.deleted_at || ''}`),
    categories: snapshotRows(
      categories,
      (row) => `${row.id}|${row.name}|${row.distance_km}|${row.deleted_at || ''}`
    ),
    relations: snapshotRows(relations, (row) => `${row.event_id}|${row.category_id}|${row.user_status}`),
    records: snapshotRows(records, (row) => `${row.id}|${row.category_id}|${row.finish_time_seconds}`)
  }
}

/** 首次同步：写入赛事 A 与项目 A。 */
async function seedSynced(scene) {
  const api = createStubApi([page([item()])])
  return syncEvents({ repositories: scene.repos, api })
}

describe('同步事务原子性（真实 SQLite）', () => {
  afterEach(() => {
    cleanupTempDirs()
  })

  test('多页同步全部成功并推进到最后一页游标', async () => {
    await withScene(async (scene) => {
      const api = createStubApi([
        page([item({ event: serverEvent(EVENT_A), categories: [serverCategory(CAT_A)] })], {
          hasMore: true,
          nextSince: 20,
          nextAfterId: EVENT_A
        }),
        page([item({ event: serverEvent(EVENT_B), categories: [serverCategory(CAT_B, EVENT_B)] })], {
          hasMore: false,
          nextSince: 21,
          nextAfterId: EVENT_B
        })
      ])

      const summary = await syncEvents({ repositories: scene.repos, api })
      assert.equal(summary.pages, 2)
      assert.equal(summary.createdEvents, 2)
      assert.equal(api.calls[1].updatedSince, 20)

      const state = await loadSyncState(scene.repos)
      assert.equal(state.updatedSince, 21)
      assert.equal(state.updatedAfterId, EVENT_B)
      assert.equal((await scene.repos.events.findAll({ limit: 10 })).length, 2)
    })
  })

  test('第一页成功、第二页失败 → 一个字节都不写入', async () => {
    await withScene(async (scene) => {
      const before = await snapshot(scene)
      const failing = new Error('网络中断')
      failing.code = 'SYNC_NETWORK_UNAVAILABLE'
      const api = createStubApi([
        page([item()], { hasMore: true, nextSince: 20, nextAfterId: EVENT_A }),
        failing
      ])

      await assert.rejects(
        () => syncEvents({ repositories: scene.repos, api }),
        (error) => {
          assert.ok(error instanceof SyncServiceError)
          assert.equal(error.code, 'SYNC_NETWORK_UNAVAILABLE')
          return true
        }
      )

      const after = await snapshot(scene)
      assert.deepEqual(after, before, '第二页失败后本地不能留下第一页的数据')
      assert.equal((await scene.repos.events.findAll({ limit: 10 })).length, 0)
    })
  })

  test('赛事写入成功、项目写入失败 → 整批回滚（CHECK 约束触发）', async () => {
    await withScene(async (scene) => {
      const before = await snapshot(scene)
      const api = createStubApi([
        page([item({ categories: [serverCategory(CAT_A, EVENT_A, { distance_km: -1 })] })])
      ])

      await assert.rejects(
        () => syncEvents({ repositories: scene.repos, api }),
        (error) => {
          assert.ok(error instanceof SyncServiceError)
          assert.ok(error.cause, '必须保留底层 SQLite 错误')
          return true
        }
      )

      const after = await snapshot(scene)
      assert.deepEqual(after, before, '赛事与项目都必须回滚')
      assert.equal((await scene.repos.events.findAll({ limit: 10, includeDeleted: true })).length, 0)
      assert.equal(
        (await scene.repos.raceCategories.findAll({ limit: 10, includeDeleted: true })).length,
        0
      )
    })
  })

  test('更新已有赛事时项目写入失败 → 赛事名称与项目都保持原样', async () => {
    await withScene(async (scene) => {
      await seedSynced(scene)
      const before = await snapshot(scene)

      const api = createStubApi([
        page([
          item({
            event: serverEvent(EVENT_A, { name: '2026 广州马拉松（新名称）' }),
            categories: [serverCategory(CAT_A, EVENT_A, { distance_km: -5 })]
          })
        ])
      ])
      await assert.rejects(() => syncEvents({ repositories: scene.repos, api }), SyncServiceError)

      const after = await snapshot(scene)
      assert.deepEqual(after, before)
      const event = await scene.repos.events.findById(EVENT_A)
      assert.equal(event.name, '2026 广州马拉松')
    })
  })

  test('删除通知处理失败 → 赛事不会被软删除', async () => {
    await withScene(async (scene) => {
      await seedSynced(scene)
      await scene.repos.userEvents.favorite(EVENT_A, { notes: '想去' })
      const before = await snapshot(scene)

      const original = scene.repos.raceCategories.removeOrSoftDeleteCategory.bind(
        scene.repos.raceCategories
      )
      scene.repos.raceCategories.removeOrSoftDeleteCategory = async () => {
        throw new Error('模拟删除通知处理失败')
      }
      try {
        // 服务端删除项目（通知），同时把赛事改名
        const api = createStubApi([
          page([item({ event: serverEvent(EVENT_A, { name: '改名但应回滚' }), categories: [] })])
        ])
        await assert.rejects(() => syncEvents({ repositories: scene.repos, api }), SyncServiceError)
      } finally {
        scene.repos.raceCategories.removeOrSoftDeleteCategory = original
      }

      const after = await snapshot(scene)
      assert.deepEqual(after, before)
      const event = await scene.repos.events.findById(EVENT_A)
      assert.equal(event.name, '2026 广州马拉松')
      assert.equal(event.deleted_at, null)
    })
  })

  test('游标写入失败 → 赛事与项目全部回滚', async () => {
    await withScene(async (scene) => {
      await seedSynced(scene)
      const before = await snapshot(scene)

      const original = scene.repos.appSettings.setJson.bind(scene.repos.appSettings)
      scene.repos.appSettings.setJson = async () => {
        throw new Error('模拟游标写入失败')
      }
      try {
        const api = createStubApi([page([item({ event: serverEvent(EVENT_B), categories: [serverCategory(CAT_B, EVENT_B)] })])])
        await assert.rejects(() => syncEvents({ repositories: scene.repos, api }), (error) => {
          assert.ok(error instanceof SyncServiceError)
          assert.ok(error.summary, '错误里应带上本次已执行的摘要，便于排查')
          return true
        })
      } finally {
        scene.repos.appSettings.setJson = original
      }

      const after = await snapshot(scene)
      assert.deepEqual(after, before, '游标写入失败时数据不能留下')
      assert.equal(await scene.repos.events.findById(EVENT_B), null)
    })
  })

  test('失败后赛事数据保持原样（数量与内容）', async () => {
    await withScene(async (scene) => {
      await seedSynced(scene)
      const before = await snapshot(scene)

      const failing = new Error('服务端 500')
      failing.code = 'SYNC_SERVER_ERROR'
      await assert.rejects(
        () => syncEvents({ repositories: scene.repos, api: createStubApi([failing]) }),
        SyncServiceError
      )

      const events = await scene.repos.events.findAll({ limit: 10, includeDeleted: true })
      assert.equal(events.length, 1)
      assert.equal(events[0].name, '2026 广州马拉松')
      assert.deepEqual(await snapshot(scene), before)
    })
  })

  test('失败后赛事项目保持原样', async () => {
    await withScene(async (scene) => {
      await seedSynced(scene)
      const before = await snapshot(scene)

      const api = createStubApi([
        page([item({ categories: [serverCategory(CAT_A, EVENT_A, { distance_km: -3 })] })])
      ])
      await assert.rejects(() => syncEvents({ repositories: scene.repos, api }), SyncServiceError)

      const categories = await scene.repos.raceCategories.findAll({ limit: 10, includeDeleted: true })
      assert.equal(categories.length, 1)
      assert.equal(categories[0].distance_km, 42.195)
      assert.deepEqual(await snapshot(scene), before)
    })
  })

  test('失败后同步游标与最后同步时间保持原样', async () => {
    await withScene(async (scene) => {
      await seedSynced(scene)
      const stateBefore = await loadSyncState(scene.repos)
      assert.equal(stateBefore.updatedSince, 10)
      assert.ok(stateBefore.lastSyncedAt)

      const failing = new Error('网络中断')
      failing.code = 'SYNC_NETWORK_UNAVAILABLE'
      await assert.rejects(
        () => syncEvents({ repositories: scene.repos, api: createStubApi([failing]) }),
        SyncServiceError
      )

      const stateAfter = await loadSyncState(scene.repos)
      assert.equal(stateAfter.updatedSince, stateBefore.updatedSince)
      assert.equal(stateAfter.lastSyncedAt, stateBefore.lastSyncedAt)
    })
  })

  test('失败后用户个人数据保持原样', async () => {
    await withScene(async (scene) => {
      await seedSynced(scene)
      await scene.repos.userEvents.setRegistered(EVENT_A, { category_id: CAT_A })
      await scene.repos.userEvents.favorite(EVENT_A)
      await seedRecord(scene.repos, { event_id: EVENT_A, category_id: CAT_A })
      const before = await snapshot(scene)

      const api = createStubApi([
        page([
          item({
            event: serverEvent(EVENT_A, { name: '不该生效的改名' }),
            categories: [serverCategory(CAT_A, EVENT_A, { distance_km: -2 })]
          })
        ])
      ])
      await assert.rejects(() => syncEvents({ repositories: scene.repos, api }), SyncServiceError)

      const after = await snapshot(scene)
      assert.deepEqual(after.relations, before.relations)
      assert.deepEqual(after.records, before.records)
    })
  })

  test('失败修复后再次同步可以正常完成', async () => {
    await withScene(async (scene) => {
      await seedSynced(scene)

      const original = scene.repos.raceCategories.removeOrSoftDeleteCategory.bind(
        scene.repos.raceCategories
      )
      scene.repos.raceCategories.removeOrSoftDeleteCategory = async () => {
        throw new Error('模拟失败')
      }
      try {
        const api = createStubApi([page([item({ categories: [] })])])
        await assert.rejects(() => syncEvents({ repositories: scene.repos, api }), SyncServiceError)
      } finally {
        scene.repos.raceCategories.removeOrSoftDeleteCategory = original
      }

      // 恢复正常后重跑同一批数据
      const api = createStubApi([page([item({ event: serverEvent(EVENT_A, { name: '修复后同步' }), categories: [] })])])
      const summary = await syncEvents({ repositories: scene.repos, api })

      assert.equal(summary.removedCategories, 1)
      const event = await scene.repos.events.findById(EVENT_A)
      assert.equal(event.name, '修复后同步')
      assert.equal((await scene.repos.raceCategories.findByEvent(EVENT_A)).length, 0)
      assert.equal((await loadSyncState(scene.repos)).updatedSince, 10)
    })
  })

  test('单次页数上限触发时同样不写入任何数据', async () => {
    await withScene(async (scene) => {
      const before = await snapshot(scene)
      const api = createStubApi([
        page([item()], { hasMore: true, nextSince: 20, nextAfterId: EVENT_A }),
        page([item()], { hasMore: true, nextSince: 30, nextAfterId: EVENT_A })
      ])

      await assert.rejects(
        () => syncEvents({ repositories: scene.repos, api, maxPages: 1 }),
        (error) => {
          assert.ok(error instanceof SyncServiceError)
          assert.equal(error.code, 'SYNC_TOO_MANY_PAGES')
          return true
        }
      )

      assert.deepEqual(await snapshot(scene), before)
    })
  })

  test('空批次成功时只更新时间，不产生数据', async () => {
    await withScene(async (scene) => {
      const api = createStubApi([page([], { hasMore: false, nextSince: 42 })])
      const summary = await syncEvents({ repositories: scene.repos, api })

      assert.equal(summary.fetched, 0)
      assert.equal((await scene.repos.events.findAll({ limit: 10 })).length, 0)
      const state = await loadSyncState(scene.repos)
      assert.equal(state.updatedSince, 42)
      assert.ok(state.lastSyncedAt)
      silentLogger.info('ok')
    })
  })
})
