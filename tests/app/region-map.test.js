/**
 * 第十二阶段：跑马足迹（地区聚合 + 归一化 + 地图服务 + 地区筛选列表）。
 *
 * 全部使用真实 SQLite 文件（临时目录），不 mock Repository。
 */

import assert from 'node:assert/strict'
import { after, before, describe, test } from 'node:test'

import { cleanupTempDirs } from '../support/temp-db.js'
import { seedCategory, seedEvent, seedRecord } from '../support/repository-fixture.js'
import { createRunningScene } from '../support/running-fixture.js'
import {
  GUANGDONG_CITIES,
  MUNICIPALITIES,
  cityAliases,
  normalizeCity,
  normalizeProvince,
  provinceAliases,
  provinceForCity
} from '../../services/running/region-names.js'
import {
  MAP_SCOPES,
  buildRegionFilter,
  colorLevel,
  formatLatestRaceDate,
  loadMapData
} from '../../services/running/map-service.js'
import { describeRegionFilter, listRecords } from '../../services/running/record-service.js'

const BEIJING = {
  event_name: '2026 北京马拉松',
  province: '北京',
  city: '北京',
  race_date: '2026-10-18',
  project_name: '马拉松',
  distance_km: 42.195,
  finish_time_seconds: 13200
}

describe('地区名称归一化', () => {
  test('省份：标准名 / 全称 / 英文都归一为同一标准名', () => {
    assert.equal(normalizeProvince('广东'), '广东')
    assert.equal(normalizeProvince('广东省'), '广东')
    assert.equal(normalizeProvince('Guangdong'), '广东')
    assert.equal(normalizeProvince(' 广东 '), '广东')
    assert.equal(normalizeProvince('北京市'), '北京')
    assert.equal(normalizeProvince('Beijing'), '北京')
    assert.equal(normalizeProvince('新疆维吾尔自治区'), '新疆')
  })

  test('城市：中文 / 带「市」/ 英文 / 大小写都能归一', () => {
    assert.equal(normalizeCity('珠海'), '珠海')
    assert.equal(normalizeCity('珠海市'), '珠海')
    assert.equal(normalizeCity('Zhuhai'), '珠海')
    assert.equal(normalizeCity('zhuhai'), '珠海')
    assert.equal(normalizeCity('Beijing'), '北京')
    assert.equal(normalizeCity(' 佛山 '), '佛山')
  })

  test('无法识别的名称保留原文，不做模糊猜测', () => {
    assert.equal(normalizeProvince('Atlantis'), 'Atlantis')
    assert.equal(normalizeCity('Atlantis'), 'Atlantis')
    assert.equal(normalizeProvince(''), '')
    assert.equal(normalizeCity(null), '')
  })

  test('不同城市不会被错误合并', () => {
    // 只有「同一城市的已知写法」才会合并；不同城市名保持不同。
    assert.equal(normalizeCity('中山'), normalizeCity('中山市'))
    assert.notEqual(normalizeCity('中山'), normalizeCity('中山古镇'))
    assert.notEqual(normalizeCity('佛山'), normalizeCity('佛冈'))
  })

  test('provinceForCity 只对可确定的城市返回省份', () => {
    assert.equal(provinceForCity('珠海'), '广东')
    assert.equal(provinceForCity('Zhuhai'), '广东')
    assert.equal(provinceForCity('北京'), '北京')
    assert.ok(MUNICIPALITIES.includes('北京'))
    assert.equal(provinceForCity('杭州'), null)
  })

  test('检索别名包含标准名与常见写法，供 SQL 过滤使用', () => {
    const provinces = provinceAliases('广东')
    assert.ok(provinces.includes('广东'))
    assert.ok(provinces.includes('广东省'))
    assert.ok(provinces.includes('guangdong'))
    const cities = cityAliases('珠海')
    assert.ok(cities.includes('珠海'))
    assert.ok(cities.includes('珠海市'))
    assert.ok(cities.includes('Zhuhai'))
    assert.deepEqual(provinceAliases(''), [])
  })

  test('广东 21 个地级市齐全', () => {
    assert.equal(GUANGDONG_CITIES.length, 21)
    for (const city of ['广州', '深圳', '珠海', '佛山', '东莞', '中山', '云浮']) {
      assert.ok(GUANGDONG_CITIES.includes(city), `${city} 应在广东地级市列表内`)
    }
  })
})

describe('地区聚合与地图数据（真实 SQLite）', () => {
  let scene
  let repos

  before(async () => {
    scene = await createRunningScene({ prefix: 'runtrace-map-' })
    repos = scene.repos
  })

  after(async () => {
    await scene.close()
    cleanupTempDirs()
  })

  async function reset() {
    // 每个用例前清空成绩，避免相互影响（保留表结构与配置）。
    // Repository 只提供软删除语义，测试里用直接 SQL 做物理清空。
    await repos.raceRecords.db.run('DELETE FROM "race_records" WHERE "deleted_at" IS NOT NULL')
    const rows = await repos.raceRecords.findAll({ includeDeleted: true })
    for (const row of rows) {
      await repos.raceRecords.db.run('DELETE FROM "race_records" WHERE "id" = ?', [row.id])
    }
  }

  test('多省份聚合正确（中国视图）', async () => {
    await reset()
    await seedRecord(repos, { ...BEIJING })
    await seedRecord(repos, { ...BEIJING, event_name: '2026 上海马拉松', province: '上海', city: '上海' })
    await seedRecord(repos, {
      event_name: '2026 广州马拉松',
      province: '广东',
      city: '广州',
      race_date: '2026-12-20',
      project_name: '马拉松',
      distance_km: 42.195,
      finish_time_seconds: 13000
    })

    const data = await loadMapData({ repositories: repos, scope: MAP_SCOPES.CHINA })
    assert.equal(data.totalRuns, 3)
    assert.equal(data.provinceCount, 3)
    assert.equal(data.cityCount, 3)
    assert.equal(data.unclassifiedCount, 0)
    const names = data.regions.map((region) => region.name)
    assert.deepEqual(names.slice().sort(), ['上海', '北京', '广东'])
    for (const region of data.regions) {
      assert.equal(region.count, 1)
      assert.ok(region.latestRaceDate)
    }
  })

  test('同省份多个城市聚合正确，且城市下钻数据完整', async () => {
    await reset()
    const gz = { event_name: '广州马拉松', province: '广东', city: '广州', race_date: '2026-12-20' }
    await seedRecord(repos, { ...gz, finish_time_seconds: 13000 })
    await seedRecord(repos, { ...gz, event_name: '广州马拉松 2025', race_date: '2025-12-21', finish_time_seconds: 13100 })
    await seedRecord(repos, {
      event_name: '珠海半程',
      province: '广东',
      city: '珠海',
      race_date: '2026-11-15',
      project_name: '半程马拉松',
      distance_km: 21.0975,
      finish_time_seconds: 5400
    })

    const data = await loadMapData({ repositories: repos, scope: MAP_SCOPES.CHINA })
    const guangdong = data.regions.find((region) => region.name === '广东')
    assert.ok(guangdong)
    assert.equal(guangdong.count, 3)
    assert.equal(guangdong.cityCount, 2)
    assert.deepEqual(
      guangdong.cities.map((city) => [city.name, city.count]),
      [
        ['广州', 2],
        ['珠海', 1]
      ]
    )
    assert.equal(data.cityCount, 2)
  })

  test('中英文城市名归一后合并且次数相加', async () => {
    await reset()
    await seedRecord(repos, { event_name: '珠海 Half', province: '广东', city: 'Zhuhai', race_date: '2026-11-15' })
    await seedRecord(repos, { event_name: '珠海半程', province: '广东省', city: '珠海市', race_date: '2025-11-15' })

    const data = await loadMapData({ repositories: repos, scope: MAP_SCOPES.GUANGDONG })
    const zhuhai = data.regions.find((region) => region.name === '珠海')
    assert.equal(zhuhai.count, 2)
    assert.equal(data.cityCount, 1, 'Zhuhai 与 珠海 应算同一个城市')
    assert.equal(data.regions.filter((region) => region.count > 0).length, 1)
  })

  test('广东视图只统计广东省内记录，且固定展示 21 个地级市', async () => {
    await reset()
    await seedRecord(repos, { ...BEIJING })
    await seedRecord(repos, { event_name: '广州马拉松', province: '广东', city: '广州', race_date: '2026-12-20' })

    const data = await loadMapData({ repositories: repos, scope: MAP_SCOPES.GUANGDONG })
    assert.equal(data.regions.length, 21)
    assert.equal(data.totalRuns, 1, '广东视图不计入北京记录')
    assert.equal(data.provinceCount, 1)
    assert.equal(data.cityCount, 1)
    const guangzhou = data.regions.find((region) => region.name === '广州')
    assert.equal(guangzhou.count, 1)
    assert.equal(data.regions.filter((region) => region.count === 0).length, 20)
  })

  test('全国视图包含外省记录，且不把收藏/报名算成完赛', async () => {
    await reset()
    await seedRecord(repos, { ...BEIJING })
    const event = await seedEvent(repos, { name: '2026 杭州马拉松', province: '浙江', city: '杭州' })
    await repos.userEvents.favorite(event.id, { notes: '只收藏，不算完赛' })

    const data = await loadMapData({ repositories: repos, scope: MAP_SCOPES.CHINA })
    assert.equal(data.totalRuns, 1)
    const zhejiang = data.regions.find((region) => region.name === '浙江')
    assert.equal(zhejiang, undefined, '只有收藏关系时不应产生浙江完赛统计')
  })

  test('省份为空的记录进入未归类，不会猜测为广东', async () => {
    await reset()
    await seedRecord(repos, { ...BEIJING, province: null, city: '北京' })
    await seedRecord(repos, { event_name: '广州马拉松', province: '广东', city: '广州' })

    const china = await loadMapData({ repositories: repos, scope: MAP_SCOPES.CHINA })
    assert.equal(china.unclassifiedCount, 1)
    assert.equal(china.totalRuns, 2)
    assert.equal(china.regions.some((region) => region.name === '广东'), true)
    assert.equal(china.regions.find((region) => region.name === '广东').count, 1)

    const gd = await loadMapData({ repositories: repos, scope: MAP_SCOPES.GUANGDONG })
    assert.equal(gd.totalRuns, 1)
    assert.equal(gd.unclassifiedCount, 1)
  })

  test('城市为空的记录只计入省份，并单独统计未填城市次数', async () => {
    await reset()
    await seedRecord(repos, { ...BEIJING, city: null })

    const data = await loadMapData({ repositories: repos, scope: MAP_SCOPES.CHINA })
    assert.equal(data.totalRuns, 1)
    assert.equal(data.unknownCityCount, 1)
    const beijing = data.regions.find((region) => region.name === '北京')
    assert.equal(beijing.count, 1)
    assert.equal(beijing.cities.length, 0)
    assert.equal(data.cityCount, 0)
  })

  test('成绩省份为空时回落到关联赛事省份（不修改原始快照）', async () => {
    await reset()
    const event = await seedEvent(repos, {
      name: '2026 佛山半程马拉松',
      province: '广东',
      city: '佛山',
      start_date: '2026-12-27'
    })
    const category = await seedCategory(repos, event.id, { name: '半程马拉松', distance_km: 21.0975 })
    const record = await seedRecord(repos, {
      event_id: event.id,
      category_id: category.id,
      event_name: '2026 佛山半程马拉松',
      province: null,
      city: null,
      race_date: '2026-12-27',
      project_name: '半程马拉松',
      distance_km: 21.0975,
      finish_time_seconds: 5400
    })

    const data = await loadMapData({ repositories: repos, scope: MAP_SCOPES.GUANGDONG })
    const foshan = data.regions.find((region) => region.name === '佛山')
    assert.equal(foshan.count, 1, '应通过 event_id 回落到赛事省份与城市')
    assert.equal(data.unclassifiedCount, 0)

    // 原始快照不得被修改
    const stored = await repos.raceRecords.findById(record.id)
    assert.equal(stored.province, null)
    assert.equal(stored.city, null)
  })

  test('赛事被删除后仍使用成绩快照统计', async () => {
    await reset()
    const event = await seedEvent(repos, {
      name: '2026 佛山半程马拉松',
      province: '广东',
      city: '佛山',
      start_date: '2026-12-27'
    })
    await seedRecord(repos, {
      event_id: event.id,
      event_name: '2026 佛山半程马拉松',
      province: '广东',
      city: '佛山',
      race_date: '2026-12-27',
      project_name: '半程马拉松',
      distance_km: 21.0975,
      finish_time_seconds: 5400
    })
    await repos.raceCategories.deleteCategoriesByEvent(event.id)
    await repos.events.softDeleteEvent(event.id)

    const data = await loadMapData({ repositories: repos, scope: MAP_SCOPES.GUANGDONG })
    const foshan = data.regions.find((region) => region.name === '佛山')
    assert.equal(foshan.count, 1)
  })

  test('软删除不参与统计，恢复后重新参与', async () => {
    await reset()
    const record = await seedRecord(repos, { ...BEIJING })

    let data = await loadMapData({ repositories: repos, scope: MAP_SCOPES.CHINA })
    assert.equal(data.totalRuns, 1)

    await repos.raceRecords.softDeleteRecord(record.id)
    data = await loadMapData({ repositories: repos, scope: MAP_SCOPES.CHINA })
    assert.equal(data.totalRuns, 0)
    assert.equal(data.hasData, false)
    assert.equal(data.regions.length, 0)

    await repos.raceRecords.restoreRecord(record.id)
    data = await loadMapData({ repositories: repos, scope: MAP_SCOPES.CHINA })
    assert.equal(data.totalRuns, 1)
    assert.equal(data.regions[0].name, '北京')
  })

  test('永久删除后统计减少', async () => {
    await reset()
    const record = await seedRecord(repos, { ...BEIJING })
    await repos.raceRecords.db.run('DELETE FROM "race_records" WHERE "id" = ?', [record.id])
    const data = await loadMapData({ repositories: repos, scope: MAP_SCOPES.CHINA })
    assert.equal(data.totalRuns, 0)
  })

  test('新增成绩与修改地点后统计同步更新', async () => {
    await reset()
    const record = await seedRecord(repos, { ...BEIJING })

    let data = await loadMapData({ repositories: repos, scope: MAP_SCOPES.CHINA })
    assert.deepEqual(data.regions.map((region) => region.name), ['北京'])

    await repos.raceRecords.updateRecord(record.id, { province: '上海', city: '上海', event_name: '2026 上海马拉松' })
    data = await loadMapData({ repositories: repos, scope: MAP_SCOPES.CHINA })
    assert.deepEqual(data.regions.map((region) => region.name), ['上海'])

    await seedRecord(repos, { ...BEIJING, event_name: '2026 北京马拉松 2' })
    data = await loadMapData({ repositories: repos, scope: MAP_SCOPES.CHINA })
    assert.equal(data.totalRuns, 2)
    assert.equal(data.regions.length, 2)
  })

  test('底部统计与地区列表口径一致（不会出现 3 个城市/4 个城市不一致）', async () => {
    await reset()
    await seedRecord(repos, { event_name: '广州马拉松', province: '广东', city: '广州' })
    await seedRecord(repos, { event_name: '珠海半程', province: '广东', city: '珠海' })
    await seedRecord(repos, { event_name: '佛山半程', province: '广东省', city: '佛山市' })

    const data = await loadMapData({ repositories: repos, scope: MAP_SCOPES.CHINA })
    const guangdong = data.regions.find((region) => region.name === '广东')
    assert.equal(guangdong.cities.length, data.cityCount)
    assert.equal(
      data.cityCount,
      data.regions.reduce((sum, region) => sum + region.cities.length, 0)
    )
    assert.equal(
      data.totalRuns,
      data.regions.reduce((sum, region) => sum + region.count, 0) + data.unclassifiedCount
    )
  })

  test('地区筛选列表：按省 / 按市过滤，且在 SQL 层完成并支持分页', async () => {
    await reset()
    await seedRecord(repos, { event_name: '广州马拉松', province: '广东', city: '广州', race_date: '2026-12-20' })
    await seedRecord(repos, { event_name: '珠海半程', province: '广东', city: '珠海', race_date: '2026-11-15' })
    await seedRecord(repos, { ...BEIJING })

    const guangdongRows = await listRecords(repos, { province: '广东', limit: 10, offset: 0 })
    assert.equal(guangdongRows.length, 2)
    assert.ok(guangdongRows.every((row) => row.province === '广东'))

    const zhuhaiRows = await listRecords(repos, { city: '珠海', limit: 10, offset: 0 })
    assert.equal(zhuhaiRows.length, 1)
    assert.equal(zhuhaiRows[0].event_name, '珠海半程')

    // 英文写法也应能命中（别名归一）
    const englishRows = await listRecords(repos, { city: 'Zhuhai', limit: 10, offset: 0 })
    assert.equal(englishRows.length, 1)

    const firstPage = await listRecords(repos, { province: '广东', limit: 1, offset: 0 })
    const secondPage = await listRecords(repos, { province: '广东', limit: 1, offset: 1 })
    assert.equal(firstPage.length, 1)
    assert.equal(secondPage.length, 1)
    assert.notEqual(firstPage[0].id, secondPage[0].id)

    const none = await listRecords(repos, { province: '广东', city: '中山', limit: 10, offset: 0 })
    assert.equal(none.length, 0)
  })

  test('省份为空但城市名可识别时，不得把记录并入广东（不按城市倒推省份）', async () => {
    await reset()
    await seedRecord(repos, {
      event_name: 'Zhuhai Half',
      province: null,
      city: 'Zhuhai',
      race_date: '2026-11-20',
      project_name: '半程马拉松',
      distance_km: 21.0975,
      finish_time_seconds: 5700
    })

    const china = await loadMapData({ repositories: repos, scope: MAP_SCOPES.CHINA })
    assert.equal(china.unclassifiedCount, 1)
    assert.equal(china.regions.length, 0, '未归类记录不应产生省份地区')
    assert.equal(china.cityCount, 0, '省份未知的城市不应计入参赛城市')
    assert.equal(china.regions.some((region) => region.name === '广东'), false)

    const gd = await loadMapData({ repositories: repos, scope: MAP_SCOPES.GUANGDONG })
    assert.equal(gd.totalRuns, 0, '广东视图不得把未归类记录算作广东成绩')
    assert.equal(gd.cityCount, 0)
    assert.equal(gd.unclassifiedCount, 1)
  })

  test('省份可识别时地区次数与城市次数保持一致', async () => {
    await reset()
    await seedRecord(repos, {
      event_name: '2026 佛山测试半程马拉松',
      province: '广东',
      city: '佛山',
      race_date: '2026-12-27',
      project_name: '半程马拉松',
      distance_km: 21.0975,
      finish_time_seconds: 5400
    })
    await seedRecord(repos, { ...BEIJING, province: null, city: 'Beijing' })

    const china = await loadMapData({ repositories: repos, scope: MAP_SCOPES.CHINA })
    const guangdong = china.regions.find((region) => region.name === '广东')
    assert.equal(guangdong.count, 1)
    assert.equal(guangdong.cityCount, 1, '广东 1 次成绩应只有 1 个城市')
    assert.equal(guangdong.cities.length, 1)
    assert.equal(china.cityCount, 1)
    assert.equal(china.unclassifiedCount, 1)
  })

  test('地区筛选与软删除保持一致', async () => {
    await reset()
    const record = await seedRecord(repos, { event_name: '广州马拉松', province: '广东', city: '广州' })
    await repos.raceRecords.softDeleteRecord(record.id)
    assert.equal((await listRecords(repos, { province: '广东', limit: 10, offset: 0 })).length, 0)
    await repos.raceRecords.restoreRecord(record.id)
    assert.equal((await listRecords(repos, { province: '广东', limit: 10, offset: 0 })).length, 1)
  })
})

describe('地图展示辅助函数', () => {
  test('色阶按次数占比分级，0 次为 0 级', () => {
    assert.equal(colorLevel(0, 10), 0)
    assert.equal(colorLevel(1, 8), 1)
    assert.equal(colorLevel(8, 8), 4)
    assert.equal(colorLevel(4, 8), 2)
    assert.equal(colorLevel(2, 0), 0)
  })

  test('最近参赛日期格式化与筛选描述', () => {
    assert.equal(formatLatestRaceDate(null), '暂无记录')
    assert.equal(formatLatestRaceDate('2026-12-20'), '2026-12-20')
    assert.equal(describeRegionFilter({ province: '广东', city: '珠海' }), '珠海')
    assert.equal(describeRegionFilter({ province: '广东' }), '广东')
    assert.equal(describeRegionFilter({}), '')
  })

  test('buildRegionFilter 生成可直接用于列表的别名', () => {
    const filter = buildRegionFilter({ province: '广东', city: 'Zr' })
    assert.ok(filter.provinceIn.includes('广东'))
    assert.ok(Array.isArray(filter.cityIn))
    const empty = buildRegionFilter({})
    assert.deepEqual(empty, { provinceIn: [], cityIn: [] })
  })
})
