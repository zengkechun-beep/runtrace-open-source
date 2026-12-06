/**
 * RaceRecordRepository 组合筛选回归测试（真实 SQLite 文件）。
 *
 * 背景：早期 listRecords() 在传入 year 时直接转调 findByYear()，
 * 导致 city / projectName / eventId 被静默忽略。
 * 修复后所有条件都在同一条 SQL 的 WHERE 中完成，排序与分页位于筛选之后。
 */

import assert from 'node:assert/strict'
import { after, before, describe, test } from 'node:test'

import { DatabaseValidationError } from '../../../db/utils/errors.js'
import { cleanupTempDirs } from '../../support/temp-db.js'
import { createRepositoryScene, seedRecord } from '../../support/repository-fixture.js'

/** [键, 比赛日期, 城市, 项目名] —— 多年份、多城市、多项目故意交错 */
const RECORDS = [
  ['A', '2026-04-12', '上海', '全马'],
  ['B', '2025-11-02', '北京', '半马'],
  ['C', '2026-10-18', '北京', '全马'],
  ['D', '2025-03-05', '上海', '半马'],
  ['E', '2024-12-01', '上海', '半马'],
  ['F', '2026-01-20', '上海', '半马'],
  ['G', '2025-07-07', '北京', '全马'],
  ['H', '2024-05-06', '北京', '全马']
]

/** 插入顺序与日期顺序无关，避免测试依赖插入顺序 */
const INSERT_ORDER = ['C', 'D', 'F', 'H', 'A', 'B', 'E', 'G']

let scene
let repos
const ids = new Map()

before(async () => {
  scene = await createRepositoryScene({ prefix: 'runtrace-record-filter-' })
  repos = scene.repos

  const byKey = new Map(RECORDS.map(([key, raceDate, city, projectName]) => [key, { raceDate, city, projectName }]))
  for (const key of INSERT_ORDER) {
    const { raceDate, city, projectName } = byKey.get(key)
    const record = await seedRecord(repos, {
      event_name: `${raceDate.slice(0, 4)} ${city}${projectName}赛事`,
      city,
      province: city === '北京' ? '北京' : '上海',
      race_date: raceDate,
      project_name: projectName,
      distance_km: projectName === '全马' ? 42.195 : 21.0975
    })
    ids.set(key, record.id)
  }
})

after(async () => {
  await scene.close()
  cleanupTempDirs()
})

const idsOf = (rows) => rows.map((row) => row.id)
const pick = (keys) => keys.map((key) => ids.get(key))

describe('RaceRecordRepository 组合筛选', () => {
  test('只传 year', async () => {
    const rows = await repos.raceRecords.listRecords({ year: '2026' })
    assert.deepEqual(idsOf(rows), pick(['C', 'A', 'F']))
    assert.equal(rows.every((row) => row.race_date.startsWith('2026-')), true)
  })

  test('只传 city', async () => {
    const rows = await repos.raceRecords.listRecords({ city: '上海' })
    assert.deepEqual(idsOf(rows), pick(['A', 'F', 'D', 'E']))
    assert.equal(rows.every((row) => row.city === '上海'), true)
  })

  test('只传 projectName', async () => {
    const rows = await repos.raceRecords.listRecords({ projectName: '全马' })
    assert.deepEqual(idsOf(rows), pick(['C', 'A', 'G', 'H']))
    assert.equal(rows.every((row) => row.project_name === '全马'), true)
  })

  test('year + city 组合', async () => {
    const rows = await repos.raceRecords.listRecords({ year: '2026', city: '上海' })
    assert.deepEqual(idsOf(rows), pick(['A', 'F']))
  })

  test('year + projectName 组合', async () => {
    const rows = await repos.raceRecords.listRecords({ year: '2026', projectName: '全马' })
    assert.deepEqual(idsOf(rows), pick(['C', 'A']))
  })

  test('city + projectName 组合', async () => {
    const rows = await repos.raceRecords.listRecords({ city: '上海', projectName: '全马' })
    assert.deepEqual(idsOf(rows), pick(['A']))
  })

  test('year + city + projectName 组合', async () => {
    const rows = await repos.raceRecords.listRecords({
      year: '2026',
      city: '上海',
      projectName: '全马'
    })
    assert.deepEqual(idsOf(rows), pick(['A']))

    const combinedYear = await repos.raceRecords.listRecords({
      year: 2025,
      city: '北京',
      projectName: '半马'
    })
    assert.deepEqual(idsOf(combinedYear), pick(['B']))
  })

  test('不存在的组合条件返回空数组', async () => {
    assert.deepEqual(await repos.raceRecords.listRecords({ year: '2023', city: '上海' }), [])
    assert.deepEqual(await repos.raceRecords.listRecords({ year: '2026', city: '广州' }), [])
    assert.deepEqual(
      await repos.raceRecords.listRecords({ year: '2026', city: '上海', projectName: '10公里' }),
      []
    )
  })

  test('组合条件与分页同时使用：第一页、第二页正确', async () => {
    const firstPage = await repos.raceRecords.listRecords({ year: '2026', limit: 2, offset: 0 })
    assert.deepEqual(idsOf(firstPage), pick(['C', 'A']))

    const secondPage = await repos.raceRecords.listRecords({ year: '2026', limit: 2, offset: 2 })
    assert.deepEqual(idsOf(secondPage), pick(['F']))

    const cityPage = await repos.raceRecords.listRecords({ city: '上海', projectName: '半马', limit: 2 })
    assert.deepEqual(idsOf(cityPage), pick(['F', 'D']))
  })

  test('分页结果不重复、不遗漏', async () => {
    const full = await repos.raceRecords.listRecords({ year: '2026' })
    const pages = []
    for (const offset of [0, 2, 4]) {
      pages.push(await repos.raceRecords.listRecords({ year: '2026', limit: 2, offset }))
    }
    const flattened = idsOf(pages.flat())
    assert.equal(new Set(flattened).size, flattened.length)
    assert.deepEqual([...flattened].sort(), idsOf(full).sort())
  })

  test('删除的成绩默认不出现在组合查询中，includeDeleted 可包含', async () => {
    const record = await seedRecord(repos, {
      event_name: '2026 待删除上海全马',
      city: '上海',
      race_date: '2026-02-02',
      project_name: '全马',
      distance_km: 42.195
    })

    assert.equal(
      (await repos.raceRecords.listRecords({ year: '2026', city: '上海' })).some(
        (row) => row.id === record.id
      ),
      true
    )

    await repos.raceRecords.softDeleteRecord(record.id)

    const active = await repos.raceRecords.listRecords({ year: '2026', city: '上海' })
    assert.equal(active.some((row) => row.id === record.id), false)

    const withDeleted = await repos.raceRecords.listRecords({
      year: '2026',
      city: '上海',
      includeDeleted: true
    })
    assert.equal(withDeleted.some((row) => row.id === record.id), true)
  })

  test('findByYear 行为保持不变（年份校验、排序、分页）', async () => {
    const rows = await repos.raceRecords.findByYear('2026')
    assert.deepEqual(idsOf(rows), pick(['C', 'A', 'F']))

    const paged = await repos.raceRecords.findByYear('2026', { limit: 2, offset: 1 })
    assert.deepEqual(idsOf(paged), pick(['A', 'F']))

    await assert.rejects(
      () => repos.raceRecords.findByYear('26'),
      (error) => error instanceof DatabaseValidationError && /4 位数字/.test(error.message)
    )
  })
})
