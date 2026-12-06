/**
 * EventRepository 日期筛选与分页回归测试（真实 SQLite 文件）。
 *
 * 背景：早期实现把日期上界与 LIMIT / OFFSET 放在 JavaScript 里处理
 * （先由 SQL 取下界之后的全部行，再在内存过滤、切片），
 * 本次修复后所有筛选条件都先由 SQLite 完成，再在数据库层分页。
 */

import assert from 'node:assert/strict'
import { after, before, describe, test } from 'node:test'

import { DatabaseValidationError } from '../../../db/utils/errors.js'
import { cleanupTempDirs } from '../../support/temp-db.js'
import { createRepositoryScene, seedEvent } from '../../support/repository-fixture.js'

const RANGE_FROM = '2026-03-01'
const RANGE_TO = '2026-07-31'

/** 日期范围内（含两端）的赛事：日期、名称、城市 */
const IN_RANGE = [
  ['2026-03-05', '2026 无锡马拉松', '无锡'],
  ['2026-04-12', '2026 武汉马拉松', '武汉'],
  ['2026-05-20', '2026 兰州马拉松', '兰州'],
  ['2026-06-18', '2026 贵阳马拉松', '贵阳'],
  ['2026-07-31', '2026 哈尔滨马拉松', '哈尔滨']
]

/** 日期范围外的赛事：故意与范围内日期交错，干扰排序结果 */
const OUT_OF_RANGE = [
  ['2026-01-15', '2026 厦门马拉松', '厦门'],
  ['2026-02-28', '2026 眉山马拉松', '眉山'],
  ['2026-08-01', '2026 六盘水马拉松', '六盘水'],
  ['2026-09-09', '2026 衡水湖马拉松', '衡水']
]

let scene
let repos
let inRangeIds
let outOfRangeIds
const idsByDate = new Map()

before(async () => {
  scene = await createRepositoryScene({ prefix: 'runtrace-events-page-' })
  repos = scene.repos

  // 插入顺序故意与日期顺序不同，避免测试依赖插入顺序
  const ordered = [...OUT_OF_RANGE, ...IN_RANGE].sort((left, right) =>
    left[0] < right[0] ? -1 : left[0] > right[0] ? 1 : 0
  )
  for (const [startDate, name, city] of ordered) {
    const event = await seedEvent(repos, { name, city, start_date: startDate })
    idsByDate.set(startDate, event.id)
  }

  // 没有开始日期的赛事：任何日期范围都不应包含它
  const undated = await seedEvent(repos, {
    name: '日期待定赛事',
    city: '待定',
    start_date: null
  })
  idsByDate.set('null', undated.id)

  // 另一座城市的赛事（日期在主范围之外），用于「城市 + 日期范围 + 分页」组合验证
  for (const [startDate, name] of [
    ['2026-08-02', '2026 上海夏季跑'],
    ['2026-08-05', '2026 上海半程马拉松'],
    ['2026-08-06', '2026 上海10公里精英赛']
  ]) {
    const event = await seedEvent(repos, { name, city: '上海', start_date: startDate })
    idsByDate.set(`sh:${startDate}`, event.id)
  }

  inRangeIds = IN_RANGE.map(([startDate]) => idsByDate.get(startDate))
  outOfRangeIds = OUT_OF_RANGE.map(([startDate]) => idsByDate.get(startDate))
})

after(async () => {
  await scene.close()
  cleanupTempDirs()
})

const idsOf = (rows) => rows.map((row) => row.id)

describe('EventRepository 日期筛选与分页', () => {
  test('日期上下界同时存在时，SQL 同时应用两端条件', async () => {
    const rows = await repos.events.listEvents({
      startDateFrom: RANGE_FROM,
      startDateTo: RANGE_TO
    })
    assert.deepEqual(idsOf(rows), inRangeIds)
    assert.equal(
      rows.every((row) => row.start_date >= RANGE_FROM && row.start_date <= RANGE_TO),
      true
    )
  })

  test('范围内记录数大于分页大小时，第一页返回正确', async () => {
    const page1 = await repos.events.listEvents({
      startDateFrom: RANGE_FROM,
      startDateTo: RANGE_TO,
      limit: 2,
      offset: 0
    })
    assert.equal(page1.length, 2)
    assert.deepEqual(idsOf(page1), [inRangeIds[0], inRangeIds[1]])
  })

  test('范围内记录数大于分页大小时，第二页返回正确', async () => {
    const page2 = await repos.events.listEvents({
      startDateFrom: RANGE_FROM,
      startDateTo: RANGE_TO,
      limit: 2,
      offset: 2
    })
    assert.deepEqual(idsOf(page2), [inRangeIds[2], inRangeIds[3]])
  })

  test('最后一页返回剩余记录', async () => {
    const lastPage = await repos.events.listEvents({
      startDateFrom: RANGE_FROM,
      startDateTo: RANGE_TO,
      limit: 2,
      offset: 4
    })
    assert.deepEqual(idsOf(lastPage), [inRangeIds[4]])
  })

  test('分页结果没有重复记录', async () => {
    const pages = []
    for (const offset of [0, 2, 4]) {
      pages.push(
        await repos.events.listEvents({
          startDateFrom: RANGE_FROM,
          startDateTo: RANGE_TO,
          limit: 2,
          offset
        })
      )
    }
    const flattened = idsOf(pages.flat())
    assert.equal(new Set(flattened).size, flattened.length)
    assert.equal(flattened.length, inRangeIds.length)
  })

  test('分页结果没有遗漏符合条件的记录', async () => {
    const pages = []
    for (const offset of [0, 2, 4]) {
      pages.push(
        await repos.events.listEvents({
          startDateFrom: RANGE_FROM,
          startDateTo: RANGE_TO,
          limit: 2,
          offset
        })
      )
    }
    const paged = idsOf(pages.flat()).sort()
    const expected = [...inRangeIds].sort()
    assert.deepEqual(paged, expected)
  })

  test('日期范围外的记录不会出现在任何一页结果中', async () => {
    const pages = []
    for (const offset of [0, 2, 4]) {
      pages.push(
        await repos.events.listEvents({
          startDateFrom: RANGE_FROM,
          startDateTo: RANGE_TO,
          limit: 2,
          offset
        })
      )
    }
    const returned = new Set(idsOf(pages.flat()))
    for (const id of outOfRangeIds) {
      assert.equal(returned.has(id), false)
    }
    assert.equal(returned.has(idsByDate.get('null')), false)
  })

  test('范围外记录穿插在排序结果中也不会挤占分页位置', async () => {
    // 旧实现「先按排序取行、再在内存过滤分页」时，
    // 2026-01-15 / 2026-02-28 这类范围外记录会占据结果的前几行，
    // 修复后它们必须在 SQL 阶段就被排除，第一页的第一条必须是范围内最早的赛事。
    const firstPage = await repos.events.listEvents({
      startDateFrom: RANGE_FROM,
      startDateTo: RANGE_TO,
      limit: 1,
      offset: 0
    })
    assert.deepEqual(idsOf(firstPage), [idsByDate.get('2026-03-05')])
    assert.equal(firstPage[0].start_date, '2026-03-05')
  })

  test('offset 超过范围内记录总数时返回空数组', async () => {
    const rows = await repos.events.listEvents({
      startDateFrom: RANGE_FROM,
      startDateTo: RANGE_TO,
      limit: 2,
      offset: 50
    })
    assert.deepEqual(rows, [])
  })

  test('只传下界时按 start_date >= 下界筛选', async () => {
    const rows = await repos.events.listEvents({ startDateFrom: '2026-07-31' })
    assert.equal(rows.every((row) => row.start_date >= '2026-07-31'), true)
    assert.equal(idsOf(rows).includes(idsByDate.get('2026-07-31')), true)
    assert.equal(idsOf(rows).includes(idsByDate.get('2026-06-18')), false)
  })

  test('只传上界时按 start_date <= 上界筛选', async () => {
    const rows = await repos.events.listEvents({ startDateTo: '2026-02-28' })
    assert.equal(rows.every((row) => row.start_date <= '2026-02-28'), true)
    assert.deepEqual(idsOf(rows), [
      idsByDate.get('2026-01-15'),
      idsByDate.get('2026-02-28')
    ])
  })

  test('城市筛选与日期范围、分页组合时结果正确', async () => {
    const all = await repos.events.listEvents({
      city: '上海',
      startDateFrom: '2026-08-01',
      startDateTo: '2026-08-31'
    })
    assert.deepEqual(idsOf(all), [
      idsByDate.get('sh:2026-08-02'),
      idsByDate.get('sh:2026-08-05'),
      idsByDate.get('sh:2026-08-06')
    ])

    const second = await repos.events.listEvents({
      city: '上海',
      startDateFrom: '2026-08-01',
      startDateTo: '2026-08-31',
      limit: 1,
      offset: 1
    })
    assert.deepEqual(idsOf(second), [idsByDate.get('sh:2026-08-05')])
  })

  test('下界大于上界时明确报错', async () => {
    await assert.rejects(
      () =>
        repos.events.listEvents({
          startDateFrom: '2026-08-01',
          startDateTo: '2026-03-01'
        }),
      (error) => error instanceof DatabaseValidationError && /下界不能大于上界/.test(error.message)
    )
  })

  test('非法日期格式被拒绝，不会退化成字符串比较', async () => {
    await assert.rejects(
      () => repos.events.listEvents({ startDateFrom: '2026/03/01' }),
      (error) => error instanceof DatabaseValidationError
    )
  })

  test('分页不改变筛选结果：limit 只影响返回条数', async () => {
    const full = await repos.events.listEvents({
      startDateFrom: RANGE_FROM,
      startDateTo: RANGE_TO
    })
    const limited = await repos.events.listEvents({
      startDateFrom: RANGE_FROM,
      startDateTo: RANGE_TO,
      limit: 3
    })
    assert.deepEqual(idsOf(limited), idsOf(full).slice(0, 3))
  })
})
