/**
 * 第八阶段：赛事列表、搜索、筛选与分页。
 *
 * 全部基于真实 SQLite 文件（NodeSqliteDriver），不使用 mock Repository。
 */

import assert from 'node:assert/strict'
import { after, before, describe, test } from 'node:test'

import { cleanupTempDirs } from '../support/temp-db.js'
import { createEventsScene, seedGuangdongEvents } from '../support/events-fixture.js'
import { listEventCards } from '../../services/events/event-service.js'

const TODAY = '2026-11-17'
const PAGE = { limit: 50, offset: 0 }

let scene
let seed

before(async () => {
  scene = await createEventsScene()
  seed = await seedGuangdongEvents(scene.repos)
})

after(async () => {
  await scene.close()
  cleanupTempDirs()
})

function names(result) {
  return result.events.map((event) => event.name)
}

describe('赛事列表', () => {
  test('默认按比赛日期升序返回数据库中的全部赛事', async () => {
    const result = await listEventCards(scene.repos, PAGE, { today: TODAY })

    assert.equal(result.total, 6)
    assert.equal(result.hasMore, false)
    assert.deepEqual(names(result), [
      '2025 东莞马拉松',
      '2026 佛山 5 公里欢乐跑',
      '2026 珠海 10 公里精英赛',
      '2026 广州马拉松',
      '2026 中山半程马拉松',
      '2026 深圳马拉松'
    ])
  })

  test('已结束赛事仍然可以查看，并带出赛事状态文案', async () => {
    const result = await listEventCards(scene.repos, PAGE, { today: TODAY })
    const dongguan = result.events.find((event) => event.name === '2025 东莞马拉松')

    assert.ok(dongguan, '已结束赛事应出现在列表中')
    assert.equal(dongguan.eventStatusLabel, '已结束')
    assert.equal(dongguan.dateText, '2025-03-02')
    assert.equal(dongguan.city, '东莞')
  })

  test('按名称关键词搜索，结果来自数据库而不是已加载列表', async () => {
    const result = await listEventCards(
      scene.repos,
      { ...PAGE, keyword: '马拉松' },
      { today: TODAY }
    )

    assert.equal(result.total, 4)
    assert.deepEqual(names(result), [
      '2025 东莞马拉松',
      '2026 广州马拉松',
      '2026 中山半程马拉松',
      '2026 深圳马拉松'
    ])
  })

  test('搜索无结果时返回空列表而不是全部数据', async () => {
    const result = await listEventCards(
      scene.repos,
      { ...PAGE, keyword: '不存在的赛事名称' },
      { today: TODAY }
    )

    assert.equal(result.total, 0)
    assert.deepEqual(result.events, [])
    assert.equal(result.hasMore, false)
  })

  test('分页不重复、不遗漏：逐页拼接等于完整列表', async () => {
    const full = await listEventCards(scene.repos, PAGE, { today: TODAY })
    const first = await listEventCards(scene.repos, { limit: 2, offset: 0 }, { today: TODAY })
    const second = await listEventCards(scene.repos, { limit: 2, offset: 2 }, { today: TODAY })
    const third = await listEventCards(scene.repos, { limit: 2, offset: 4 }, { today: TODAY })

    const paged = first.events.concat(second.events, third.events)

    assert.equal(paged.length, full.events.length)
    assert.deepEqual(
      paged.map((event) => event.id),
      full.events.map((event) => event.id)
    )
    assert.equal(new Set(paged.map((event) => event.id)).size, paged.length)
  })

  test('分页 hasMore 标记与总条数一致', async () => {
    const first = await listEventCards(scene.repos, { limit: 2, offset: 0 }, { today: TODAY })
    const last = await listEventCards(scene.repos, { limit: 2, offset: 4 }, { today: TODAY })
    const beyond = await listEventCards(scene.repos, { limit: 2, offset: 8 }, { today: TODAY })

    assert.equal(first.hasMore, true)
    assert.equal(last.hasMore, false)
    assert.equal(first.total, 6)
    assert.deepEqual(beyond.events, [])
    assert.equal(beyond.total, 6)
  })
})

describe('赛事筛选', () => {
  test('按城市筛选', async () => {
    const result = await listEventCards(scene.repos, { ...PAGE, city: '广州' }, { today: TODAY })

    assert.equal(result.total, 1)
    assert.deepEqual(names(result), ['2026 广州马拉松'])
  })

  test('按自定义日期范围筛选（起止都在 SQL 内生效）', async () => {
    const result = await listEventCards(
      scene.repos,
      { ...PAGE, datePreset: 'custom', dateFrom: '2026-11-01', dateTo: '2026-11-30' },
      { today: TODAY }
    )

    assert.equal(result.total, 2)
    assert.deepEqual(names(result), ['2026 广州马拉松', '2026 中山半程马拉松'])
  })

  test('日期预设：即将举办与本月', async () => {
    const upcoming = await listEventCards(
      scene.repos,
      { ...PAGE, datePreset: 'upcoming' },
      { today: '2026-11-01' }
    )
    const thisMonth = await listEventCards(
      scene.repos,
      { ...PAGE, datePreset: 'this_month' },
      { today: TODAY }
    )

    assert.deepEqual(names(upcoming), [
      '2026 广州马拉松',
      '2026 中山半程马拉松',
      '2026 深圳马拉松'
    ])
    assert.deepEqual(names(thisMonth), ['2026 广州马拉松', '2026 中山半程马拉松'])
  })

  test('按项目距离筛选（全马 / 10km / 5km / 其他）', async () => {
    const marathon = await listEventCards(scene.repos, { ...PAGE, distance: 'marathon' }, { today: TODAY })
    const tenK = await listEventCards(scene.repos, { ...PAGE, distance: 'ten_k' }, { today: TODAY })
    const fiveK = await listEventCards(scene.repos, { ...PAGE, distance: 'five_k' }, { today: TODAY })
    const other = await listEventCards(scene.repos, { ...PAGE, distance: 'other' }, { today: TODAY })

    assert.deepEqual(names(marathon), ['2025 东莞马拉松', '2026 广州马拉松'])
    assert.deepEqual(names(tenK), ['2026 珠海 10 公里精英赛'])
    assert.deepEqual(names(fiveK), ['2026 佛山 5 公里欢乐跑', '2026 中山半程马拉松'])
    assert.deepEqual(names(other), ['2026 深圳马拉松'])
  })

  test('按项目报名状态筛选', async () => {
    const open = await listEventCards(scene.repos, { ...PAGE, registrationStatus: 'open' }, { today: TODAY })
    const closed = await listEventCards(
      scene.repos,
      { ...PAGE, registrationStatus: 'closed' },
      { today: TODAY }
    )
    const notStarted = await listEventCards(
      scene.repos,
      { ...PAGE, registrationStatus: 'not_started' },
      { today: TODAY }
    )
    const drawPending = await listEventCards(
      scene.repos,
      { ...PAGE, registrationStatus: 'draw_pending' },
      { today: TODAY }
    )

    assert.deepEqual(names(open), ['2026 珠海 10 公里精英赛', '2026 广州马拉松', '2026 中山半程马拉松'])
    assert.deepEqual(names(closed), ['2025 东莞马拉松', '2026 佛山 5 公里欢乐跑', '2026 广州马拉松'])
    assert.deepEqual(names(notStarted), ['2026 深圳马拉松'])
    assert.deepEqual(names(drawPending), ['2026 深圳马拉松'])
  })

  test('多条件组合筛选', async () => {
    const cityAndHalf = await listEventCards(
      scene.repos,
      { ...PAGE, city: '广州', distance: 'half_marathon' },
      { today: TODAY }
    )
    const cityAndClosed = await listEventCards(
      scene.repos,
      { ...PAGE, city: '广州', registrationStatus: 'closed' },
      { today: TODAY }
    )
    const fiveKOpen = await listEventCards(
      scene.repos,
      { ...PAGE, distance: 'five_k', registrationStatus: 'open' },
      { today: TODAY }
    )

    assert.deepEqual(names(cityAndHalf), ['2026 广州马拉松'])
    assert.deepEqual(names(cityAndClosed), ['2026 广州马拉松'])
    assert.deepEqual(names(fiveKOpen), ['2026 中山半程马拉松'])
  })

  test('多项目赛事按项目筛选时只出现一次，不被拆成多场', async () => {
    const result = await listEventCards(scene.repos, { ...PAGE, distance: 'five_k' }, { today: TODAY })
    const ids = result.events.map((event) => event.id)

    assert.equal(result.total, 2)
    assert.equal(new Set(ids).size, ids.length)
    assert.equal(ids.filter((id) => id === seed.zhongshan.event.id).length, 1)
  })

  test('清空筛选条件后恢复完整列表', async () => {
    const filtered = await listEventCards(
      scene.repos,
      { ...PAGE, city: '珠海', distance: 'ten_k', registrationStatus: 'open' },
      { today: TODAY }
    )
    const cleared = await listEventCards(scene.repos, { limit: 50, offset: 0 }, { today: TODAY })

    assert.equal(filtered.total, 1)
    assert.equal(cleared.total, 6)
    assert.deepEqual(names(cleared), [
      '2025 东莞马拉松',
      '2026 佛山 5 公里欢乐跑',
      '2026 珠海 10 公里精英赛',
      '2026 广州马拉松',
      '2026 中山半程马拉松',
      '2026 深圳马拉松'
    ])
  })
})
