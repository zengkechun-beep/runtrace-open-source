/**
 * 每日提醒：纯函数规则 + 真实 SQLite 的去重与开关。
 *
 * 通知本身在单测里用注入的 send 替身，不依赖 plus 环境。
 */

import assert from 'node:assert/strict'
import { after, before, describe, test } from 'node:test'

import { cleanupTempDirs } from '../support/temp-db.js'
import { createRepositoryScene, seedCategory, seedEvent } from '../support/repository-fixture.js'
import { addDays, buildReminders, daysBetween, localDateText, reminderKey } from '../../services/notify/reminder-plan.js'
import {
  NOTIFY_ENABLED_KEY,
  NOTIFY_SENT_PREFIX,
  runDailyReminders
} from '../../services/notify/reminder-service.js'

const TODAY = '2026-11-29'

function eventRow(overrides = {}) {
  return {
    id: 'event-a',
    name: '2026 广州马拉松',
    venue: '天河体育中心',
    start_date: '2026-12-20',
    end_date: '2026-12-20',
    event_status: 'upcoming',
    ...overrides
  }
}

function categoryRow(overrides = {}) {
  return {
    id: 'category-a',
    event_id: 'event-a',
    name: '马拉松',
    registration_start: null,
    registration_end: null,
    ...overrides
  }
}

function relationRow(overrides = {}) {
  return { event_id: 'event-a', category_id: null, user_status: 'registered', ...overrides }
}

describe('reminder-plan 纯规则', () => {
  test('日期工具：加减天与相差天数', () => {
    assert.equal(addDays('2026-11-29', 1), '2026-11-30')
    assert.equal(addDays('2026-12-31', 1), '2027-01-01')
    assert.equal(daysBetween('2026-11-29', '2026-12-02'), 3)
    assert.equal(localDateText(new Date(2026, 10, 29, 13, 5)), '2026-11-29')
  })

  test('没有关系行时什么都不提醒', () => {
    assert.deepEqual(buildReminders({ events: [eventRow()], categories: [], relations: [], today: TODAY }), [])
  })

  test('开赛前一天提醒，且带场馆', () => {
    const reminders = buildReminders({
      events: [eventRow({ start_date: '2026-11-30' })],
      categories: [],
      relations: [relationRow()],
      today: TODAY
    })
    assert.equal(reminders.length, 1)
    assert.equal(reminders[0].rule, 'race_day')
    assert.equal(reminders[0].title, '明天开赛')
    assert.match(reminders[0].body, /天河体育中心/)
  })

  test('报名开始当天提醒，只提醒被选中的项目', () => {
    const reminders = buildReminders({
      events: [eventRow()],
      categories: [
        categoryRow({ id: 'category-a', registration_start: TODAY }),
        categoryRow({ id: 'category-b', name: '半程马拉松', registration_start: TODAY })
      ],
      relations: [relationRow({ category_id: 'category-b' })],
      today: TODAY
    })
    assert.equal(reminders.length, 1)
    assert.equal(reminders[0].rule, 'registration_open')
    assert.equal(reminders[0].categoryId, 'category-b')
    assert.match(reminders[0].body, /半程马拉松/)
  })

  test('报名截止前三天内提醒，天数递减且当天措辞不同', () => {
    const threeDaysBefore = buildReminders({
      events: [eventRow()],
      categories: [categoryRow({ registration_end: '2026-12-02' })],
      relations: [relationRow()],
      today: TODAY
    })
    assert.equal(threeDaysBefore[0].title, '3 天后报名截止')

    const tomorrow = buildReminders({
      events: [eventRow()],
      categories: [categoryRow({ registration_end: '2026-11-30' })],
      relations: [relationRow()],
      today: TODAY
    })
    assert.equal(tomorrow[0].title, '明天报名截止')

    const todayEnd = buildReminders({
      events: [eventRow()],
      categories: [categoryRow({ registration_end: TODAY })],
      relations: [relationRow()],
      today: TODAY
    })
    assert.equal(todayEnd[0].title, '今天报名截止')
  })

  test('超出提前量的截止日、已完赛关系、已删除赛事都不提醒', () => {
    assert.deepEqual(
      buildReminders({
        events: [eventRow()],
        categories: [categoryRow({ registration_end: '2026-12-10' })],
        relations: [relationRow()],
        today: TODAY
      }),
      []
    )

    assert.deepEqual(
      buildReminders({
        events: [eventRow({ start_date: '2026-11-30' })],
        categories: [],
        relations: [relationRow({ user_status: 'completed' })],
        today: TODAY
      }),
      []
    )

    assert.deepEqual(
      buildReminders({
        events: [eventRow({ start_date: '2026-11-30', deleted_at: '2026-11-20T00:00:00.000Z' })],
        categories: [],
        relations: [relationRow()],
        today: TODAY
      }),
      []
    )
  })

  test('同一天同一件事的 key 稳定，不同天变化', () => {
    const base = { rule: 'race_day', eventId: 'event-a', categoryId: null, date: TODAY }
    assert.equal(reminderKey(base), 'race_day|event-a|-|2026-11-29')
    assert.notEqual(reminderKey(base), reminderKey({ ...base, date: '2026-11-30' }))
  })

  test('today 非法时直接报错，不静默产出空提醒', () => {
    assert.throws(() => buildReminders({ today: '2026/11/29' }), /YYYY-MM-DD/)
  })
})

describe('reminder-service 去重与开关', () => {
  let scene
  let repos

  before(async () => {
    scene = await createRepositoryScene({ prefix: 'runtrace-reminder-' })
    repos = scene.repos
  })

  after(async () => {
    await scene.close()
    cleanupTempDirs()
  })

  async function seedRaceEvent({ name, startDate, registrationStart = null, registrationEnd = null }) {
    const event = await seedEvent(repos, {
      name,
      start_date: startDate,
      end_date: startDate,
      city: '广州',
      event_status: 'upcoming'
    })
    // 库里的报名时间是 ISO 8601 UTC 时间，不是纯日期
    const asTimestamp = (dateText) => (dateText ? `${dateText}T00:00:00.000Z` : null)
    const category = await seedCategory(repos, event.id, {
      name: '马拉松',
      registration_start: asTimestamp(registrationStart),
      registration_end: asTimestamp(registrationEnd)
    })
    return { event, category }
  }

  test('开着提醒时按规则发送，并在同一天内去重', async () => {
    const { event } = await seedRaceEvent({ name: '2026 明日开赛马拉松', startDate: '2026-11-30' })
    await repos.userEvents.favorite(event.id)
    const sent = []

    const first = await runDailyReminders({
      repositories: repos,
      now: new Date(2026, 10, 29, 9, 0),
      send: (reminder) => {
        sent.push(reminder)
        return true
      }
    })
    assert.equal(first.enabled, true)
    assert.equal(first.sent, 1)
    assert.equal(sent[0].rule, 'race_day')
    assert.equal(await repos.appSettings.hasSetting(`${NOTIFY_SENT_PREFIX}${sent[0].key}`), true)

    const second = await runDailyReminders({
      repositories: repos,
      now: new Date(2026, 10, 29, 20, 0),
      send: (reminder) => {
        sent.push(reminder)
        return true
      }
    })
    assert.equal(second.sent, 0)
    assert.equal(second.skipped, 1)
    assert.equal(sent.length, 1)
  })

  test('发送失败不记账，下次启动会重试', async () => {
    const { event } = await seedRaceEvent({ name: '2026 报名开始马拉松', startDate: '2027-01-10', registrationStart: '2026-11-30' })

    await repos.userEvents.favorite(event.id)
    const failing = await runDailyReminders({
      repositories: repos,
      now: new Date(2026, 10, 30, 8, 0),
      send: () => false
    })
    assert.equal(failing.due, 1)
    assert.equal(failing.sent, 0)
    assert.equal(failing.failed, 1)

    const retried = await runDailyReminders({
      repositories: repos,
      now: new Date(2026, 10, 30, 8, 5),
      send: () => true
    })
    assert.equal(retried.sent, 1)
  })

  test('关掉提醒后不再发送', async () => {
    await repos.appSettings.setValue(NOTIFY_ENABLED_KEY, '0')
    const summary = await runDailyReminders({
      repositories: repos,
      now: new Date(2026, 10, 30, 9, 0),
      send: () => {
        throw new Error('不该被调用')
      }
    })
    assert.equal(summary.enabled, false)
    assert.equal(summary.due, 0)
    await repos.appSettings.deleteSetting(NOTIFY_ENABLED_KEY)
  })

  test('没有报名计划与收藏时提前返回', async () => {
    const empty = await createRepositoryScene({ prefix: 'runtrace-reminder-empty-' })
    try {
      const summary = await runDailyReminders({
        repositories: empty.repos,
        now: new Date(2026, 10, 29, 9, 0),
        send: () => true
      })
      assert.equal(summary.enabled, true)
      assert.equal(summary.due, 0)
    } finally {
      await empty.close()
    }
  })
})
