/**
 * 赛历导出：.ics 文本结构、转义、折行与真实数据聚合。
 */

import assert from 'node:assert/strict'
import { after, before, describe, test } from 'node:test'

import { cleanupTempDirs } from '../support/temp-db.js'
import { createRepositoryScene, seedCategory, seedEvent } from '../support/repository-fixture.js'
import {
  buildCalendar,
  escapeIcsText,
  foldIcsLine,
  formatIcsDate,
  formatIcsTimestamp
} from '../../services/calendar/ics.js'
import { buildUserCalendar } from '../../services/calendar/calendar-service.js'

const NOW = new Date(Date.UTC(2026, 10, 29, 2, 30, 0))

function eventRow(overrides = {}) {
  return {
    id: 'event-a',
    name: '2026 广州马拉松',
    province: '广东',
    city: '广州',
    venue: '天河体育中心',
    start_date: '2026-12-20',
    end_date: '2026-12-20',
    ...overrides
  }
}

describe('ics 生成', () => {
  test('基础结构：CRLF 换行、起止标记、DTSTAMP', () => {
    const text = buildCalendar({ events: [eventRow()], now: NOW })
    assert.ok(text.endsWith('\r\n'))
    assert.match(text, /^BEGIN:VCALENDAR\r\n/)
    assert.match(text, /\r\nEND:VCALENDAR\r\n$/)
    assert.match(text, /PRODID:-\/\/RunTrace\/\/Race Calendar\/\/CN/)
    assert.match(text, /DTSTAMP:20261129T023000Z/)
    assert.doesNotMatch(text, /[^\r]\n/)
  })

  test('赛事事件：全天、含地点、结束日期次日作为 DTEND', () => {
    const text = buildCalendar({ events: [eventRow({ end_date: '2026-12-21' })], now: NOW })
    assert.match(text, /UID:event-a@runtrace/)
    assert.match(text, /DTSTART;VALUE=DATE:20261220/)
    assert.match(text, /DTEND;VALUE=DATE:20261222/)
    assert.match(text, /SUMMARY:2026 广州马拉松/)
    assert.match(text, /LOCATION:广东 广州 天河体育中心/)
  })

  test('项目报名截止生成独立事件，ISO 时间取日期部分', () => {
    const text = buildCalendar({
      events: [eventRow()],
      categories: [
        {
          id: 'cat-a',
          event_id: 'event-a',
          name: '马拉松',
          registration_end: '2026-12-01T15:59:59.000Z'
        }
      ],
      now: NOW
    })
    assert.match(text, /UID:cat-a-registration@runtrace/)
    assert.match(text, /DTSTART;VALUE=DATE:20261201/)
    assert.match(text, /SUMMARY:报名截止：2026 广州马拉松（马拉松）/)
  })

  test('关闭报名截止事件后只剩赛事事件', () => {
    const text = buildCalendar({
      events: [eventRow()],
      categories: [{ id: 'cat-a', event_id: 'event-a', name: '马拉松', registration_end: '2026-12-01T00:00:00.000Z' }],
      now: NOW,
      includeRegistrationDeadline: false
    })
    assert.equal((text.match(/BEGIN:VEVENT/g) || []).length, 1)
  })

  test('软删赛事、缺开始日期的赛事、无主项目都被跳过', () => {
    const text = buildCalendar({
      events: [
        eventRow({ id: 'event-del', deleted_at: '2026-11-01T00:00:00.000Z' }),
        eventRow({ id: 'event-nodate', start_date: null }),
        eventRow({ id: 'event-ok' })
      ],
      categories: [{ id: 'cat-orphan', event_id: 'missing', name: '半程', registration_end: '2026-12-01T00:00:00.000Z' }],
      now: NOW
    })
    assert.equal((text.match(/BEGIN:VEVENT/g) || []).length, 1)
    assert.doesNotMatch(text, /event-del|event-nodate|cat-orphan/)
  })

  test('文本转义：反斜杠、分号、逗号与换行', () => {
    assert.equal(escapeIcsText('A\\B;C,D\nE'), 'A\\\\B\\;C\\,D\\nE')
    const text = buildCalendar({ events: [eventRow({ name: '半马,精英赛;测试' })], now: NOW })
    assert.match(text, /SUMMARY:半马\\,精英赛\\;测试/)
  })

  test('折行：每行不超过 75 字节且续行以空格开头', () => {
    const longName = '2026 年广东省城市马拉松系列赛暨全民健身欢乐跑'.repeat(3)
    const lines = foldIcsLine(`SUMMARY:${longName}`)
    assert.ok(lines.length > 1)
    for (const line of lines) {
      assert.ok(Buffer.byteLength(line, 'utf8') <= 75, `超长行：${line}`)
    }
    const text = buildCalendar({ events: [eventRow({ name: longName })], now: NOW })
    for (const line of text.split('\r\n')) {
      assert.ok(Buffer.byteLength(line, 'utf8') <= 75, `超长行：${line}`)
    }
  })

  test('日期格式错误直接报错', () => {
    assert.throws(() => formatIcsDate('2026/12/20'), /YYYY-MM-DD/)
    assert.throws(() => formatIcsDate('2026-02-30'), /YYYY-MM-DD/)
    assert.equal(formatIcsDate('2026-12-20'), '20261220')
    assert.equal(formatIcsTimestamp(NOW), '20261129T023000Z')
  })
})

describe('buildUserCalendar 真实数据', () => {
  let scene

  before(async () => {
    scene = await createRepositoryScene({ prefix: 'runtrace-ics-' })
  })

  after(async () => {
    await scene.close()
    cleanupTempDirs()
  })

  test('汇总收藏与报名计划里的赛事', async () => {
    const repos = scene.repos
    const first = await seedEvent(repos, { name: '2026 肇庆马拉松', city: '肇庆', start_date: '2026-11-29' })
    const second = await seedEvent(repos, { name: '2026 揭阳马拉松', city: '揭阳', start_date: '2026-11-29' })
    await seedCategory(repos, first.id, { name: '马拉松', registration_end: '2026-11-20T00:00:00.000Z' })
    await repos.userEvents.favorite(first.id)
    await repos.userEvents.setRegistered(second.id, {})

    const { text, eventCount } = await buildUserCalendar({ repositories: repos, now: NOW })
    assert.equal(eventCount, 2)
    assert.match(text, /SUMMARY:2026 肇庆马拉松/)
    assert.match(text, /SUMMARY:2026 揭阳马拉松/)
    assert.match(text, /SUMMARY:报名截止：2026 肇庆马拉松（马拉松）/)
  })

  test('没有任何关注赛事时返回空日历', async () => {
    const empty = await createRepositoryScene({ prefix: 'runtrace-ics-empty-' })
    try {
      const { text, eventCount } = await buildUserCalendar({ repositories: empty.repos, now: NOW })
      assert.equal(eventCount, 0)
      assert.match(text, /^BEGIN:VCALENDAR/)
      assert.match(text, /END:VCALENDAR\r\n$/)
      assert.doesNotMatch(text, /BEGIN:VEVENT/)
    } finally {
      await empty.close()
    }
  })
})
