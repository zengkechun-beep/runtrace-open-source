/**
 * 第十一阶段：「我的」页面事件列表（收藏 / 报名计划）。
 *
 * 真实 SQLite，验证聚合、过滤与排序，不做 mock。
 */
import assert from 'node:assert/strict'
import { after, before, describe, test } from 'node:test'

import { seedCategory, seedEvent } from '../support/repository-fixture.js'
import { createRunningScene } from '../support/running-fixture.js'
import { cleanupTempDirs } from '../support/temp-db.js'
import {
  countFavoriteEvents,
  countPlanEvents,
  listFavoriteEvents,
  listPlanEvents
} from '../../services/profile/event-list-service.js'

describe('我的收藏与报名计划（第十一阶段）', () => {
  let scene
  let repositories
  let guangzhou
  let zhuhai
  let shenzhen
  let halfCategory
  let deletedEvent

  before(async () => {
    scene = await createRunningScene({ prefix: 'runtrace-profile-events-' })
    repositories = scene.repos

    guangzhou = await seedEvent(repositories, {
      name: '2026 广州马拉松',
      city: '广州',
      start_date: '2026-12-20'
    })
    const fullCategory = await seedCategory(repositories, guangzhou.id, { name: '马拉松', distance_km: 42.195 })
    halfCategory = await seedCategory(repositories, guangzhou.id, {
      name: '半程马拉松',
      distance_km: 21.0975,
      registration_status: 'open'
    })

    zhuhai = await seedEvent(repositories, { name: '2026 珠海十公里', city: '珠海', start_date: '2026-12-06' })
    await seedCategory(repositories, zhuhai.id, { name: '十公里', distance_km: 10 })

    shenzhen = await seedEvent(repositories, { name: '2026 深圳半程马拉松', city: '深圳', start_date: '2026-12-13' })
    await seedCategory(repositories, shenzhen.id, { name: '半程马拉松', distance_km: 21.0975 })

    deletedEvent = await seedEvent(repositories, { name: '2026 东莞半程马拉松', city: '东莞', start_date: '2026-11-01' })
    await seedCategory(repositories, deletedEvent.id, { name: '半程马拉松', distance_km: 21.0975 })
    await repositories.events.softDeleteEvent(deletedEvent.id)

    await repositories.userEvents.favorite(zhuhai.id)
    await repositories.userEvents.favorite(deletedEvent.id)
    await repositories.userEvents.setRegistered(guangzhou.id, { category_id: halfCategory.id })
    await repositories.userEvents.setSelected(shenzhen.id, {})
    await repositories.userEvents.setCompleted(guangzhou.id, { category_id: fullCategory.id })
  })

  after(async () => {
    await scene.close()
    cleanupTempDirs()
  })

  test('收藏列表排除已软删除赛事并按开始日期升序', async () => {
    const cards = await listFavoriteEvents({ repositories })
    assert.equal(cards.length, 1)
    assert.equal(cards[0].name, '2026 珠海十公里')
    assert.equal(cards[0].isFavorite, true)
    assert.ok(!cards.some((card) => card.id === deletedEvent.id))
  })

  test('收藏列表带项目标签与收藏时间', async () => {
    const cards = await listFavoriteEvents({ repositories })
    assert.deepEqual(cards[0].projectTags.map((tag) => tag.label), ['十公里'])
    assert.match(cards[0].favoritedAt, /^\d{4}-\d{2}-\d{2}T/)
  })

  test('报名计划按赛事聚合，并带项目级状态', async () => {
    const cards = await listPlanEvents({ repositories })
    assert.equal(cards.length, 2)
    assert.deepEqual(
      cards.map((card) => card.name),
      ['2026 深圳半程马拉松', '2026 广州马拉松']
    )
    const guangzhouCard = cards.find((card) => card.id === guangzhou.id)
    assert.deepEqual(
      guangzhouCard.plans.map((plan) => `${plan.categoryName}:${plan.status}`),
      ['半程马拉松:registered', '马拉松:completed']
    )
    assert.equal(guangzhouCard.planSummary, '半程马拉松 · 已报名；马拉松 · 已完赛')
  })

  test('只有收藏关系的赛事不会出现在报名计划里', async () => {
    const cards = await listPlanEvents({ repositories })
    assert.ok(!cards.some((card) => card.id === zhuhai.id))
  })

  test('数量统计按仍然存在的赛事计（与列表口径一致）', async () => {
    // 收藏里有 1 场已被软删除，列表只展示 1 场，计数也应为 1
    assert.equal(await countFavoriteEvents(repositories), 1)
    // 报名关系 3 条但只涉及 2 场赛事（广州两项目 + 深圳）
    assert.equal(await countPlanEvents(repositories), 2)
  })

  test('无数据时返回空数组而不是报错', async () => {
    const emptyScene = await createRunningScene({ prefix: 'runtrace-profile-events-empty-' })
    try {
      assert.deepEqual(await listFavoriteEvents({ repositories: emptyScene.repos }), [])
      assert.deepEqual(await listPlanEvents({ repositories: emptyScene.repos }), [])
      assert.equal(await countFavoriteEvents(emptyScene.repos), 0)
      assert.equal(await countPlanEvents(emptyScene.repos), 0)
    } finally {
      await emptyScene.close()
    }
  })
})
