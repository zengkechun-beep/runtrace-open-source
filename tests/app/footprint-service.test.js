/**
 * 足迹页展示服务测试：个人最佳判定与按年分组。
 */

import test from 'node:test'
import assert from 'node:assert/strict'

import { pickPersonalBests, groupRecordsByYear } from '../../services/running/footprint-service.js'

function record(overrides = {}) {
  return {
    id: 'r1',
    race_date: '2026-11-22',
    distance_km: 21.095,
    finish_time_seconds: 5670,
    ...overrides
  }
}

test('pickPersonalBests 只在半马区间里挑最快的一场', () => {
  const best = pickPersonalBests([
    record({ id: 'a', distance_km: 21.095, finish_time_seconds: 5670 }),
    record({ id: 'b', distance_km: 21.1, finish_time_seconds: 5400 })
  ])
  assert.equal(best.halfId, 'b')
  assert.equal(best.halfSeconds, 5400)
  assert.equal(best.fullId, '')
})

test('pickPersonalBests 全马与半马分开比较，不跨距离干扰', () => {
  const best = pickPersonalBests([
    record({ id: 'half', distance_km: 21.095, finish_time_seconds: 5000 }),
    record({ id: 'full1', distance_km: 42.195, finish_time_seconds: 15000 }),
    record({ id: 'full2', distance_km: 42.5, finish_time_seconds: 14900 })
  ])
  assert.equal(best.halfId, 'half')
  assert.equal(best.fullId, 'full2')
  assert.equal(best.fullSeconds, 14900)
})

test('pickPersonalBests 忽略缺成绩、缺 id 与非标准距离', () => {
  const best = pickPersonalBests([
    record({ id: 'no-time', finish_time_seconds: null }),
    { distance_km: 21.095, finish_time_seconds: 1000 },
    record({ id: 'ten-k', distance_km: 10, finish_time_seconds: 1000 })
  ])
  assert.deepEqual(best, { halfId: '', fullId: '', halfSeconds: null, fullSeconds: null })
})

test('pickPersonalBests 接受空输入', () => {
  assert.deepEqual(pickPersonalBests(), { halfId: '', fullId: '', halfSeconds: null, fullSeconds: null })
})

test('groupRecordsByYear 按年份降序分组并累计距离', () => {
  const groups = groupRecordsByYear([
    record({ id: 'a', race_date: '2026-11-22', distance_km: 21.095 }),
    record({ id: 'b', race_date: '2026-03-01', distance_km: 42.195 }),
    record({ id: 'c', race_date: '2025-12-06', distance_km: 21.1 })
  ])
  assert.deepEqual(groups.map((group) => group.year), ['2026', '2025'])
  assert.equal(groups[0].runs, 2)
  assert.equal(groups[0].distanceKm, 63.3)
  assert.equal(groups[0].distanceText, '63.3')
  assert.deepEqual(groups[0].records.map((item) => item.id), ['a', 'b'])
  assert.equal(groups[1].runs, 1)
})

test('groupRecordsByYear 跳过缺日期与非法年份', () => {
  const groups = groupRecordsByYear([
    record({ id: 'ok', race_date: '2026-11-22' }),
    record({ id: 'empty', race_date: '' }),
    record({ id: 'bad', race_date: '26-11-22' })
  ])
  assert.equal(groups.length, 1)
  assert.equal(groups[0].runs, 1)
})

test('groupRecordsByYear 距离缺省按 0 累计', () => {
  const groups = groupRecordsByYear([record({ id: 'a', distance_km: undefined })])
  assert.equal(groups[0].distanceText, '0')
})
