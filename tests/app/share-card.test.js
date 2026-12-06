/**
 * 成绩分享卡：字段拼装与文案生成（纯函数）。
 */

import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { buildShareCard, SHARE_STAT_LIMIT } from '../../services/share/share-card.js'

function record(overrides = {}) {
  return {
    event_name: '2026 肇庆马拉松',
    race_date: '2026-11-29',
    province: '广东',
    city: '肇庆',
    project_name: '马拉松',
    distance_km: 42.195,
    finish_time_seconds: 13013,
    net_time_seconds: 12940,
    gun_time_seconds: 13080,
    ...overrides
  }
}

describe('buildShareCard', () => {
  test('完整记录：标题、城市、三个指标与文案', () => {
    const card = buildShareCard(record())
    assert.equal(card.headline, '2026 肇庆马拉松 完赛')
    assert.equal(card.subtitle, '2026-11-29 · 马拉松 · 广东 肇庆')
    assert.equal(card.place, '广东 肇庆')
    assert.equal(card.fallback, false)
    assert.deepEqual(
      card.stats.map((item) => item.label),
      ['距离', '完赛成绩', '净计时']
    )
    assert.equal(card.stats[0].value, '42.195 km')
    assert.equal(card.stats[1].value, '03:36:53')
    assert.equal(card.stats[2].value, '03:35:40')
    assert.match(card.text, /我在2026 肇庆马拉松跑完了 42\.195 公里，成绩 03:36:53。/)
    assert.match(card.text, /净计时 03:35:40/)
    assert.match(card.text, /来自跑迹 RunTrace/)
    assert.ok(card.stats.length <= SHARE_STAT_LIMIT)
  })

  test('净计时与完赛时间相同则改用枪声成绩', () => {
    const card = buildShareCard(record({ net_time_seconds: 13013, gun_time_seconds: 13120 }))
    assert.equal(card.stats[2].label, '枪声成绩')
    assert.equal(card.stats[2].value, '03:38:40')
  })

  test('没有净计时/枪声成绩时只展示两个指标', () => {
    const card = buildShareCard(record({ net_time_seconds: null, gun_time_seconds: null }))
    assert.deepEqual(
      card.stats.map((item) => item.label),
      ['距离', '完赛成绩']
    )
    assert.doesNotMatch(card.text, /净计时/)
  })

  test('省市同名不重复显示', () => {
    const card = buildShareCard(record({ province: '北京', city: '北京' }))
    assert.equal(card.place, '北京')
    assert.equal(card.subtitle, '2026-11-29 · 马拉松 · 北京')
  })

  test('缺距离或成绩时仍能生成卡片，只是少指标', () => {
    const card = buildShareCard(record({ distance_km: null, finish_time_seconds: null }))
    assert.equal(card.stats.length, 0)
    assert.match(card.text, /我在2026 肇庆马拉松完赛了。/)
  })

  test('没有记录时返回明确的空状态', () => {
    const card = buildShareCard(null)
    assert.equal(card.fallback, true)
    assert.equal(card.text, '')
    assert.deepEqual(card.stats, [])
  })

  test('主色随项目档位变化', () => {
    const full = buildShareCard(record())
    const half = buildShareCard(record({ distance_km: 21.0975 }))
    assert.match(full.accent, /^#/)
    assert.notEqual(full.badge, half.badge)
  })
})
