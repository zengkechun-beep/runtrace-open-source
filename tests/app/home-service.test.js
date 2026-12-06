/**
 * 第十一阶段：首页数据聚合服务。
 *
 * 全部基于真实 SQLite（临时库），不 mock Repository。
 */
import assert from 'node:assert/strict'
import { after, before, describe, test } from 'node:test'

import { seedCategory, seedEvent, seedRecord } from '../support/repository-fixture.js'
import { createRunningScene } from '../support/running-fixture.js'
import { cleanupTempDirs } from '../support/temp-db.js'
import {
  HOME_LIMITS,
  buildCityEntries,
  buildFootprint,
  buildHomeRecord,
  loadHomeData,
  todayDateOnly
} from '../../services/home/home-service.js'
import { computeStats } from '../../services/running/stats-service.js'

const TODAY = '2026-11-18'

describe('首页数据聚合（第十一阶段）', () => {
  let scene
  let repositories
  let guangzhouEvent
  let zhuhaiEvent
  let pastEvent
  let shenzhenEvent

  before(async () => {
    scene = await createRunningScene({ prefix: 'runtrace-home-' })
    repositories = scene.repos

    guangzhouEvent = await seedEvent(repositories, {
      name: '2026 广州马拉松',
      city: '广州',
      start_date: '2026-12-20',
      end_date: '2026-12-20'
    })
    await seedCategory(repositories, guangzhouEvent.id, { name: '马拉松', distance_km: 42.195 })
    await seedCategory(repositories, guangzhouEvent.id, {
      name: '半程马拉松',
      distance_km: 21.0975,
      registration_status: 'open'
    })

    zhuhaiEvent = await seedEvent(repositories, {
      name: '2026 珠海十公里',
      city: '珠海',
      start_date: '2026-12-06',
      end_date: '2026-12-06',
      event_status: 'upcoming'
    })
    await seedCategory(repositories, zhuhaiEvent.id, { name: '十公里', distance_km: 10 })

    shenzhenEvent = await seedEvent(repositories, {
      name: '2026 深圳半程马拉松',
      city: '深圳',
      start_date: '2026-12-13',
      end_date: '2026-12-13'
    })
    await seedCategory(repositories, shenzhenEvent.id, { name: '半程马拉松', distance_km: 21.0975 })

    // 已结束赛事：不应出现在首页推荐里
    pastEvent = await seedEvent(repositories, {
      name: '2025 佛山五公里',
      city: '佛山',
      start_date: '2025-05-01',
      end_date: '2025-05-01',
      event_status: 'completed'
    })

    await repositories.userEvents.favorite(zhuhaiEvent.id, { notes: '首页收藏标记' })

    await seedRecord(repositories, {
      event_name: '2026 北京马拉松',
      city: '北京',
      race_date: '2026-10-18',
      project_name: '马拉松',
      distance_km: 42.195,
      finish_time_seconds: 13200
    })
    await seedRecord(repositories, {
      event_name: '2025 上海半程马拉松',
      city: '上海',
      race_date: '2025-04-20',
      project_name: '半程马拉松',
      distance_km: 21.0975,
      finish_time_seconds: 6000
    })
    await seedRecord(repositories, {
      event_name: '2025 北京马拉松',
      city: '北京',
      race_date: '2025-09-01',
      project_name: '马拉松',
      distance_km: 42.195,
      finish_time_seconds: 14000
    })
  })

  after(async () => {
    await scene.close()
    cleanupTempDirs()
  })

  test('推荐赛事只含今天及以后、按开始日期升序且不超过上限', async () => {
    const data = await loadHomeData({ repositories, today: TODAY })
    assert.equal(data.recommended.length, HOME_LIMITS.recommended)
    assert.deepEqual(
      data.recommended.map((card) => card.name),
      ['2026 珠海十公里', '2026 深圳半程马拉松', '2026 广州马拉松']
    )
    assert.ok(data.recommended.every((card) => card.startDate >= TODAY))
    assert.ok(!data.recommended.some((card) => card.name === pastEvent.name))
  })

  test('推荐赛事带项目标签与收藏状态', async () => {
    const data = await loadHomeData({ repositories, today: TODAY })
    const zhuhai = data.recommended.find((card) => card.id === zhuhaiEvent.id)
    const guangzhou = data.recommended.find((card) => card.id === guangzhouEvent.id)
    assert.equal(zhuhai.isFavorite, true)
    assert.deepEqual(zhuhai.projectTags.map((tag) => tag.label), ['十公里'])
    assert.equal(guangzhou.isFavorite, false)
    assert.deepEqual(guangzhou.projectTags.map((tag) => tag.label), ['马拉松', '半程马拉松'])
  })

  test('推荐总数统计的是未来赛事数量', async () => {
    const data = await loadHomeData({ repositories, today: TODAY })
    assert.equal(data.recommendedTotal, 3)
    assert.equal(data.hasEvents, true)
  })

  test('个人统计与 Repository 真实数据一致', async () => {
    const data = await loadHomeData({ repositories, today: TODAY })
    const expected = await computeStats({ repositories })
    assert.equal(data.stats.totalRuns, expected.totalRuns)
    assert.equal(data.stats.cityCount, expected.cityCount)
    assert.equal(data.stats.totalDistanceKilometers, expected.totalDistanceKilometers)
    assert.equal(data.statsView.totalRuns, String(expected.totalRuns))
    assert.equal(data.hasRecords, true)
  })

  test('最近完赛记录最多三条且带格式化成绩', async () => {
    const data = await loadHomeData({ repositories, today: TODAY })
    assert.equal(data.recentRecords.length, HOME_LIMITS.recentRecords)
    assert.equal(data.recentRecords[0].eventName, '2026 北京马拉松')
    assert.equal(data.recentRecords[0].timeText, '03:40:00')
    assert.equal(data.recentRecords[0].distanceText, '42.195 km')
    assert.equal(data.recentRecords[0].dateText, '2026-10-18')
  })

  test('跑马足迹按城市去重计数并按次数排序', async () => {
    const data = await loadHomeData({ repositories, today: TODAY })
    assert.deepEqual(data.footprint.cities, [
      { city: '北京', count: 2 },
      { city: '上海', count: 1 }
    ])
    assert.equal(data.footprint.totalCities, 2)
    assert.equal(data.footprint.totalRecords, 3)
  })

  test('城市入口覆盖广东 21 市并带赛事数量', async () => {
    const data = await loadHomeData({ repositories, today: TODAY })
    assert.equal(data.cityEntries.length, 21)
    const counts = Object.fromEntries(data.cityEntries.map((entry) => [entry.city, entry.count]))
    assert.equal(counts['广州'], 1)
    assert.equal(counts['珠海'], 1)
    assert.equal(counts['深圳'], 1)
    assert.equal(counts['佛山'], 0)
    assert.equal(counts['中山'], 0)
  })

  test('城市入口会补充数据中出现但不在固定列表里的城市', () => {
    const entries = buildCityEntries([{ city: '广州' }, { city: '香港' }, { city: '  ' }, { city: '香港' }])
    const hongkong = entries.find((entry) => entry.city === '香港')
    assert.ok(hongkong)
    assert.equal(hongkong.count, 2)
    assert.equal(entries.length, 22)
  })

  test('足迹只取前 N 个城市且忽略空城市', () => {
    const footprint = buildFootprint(
      [
        { city: '广州' },
        { city: '深圳' },
        { city: '广州' },
        { city: '' },
        { city: null },
        { city: '深圳' },
        { city: '珠海' }
      ],
      { limit: 2 }
    )
    assert.equal(footprint.totalCities, 3)
    assert.deepEqual(footprint.cities.map((item) => item.city), ['广州', '深圳'])
    assert.equal(footprint.totalRecords, 7)
  })

  test('记录展示模型对缺失成绩给出占位符', () => {
    const view = buildHomeRecord({
      id: 'record-1',
      event_name: '',
      race_date: null,
      project_name: '',
      distance_km: null,
      finish_time_seconds: null
    })
    assert.equal(view.eventName, '未命名赛事')
    assert.equal(view.dateText, '—')
    assert.equal(view.distanceText, '—')
    assert.equal(view.timeText, '—')
  })

  test('todayDateOnly 返回 YYYY-MM-DD', () => {
    assert.match(todayDateOnly(new Date('2026-01-02T03:04:05Z')), /^\d{4}-\d{2}-\d{2}$/)
  })
})

describe('首页空数据状态（第十一阶段）', () => {
  let scene

  before(async () => {
    scene = await createRunningScene({ prefix: 'runtrace-home-empty-' })
  })

  after(async () => {
    await scene.close()
    cleanupTempDirs()
  })

  test('无赛事无成绩时各区块为空且 hasRecords/hasEvents 为 false', async () => {
    const data = await loadHomeData({ repositories: scene.repos, today: TODAY })
    assert.deepEqual(data.recommended, [])
    assert.equal(data.recommendedTotal, 0)
    assert.deepEqual(data.recentRecords, [])
    assert.deepEqual(data.footprint.cities, [])
    assert.equal(data.footprint.totalCities, 0)
    assert.equal(data.cityEntries.length, 21)
    assert.ok(data.cityEntries.every((entry) => entry.count === 0))
    assert.equal(data.hasRecords, false)
    assert.equal(data.hasEvents, false)
    assert.equal(data.stats.totalRuns, 0)
  })

  test('缺少 repositories 时明确报错', async () => {
    await assert.rejects(() => loadHomeData({ repositories: null }), /需要 repositories/)
  })
})
