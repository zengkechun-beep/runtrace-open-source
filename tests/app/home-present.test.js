/**
 * 首页/足迹展示换算的边界测试。
 */
import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import {
  addDays,
  cityPinyin,
  featureHeading,
  featureSubheading,
  formatChapter,
  formatCityOrdinal,
  formatDotDate,
  formatEnglishDate,
  formatPace,
  pickFeaturedEvent,
  projectFullLabel,
  projectShortLabel,
  weekendRange,
  weekdayOf
} from '../../services/home/home-present.js'
import { buildCityChapters, chapterOfRecord } from '../../services/running/city-chapters.js'

describe('日期换算', () => {
  test('周末范围：周三指向下一个周六日', () => {
    assert.deepEqual(weekendRange('2026-11-18'), { start: '2026-11-21', end: '2026-11-22' })
  })

  test('周末范围：周六为当天与次日，周日为前一天与当天', () => {
    assert.deepEqual(weekendRange('2026-11-21'), { start: '2026-11-21', end: '2026-11-22' })
    assert.deepEqual(weekendRange('2026-11-22'), { start: '2026-11-21', end: '2026-11-22' })
  })

  test('跨月与闰年边界', () => {
    assert.equal(addDays('2026-02-28', 1), '2026-03-01')
    assert.equal(addDays('2028-02-28', 1), '2028-02-29')
    assert.equal(addDays('2026-12-31', 1), '2027-01-01')
  })

  test('星期计算与非法输入', () => {
    assert.equal(weekdayOf('2026-11-22'), 0)
    assert.equal(weekdayOf('2026-11-21'), 6)
    assert.equal(weekdayOf('2026-11-18'), 3)
    assert.equal(weekdayOf('2026/11/18'), null)
  })
})

describe('首页精选', () => {
  const events = [
    { id: 'a', startDate: '2026-11-21', city: '佛山', projectTags: [{ label: '21.1K 半马' }] },
    { id: 'b', startDate: '2026-11-25', city: '湛江', projectTags: [{ label: '42.2K 全马' }] }
  ]

  test('本周内有赛事时标为本周末', () => {
    const picked = pickFeaturedEvent(events, '2026-11-18')
    assert.equal(picked.event.id, 'a')
    assert.equal(picked.isWeekend, true)
  })

  test('本周末无赛事时取最近一场并标记为下一场', () => {
    const picked = pickFeaturedEvent(events, '2026-11-23')
    assert.equal(picked.event.id, 'b')
    assert.equal(picked.isWeekend, false)
  })

  test('没有未来赛事时返回空，不会把过期赛事当成可报名推荐', () => {
    const picked = pickFeaturedEvent(events, '2026-12-01')
    assert.equal(picked.event, null)
    assert.equal(picked.isWeekend, false)
  })

  test('没有赛事时返回空', () => {
    assert.equal(pickFeaturedEvent([], '2026-11-18').event, null)
  })
})

describe('文案与格式化', () => {
  test('项目短称与全称', () => {
    assert.equal(projectShortLabel({ projectTags: [{ label: '21.1K 半马' }] }), '半马')
    assert.equal(projectShortLabel({ projectTags: [{ label: '42.2K 全马' }] }), '全马')
    assert.equal(projectShortLabel({ projectTags: [{ label: '10K 健康跑' }] }), '10公里')
    assert.equal(projectShortLabel({ projectTags: [] }), '一场')
    assert.equal(projectFullLabel({ projectTags: [{ label: '21.1K 半马' }] }), '半程马拉松')
  })

  test('精选标题按城市与项目生成', () => {
    const event = { city: '湛江', projectTags: [{ label: '21.1K 半马' }] }
    assert.equal(featureHeading(event), '去湛江，')
    assert.equal(featureSubheading(event), '跑一场半程马拉松。')
    assert.equal(featureHeading({}), '去下一座城，')
  })

  test('日期与城市英文', () => {
    assert.equal(formatDotDate('2026-12-06'), '12.06')
    assert.equal(formatEnglishDate('2026-11-22'), '22 NOVEMBER 2026')
    assert.equal(formatDotDate('bad'), '')
    assert.equal(cityPinyin('佛山'), 'FOSHAN')
    assert.equal(cityPinyin('Berlin'), 'BERLIN')
    assert.equal(cityPinyin(''), '')
  })

  test('章节编号补零', () => {
    assert.equal(formatChapter(0), '01')
    assert.equal(formatChapter(9), '10')
  })

  test('配速四舍五入到秒', () => {
    // 01:34:30 = 5670s，21.095km → 268.78s → 269s = 4′29″
    assert.equal(formatPace(5670, 21.095).text, '4′29″')
    assert.equal(formatPace(3600, 10).text, '6′00″')
    assert.equal(formatPace(0, 21).text, '')
    assert.equal(formatPace(5670, 0).text, '')
  })
})

describe('城市章节', () => {
  test('按首次抵达顺序编号，同城合并', () => {
    const records = [
      { id: '1', city: '佛山', raceDate: '2026-11-22', distanceKm: 21.095 },
      { id: '2', city: '广州', raceDate: '2026-10-01', distanceKm: 42.195 },
      { id: '3', city: '佛山', raceDate: '2026-12-06', distanceKm: 21.095 },
      { id: '4', city: '', raceDate: '2026-12-08', distanceKm: 10 }
    ]
    const chapters = buildCityChapters(records)
    assert.equal(chapters.length, 2)
    assert.equal(chapters[0].city, '广州')
    assert.equal(chapters[0].chapter, '01')
    assert.equal(chapters[1].city, '佛山')
    assert.equal(chapters[1].chapter, '02')
    assert.equal(chapters[1].runCount, 2)
    assert.equal(chapters[1].firstDate, '2026-11-22')
    assert.equal(chapters[1].records[0].id, '3')
    assert.equal(chapters[1].distanceKm, 42.19)
    assert.deepEqual(chapterOfRecord(records, records[0]), { chapter: '02', chapterIndex: 1 })
  })

  test('空记录与无城市记录不产生章节', () => {
    assert.deepEqual(buildCityChapters([]), [])
    assert.deepEqual(buildCityChapters([{ city: ' ', raceDate: '2026-01-01' }]), [])
  })
})

describe('城市序号中文写法', () => {
  test('一位数与整十', () => {
    assert.equal(formatCityOrdinal(0), '一')
    assert.equal(formatCityOrdinal(8), '九')
    assert.equal(formatCityOrdinal(9), '十')
    assert.equal(formatCityOrdinal(19), '二十')
  })

  test('十几与二十几', () => {
    assert.equal(formatCityOrdinal(10), '十一')
    assert.equal(formatCityOrdinal(20), '二十一')
  })

  test('异常输入回退到一', () => {
    assert.equal(formatCityOrdinal(-1), '一')
    assert.equal(formatCityOrdinal(Number.NaN), '一')
  })
})