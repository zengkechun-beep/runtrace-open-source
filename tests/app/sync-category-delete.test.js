/**
 * 赛事项目删除的数据保护（真实 SQLite）。
 *
 * 覆盖：服务端删除项目时，被用户数据引用的项目只能软删除，
 * 用户的参赛状态 / 完赛记录必须保留原 category_id 关联。
 */

import assert from 'node:assert/strict'
import { afterEach, describe, test } from 'node:test'

import { initDatabase } from '../../db/init.js'
import { clearActiveDatabase } from '../../db/connection-registry.js'
import { createRepositories } from '../../db/repository/index.js'
import { cleanupTempDirs } from '../support/temp-db.js'
import {
  createRepositoryScene,
  seedCategory,
  seedEvent,
  seedRecord,
  silentLogger
} from '../support/repository-fixture.js'
import { syncEvents, SyncServiceError } from '../../services/sync/sync-service.js'

const EVENT_ID = '11111111-1111-4111-8111-111111111111'
const CAT_FULL = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1'
const CAT_HALF = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2'

function serverEvent(overrides = {}) {
  return {
    id: EVENT_ID,
    name: '2026 广州马拉松',
    province: '广东',
    city: '广州',
    venue: '天河体育中心',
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

function serverCategory(id, overrides = {}) {
  return {
    id,
    event_id: EVENT_ID,
    name: '马拉松',
    distance_km: 42.195,
    registration_fee: 200,
    participant_limit: 30000,
    registration_status: 'open',
    ...overrides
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

function item({ categories = [serverCategory(CAT_FULL)], event = serverEvent(), deleted = false } = {}) {
  return { event, categories, deleted }
}

function createStubApi(pages) {
  const queue = [...pages]
  return {
    async fetchEventPage() {
      const next = queue.shift()
      if (!next) {
        return { items: [], has_more: false, next_updated_since: 10, next_updated_after_id: null }
      }
      if (next instanceof Error) throw next
      return next
    }
  }
}

/** 每个用例一套独立场景，结束后关闭自己的连接。 */
async function withScene(fn) {
  const scene = await createRepositoryScene({ prefix: 'runtrace-catdel-' })
  try {
    return await fn(scene)
  } finally {
    await scene.close()
  }
}

/** 首次同步：写入赛事 + 两个项目。 */
async function seedSyncedEvent(scene) {
  const api = createStubApi([
    page([
      item({
        categories: [
          serverCategory(CAT_FULL),
          serverCategory(CAT_HALF, { name: '半程马拉松', distance_km: 21.0975 })
        ]
      })
    ])
  ])
  await syncEvents({ repositories: scene.repos, api })
}

/** 第二次同步：服务端只剩全马项目（半马被服务端删除）。 */
async function syncWithoutHalf(scene) {
  const api = createStubApi([page([item({ categories: [serverCategory(CAT_FULL)] })])])
  return syncEvents({ repositories: scene.repos, api })
}

describe('赛事项目删除的数据保护（真实 SQLite）', () => {
  afterEach(() => {
    cleanupTempDirs()
  })

  test('删除没有任何用户数据引用的项目 → 物理清理', async () => {
    await withScene(async (scene) => {
      await seedSyncedEvent(scene)
      const summary = await syncWithoutHalf(scene)

      assert.equal(summary.removedCategories, 1)
      assert.equal(summary.softDeletedCategories, 0)

      const all = await scene.repos.raceCategories.findAll({
        where: { event_id: EVENT_ID },
        includeDeleted: true,
        limit: 10
      })
      assert.deepEqual(all.map((row) => row.id), [CAT_FULL])
    })
  })

  test('删除被 user_events 引用的项目 → 软删除，参赛状态保留', async () => {
    await withScene(async (scene) => {
      await seedSyncedEvent(scene)
      await scene.repos.userEvents.setRegistered(EVENT_ID, { category_id: CAT_HALF })

      const summary = await syncWithoutHalf(scene)
      assert.equal(summary.removedCategories, 1)
      assert.equal(summary.softDeletedCategories, 1)

      const category = await scene.repos.raceCategories.findById(CAT_HALF)
      assert.ok(category, '项目行必须保留')
      assert.ok(category.deleted_at, '项目应被软删除')

      const relation = await scene.repos.userEvents.findRelation(EVENT_ID, CAT_HALF)
      assert.equal(relation.user_status, 'registered')
      assert.equal(relation.category_id, CAT_HALF)
    })
  })

  test('删除被 race_records 引用的项目 → 软删除，完赛记录保留', async () => {
    await withScene(async (scene) => {
      await seedSyncedEvent(scene)
      const record = await seedRecord(scene.repos, { event_id: EVENT_ID, category_id: CAT_HALF })

      const summary = await syncWithoutHalf(scene)
      assert.equal(summary.softDeletedCategories, 1)

      const records = await scene.repos.raceRecords.findAll({ limit: 10 })
      assert.equal(records.length, 1)
      assert.equal(records[0].id, record.id)
      assert.equal(records[0].category_id, CAT_HALF, '成绩的项目关联必须保留')
      assert.ok((await scene.repos.raceCategories.findById(CAT_HALF)).deleted_at)
    })
  })

  test('同时被参赛状态与完赛记录引用的项目 → 软删除且两者都保留', async () => {
    await withScene(async (scene) => {
      await seedSyncedEvent(scene)
      await scene.repos.userEvents.setRegistered(EVENT_ID, { category_id: CAT_HALF })
      const record = await seedRecord(scene.repos, { event_id: EVENT_ID, category_id: CAT_HALF })

      await syncWithoutHalf(scene)

      const refs = await scene.repos.raceCategories.countUserReferences(CAT_HALF)
      assert.equal(refs.userEvents, 1)
      assert.equal(refs.raceRecords, 1)

      const relation = await scene.repos.userEvents.findRelation(EVENT_ID, CAT_HALF)
      assert.equal(relation.category_id, CAT_HALF)
      const records = await scene.repos.raceRecords.findAll({ limit: 10 })
      assert.equal(records[0].category_id, CAT_HALF)
      assert.equal(records[0].id, record.id)
    })
  })

  test('同步后参赛状态仍然存在且可查询', async () => {
    await withScene(async (scene) => {
      await seedSyncedEvent(scene)
      await scene.repos.userEvents.setSelected(EVENT_ID, { category_id: CAT_HALF })

      await syncWithoutHalf(scene)
      await seedSyncedEvent(scene) // 再同步一次也不能丢

      const relation = await scene.repos.userEvents.findRelation(EVENT_ID, CAT_HALF)
      assert.equal(relation.user_status, 'selected')
      const byEvent = await scene.repos.userEvents.findByEvent(EVENT_ID)
      assert.equal(byEvent.some((row) => row.category_id === CAT_HALF), true)
    })
  })

  test('同步后完赛记录仍然存在（含未关联赛事的记录）', async () => {
    await withScene(async (scene) => {
      await seedSyncedEvent(scene)
      await seedRecord(scene.repos, { event_id: EVENT_ID, category_id: CAT_HALF })
      const manual = await seedRecord(scene.repos, { event_name: '个人手动记录' })

      await syncWithoutHalf(scene)

      const records = await scene.repos.raceRecords.findAll({ limit: 10 })
      assert.equal(records.length, 2)
      assert.equal(records.some((row) => row.id === manual.id), true)
    })
  })

  test('已删除项目不再出现在赛事项目列表中，但数据仍可查', async () => {
    await withScene(async (scene) => {
      await seedSyncedEvent(scene)
      await scene.repos.userEvents.setRegistered(EVENT_ID, { category_id: CAT_HALF })
      await syncWithoutHalf(scene)

      const visible = await scene.repos.raceCategories.findByEvent(EVENT_ID)
      assert.deepEqual(visible.map((row) => row.id), [CAT_FULL])

      const deleted = await scene.repos.raceCategories.findDeletedCategories({ limit: 10 })
      assert.deepEqual(deleted.map((row) => row.id), [CAT_HALF])

      const detailLike = await scene.repos.raceCategories.findByEvents([EVENT_ID])
      assert.deepEqual(detailLike.map((row) => row.id), [CAT_FULL])
    })
  })

  test('服务端重新返回被软删除的项目 → 恢复而不是主键冲突', async () => {
    await withScene(async (scene) => {
      await seedSyncedEvent(scene)
      await scene.repos.userEvents.setRegistered(EVENT_ID, { category_id: CAT_HALF })
      await syncWithoutHalf(scene)

      const api = createStubApi([
        page([
          item({
            categories: [
              serverCategory(CAT_FULL),
              serverCategory(CAT_HALF, { name: '半程马拉松', distance_km: 21.0975 })
            ]
          })
        ])
      ])
      const summary = await syncEvents({ repositories: scene.repos, api })

      assert.equal(summary.restoredCategories, 1)
      const category = await scene.repos.raceCategories.findById(CAT_HALF)
      assert.equal(category.deleted_at, null)
      assert.equal(category.name, '半程马拉松')
      const visible = await scene.repos.raceCategories.findByEvent(EVENT_ID)
      assert.equal(visible.length, 2)
    })
  })

  test('重启数据库后参赛状态、完赛记录与项目关联仍然完整', async () => {
    const scene = await createRepositoryScene({ prefix: 'runtrace-catdel-restart-' })
    let reopened = null
    try {
      await seedSyncedEvent(scene)
      await scene.repos.userEvents.setRegistered(EVENT_ID, { category_id: CAT_HALF })
      const record = await seedRecord(scene.repos, { event_id: EVENT_ID, category_id: CAT_HALF })
      await syncWithoutHalf(scene)

      await scene.close()
      clearActiveDatabase(scene.db)

      const db2 = await initDatabase({
        driver: scene.createDriver(),
        config: scene.config,
        logger: silentLogger
      })
      const repos2 = createRepositories({ db: db2, fileManager: scene.fileManager })
      reopened = { db: db2, repos: repos2 }

      const category = await repos2.raceCategories.findById(CAT_HALF)
      assert.ok(category.deleted_at, '软删除标记应持久化')

      const relation = await repos2.userEvents.findRelation(EVENT_ID, CAT_HALF)
      assert.equal(relation.user_status, 'registered')

      const records = await repos2.raceRecords.findAll({ limit: 10 })
      assert.equal(records.length, 1)
      assert.equal(records[0].id, record.id)
      assert.equal(records[0].category_id, CAT_HALF)
    } finally {
      if (reopened) {
        await reopened.db.close()
        clearActiveDatabase(reopened.db)
      }
      await scene.close().catch(() => {})
      cleanupTempDirs()
    }
  })

  test('项目写入失败时整批回滚（引用保护不会留下半成品）', async () => {
    await withScene(async (scene) => {
      await seedSyncedEvent(scene)
      await scene.repos.userEvents.setRegistered(EVENT_ID, { category_id: CAT_HALF })

      // 让删除处理抛错，验证事务回滚且项目/用户数据恢复原样
      const original = scene.repos.raceCategories.removeOrSoftDeleteCategory.bind(
        scene.repos.raceCategories
      )
      scene.repos.raceCategories.removeOrSoftDeleteCategory = async () => {
        throw new Error('模拟项目删除失败')
      }
      try {
        await assert.rejects(
          () => syncWithoutHalf(scene),
          (error) => {
            assert.ok(error instanceof SyncServiceError)
            return true
          }
        )
      } finally {
        scene.repos.raceCategories.removeOrSoftDeleteCategory = original
      }

      const category = await scene.repos.raceCategories.findById(CAT_HALF)
      assert.equal(category.deleted_at, null, '项目应保持未删除')
      const relation = await scene.repos.userEvents.findRelation(EVENT_ID, CAT_HALF)
      assert.equal(relation.user_status, 'registered')
    })
  })

  test('物理清理只针对无引用项目：混合场景下分别处理', async () => {
    await withScene(async (scene) => {
      await seedSyncedEvent(scene)
      // 只给半马加用户数据，全马保持无引用；服务端把两个项目都删掉
      await scene.repos.userEvents.setRegistered(EVENT_ID, { category_id: CAT_HALF })

      const api = createStubApi([page([item({ categories: [] })])])
      const summary = await syncEvents({ repositories: scene.repos, api })

      assert.equal(summary.removedCategories, 2)
      assert.equal(summary.softDeletedCategories, 1)

      assert.equal(await scene.repos.raceCategories.findById(CAT_FULL), null, '无引用项目应物理删除')
      assert.ok((await scene.repos.raceCategories.findById(CAT_HALF)).deleted_at)
    })
  })
})
