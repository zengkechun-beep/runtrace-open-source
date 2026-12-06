/**
 * EventRepository 测试（真实 SQLite 文件）。
 */

import assert from 'node:assert/strict'
import { after, before, describe, test } from 'node:test'

import { DatabaseError, ERROR_CODES } from '../../../db/utils/errors.js'
import { cleanupTempDirs } from '../../support/temp-db.js'
import { createRepositoryScene, seedEvent, seedRecord } from '../../support/repository-fixture.js'

let scene
let repos

before(async () => {
  scene = await createRepositoryScene({ prefix: 'runtrace-events-' })
  repos = scene.repos
})

after(async () => {
  await scene.close()
  cleanupTempDirs()
})

describe('EventRepository', () => {
  test('新增赛事后可查询，字段完整', async () => {
    const event = await seedEvent(repos, {
      name: '2026 上海马拉松',
      city: '上海',
      province: '上海',
      start_date: '2026-11-15',
      official_url: 'https://example.com/shm',
      is_custom: 0,
      server_id: 'shm-2026'
    })
    const found = await repos.events.findActiveEvent(event.id)
    assert.equal(found.name, '2026 上海马拉松')
    assert.equal(found.city, '上海')
    assert.equal(found.server_id, 'shm-2026')
    assert.ok(found.created_at)
  })

  test('按城市查询', async () => {
    const rows = await repos.events.findByCity('上海')
    assert.equal(rows.length >= 1, true)
    assert.equal(rows.every((row) => row.city === '上海'), true)
  })

  test('按日期范围查询（含两端）', async () => {
    await seedEvent(repos, {
      name: '2026 广州马拉松',
      city: '广州',
      start_date: '2026-12-06'
    })
    const rows = await repos.events.findByDateRange('2026-11-01', '2026-12-31')
    assert.equal(rows.length >= 1, true)
    assert.equal(rows.every((row) => row.start_date >= '2026-11-01' && row.start_date <= '2026-12-31'), true)
  })

  test('按赛事状态与核实状态筛选', async () => {
    await seedEvent(repos, {
      name: '已延期赛事',
      city: '成都',
      event_status: 'postponed',
      verification_status: 'pending'
    })
    const postponed = await repos.events.findByStatus('postponed')
    assert.equal(postponed.length >= 1, true)

    const pending = await repos.events.findByVerificationStatus('pending')
    assert.equal(pending.length >= 1, true)
    assert.equal(pending.every((row) => row.verification_status === 'pending'), true)
  })

  test('按名称搜索支持关键字', async () => {
    const rows = await repos.events.searchByName('广州')
    assert.equal(rows.length >= 1, true)
    assert.equal(rows[0].name.includes('广州'), true)

    const empty = await repos.events.searchByName('   ')
    assert.deepEqual(empty, [])
  })

  test('关键字中包含 SQL 注入文本也不会破坏数据', async () => {
    const rows = await repos.events.searchByName("'; DROP TABLE events; --")
    assert.equal(Array.isArray(rows), true)
    assert.equal(await repos.events.count({}) > 0, true)
  })

  test('更新赛事资料', async () => {
    const event = await seedEvent(repos, { name: '待更新赛事', city: '西安' })
    const updated = await repos.events.updateEvent(event.id, {
      name: '更新后的赛事',
      venue: '西安奥体中心',
      latitude: 34.2,
      longitude: 108.9
    })
    assert.equal(updated.name, '更新后的赛事')
    assert.equal(updated.venue, '西安奥体中心')
    assert.equal(updated.latitude, 34.2)
  })

  test('软删除后默认查询不可见，findDeletedEvents 可见，恢复后重新可见', async () => {
    const event = await seedEvent(repos, { name: '软删除赛事', city: '杭州' })
    await repos.events.softDeleteEvent(event.id)

    assert.equal(await repos.events.findActiveEvent(event.id), null)
    const visible = await repos.events.findByCity('杭州')
    assert.equal(visible.length, 0)

    const deleted = await repos.events.findDeletedEvents()
    assert.equal(deleted.some((row) => row.id === event.id), true)

    const restored = await repos.events.restoreEvent(event.id)
    assert.equal(restored.deleted_at, null)
    assert.equal((await repos.events.findByCity('杭州')).length, 1)
  })

  test('软删除赛事不会删除个人完赛记录', async () => {
    const event = await seedEvent(repos, { name: '有成绩的赛事', city: '南京' })
    const record = await seedRecord(repos, {
      event_id: event.id,
      event_name: '有成绩的赛事',
      city: '南京'
    })

    await repos.events.softDeleteEvent(event.id)

    const stillThere = await repos.raceRecords.findById(record.id)
    assert.ok(stillThere)
    assert.equal(stillThere.event_id, event.id)
    assert.equal(stillThere.event_name, '有成绩的赛事')
  })

  test('赛事被比赛项目引用时，物理删除被外键拒绝（RESTRICT）', async () => {
    const event = await seedEvent(repos, { name: '有项目的赛事', city: '武汉' })
    await repos.raceCategories.createCategory({
      event_id: event.id,
      name: '半程马拉松',
      distance_km: 21.0975
    })

    await assert.rejects(
      () => scene.db.run('DELETE FROM "events" WHERE "id" = ?', [event.id]),
      (error) =>
        error instanceof DatabaseError && error.code === ERROR_CODES.FOREIGN_KEY_CONSTRAINT
    )
  })

  test('server_id 部分唯一：重复非空被拒绝，多个 NULL 允许', async () => {
    await seedEvent(repos, { name: 'server 唯一 1', server_id: 'dup-server' })
    await assert.rejects(
      () => seedEvent(repos, { name: 'server 唯一 2', server_id: 'dup-server' }),
      (error) => error instanceof DatabaseError && error.code === ERROR_CODES.UNIQUE_CONSTRAINT
    )

    const first = await seedEvent(repos, { name: '无 server 1', server_id: null })
    const second = await seedEvent(repos, { name: '无 server 2', server_id: null })
    assert.ok(first.id !== second.id)
  })

  test('分页参数生效且参数非法被拒绝', async () => {
    const page = await repos.events.listEvents({ limit: 1, offset: 0 })
    assert.equal(page.length, 1)

    await assert.rejects(
      () => repos.events.listEvents({ limit: 1001 }),
      (error) => error instanceof DatabaseError
    )
  })
})
