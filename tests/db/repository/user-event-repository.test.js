/**
 * UserEventRepository 测试（真实 SQLite 文件）。
 */

import assert from 'node:assert/strict'
import { after, before, describe, test } from 'node:test'

import { DatabaseError, ERROR_CODES } from '../../../db/utils/errors.js'
import { cleanupTempDirs } from '../../support/temp-db.js'
import { createRepositoryScene, seedCategory, seedEvent } from '../../support/repository-fixture.js'

let scene
let repos

before(async () => {
  scene = await createRepositoryScene({ prefix: 'runtrace-user-events-' })
  repos = scene.repos
})

after(async () => {
  await scene.close()
  cleanupTempDirs()
})

describe('UserEventRepository', () => {
  test('收藏赛事后可查询状态，重复收藏幂等', async () => {
    const event = await seedEvent(repos, { name: '收藏赛事', city: '北京' })
    const first = await repos.userEvents.favorite(event.id)
    assert.equal(first.user_status, 'favorite')
    assert.equal(first.category_id, null)

    const second = await repos.userEvents.favorite(event.id)
    assert.equal(second.id, first.id)
    assert.equal(await repos.userEvents.count({ event_id: event.id }), 1)
  })

  test('报名 / 中签 / 未中签 / 完赛 状态在同一条关系上流转', async () => {
    const event = await seedEvent(repos, { name: '状态流转赛事', city: '上海' })
    const registrationTime = '2026-08-01T02:00:00.000Z'

    const registered = await repos.userEvents.setRegistered(event.id, { registration_time: registrationTime })
    assert.equal(registered.user_status, 'registered')
    assert.equal(registered.registration_time, registrationTime)

    const selected = await repos.userEvents.setSelected(event.id)
    assert.equal(selected.user_status, 'selected')

    const notSelected = await repos.userEvents.setNotSelected(event.id)
    assert.equal(notSelected.user_status, 'not_selected')

    const completed = await repos.userEvents.setCompleted(event.id)
    assert.equal(completed.user_status, 'completed')

    const status = await repos.userEvents.getStatus(event.id, null)
    assert.equal(status, 'completed')
    assert.equal(await repos.userEvents.count({ event_id: event.id }), 1)
  })

  test('同一赛事的不同项目分别保存，且互不影响', async () => {
    const event = await seedEvent(repos, { name: '双项目报名赛事', city: '广州' })
    const marathon = await seedCategory(repos, event.id, { name: '马拉松', distance_km: 42.195 })
    const half = await seedCategory(repos, event.id, { name: '半程马拉松', distance_km: 21.0975 })

    await repos.userEvents.setStatus({ event_id: event.id, category_id: marathon.id, user_status: 'registered' })
    await repos.userEvents.setStatus({ event_id: event.id, category_id: half.id, user_status: 'favorite' })

    assert.equal(await repos.userEvents.getStatus(event.id, marathon.id), 'registered')
    assert.equal(await repos.userEvents.getStatus(event.id, half.id), 'favorite')
    assert.equal(await repos.userEvents.count({ event_id: event.id }), 2)

    const byEvent = await repos.userEvents.findByEvent(event.id)
    assert.equal(byEvent.length, 2)
  })

  test('event_id + category_id 重复插入被唯一索引拒绝', async () => {
    const event = await seedEvent(repos, { name: '重复关系赛事', city: '杭州' })
    const category = await seedCategory(repos, event.id, { name: '马拉松', distance_km: 42.195 })
    await repos.userEvents.favorite(event.id, { category_id: category.id })

    await assert.rejects(
      () =>
        scene.db.run(
          'INSERT INTO "user_events" ("id","event_id","category_id","user_status","created_at","updated_at") VALUES (?,?,?,?,?,?)',
          [
            '01920000-0000-4000-8000-000000000001',
            event.id,
            category.id,
            'favorite',
            '2026-01-01T00:00:00.000Z',
            '2026-01-01T00:00:00.000Z'
          ]
        ),
      (error) => error instanceof DatabaseError && error.code === ERROR_CODES.UNIQUE_CONSTRAINT
    )
  })

  test('category_id 为 NULL 时同一赛事只允许一条关系', async () => {
    const event = await seedEvent(repos, { name: 'NULL 项目赛事', city: '成都' })
    await repos.userEvents.favorite(event.id)

    await assert.rejects(
      () =>
        scene.db.run(
          'INSERT INTO "user_events" ("id","event_id","category_id","user_status","created_at","updated_at") VALUES (?,?,?,?,?,?)',
          [
            '01920000-0000-4000-8000-000000000002',
            event.id,
            null,
            'favorite',
            '2026-01-01T00:00:00.000Z',
            '2026-01-01T00:00:00.000Z'
          ]
        ),
      (error) => error instanceof DatabaseError && error.code === ERROR_CODES.UNIQUE_CONSTRAINT
    )
  })

  test('取消收藏删除关系，重复取消返回 deleted=false', async () => {
    const event = await seedEvent(repos, { name: '取消收藏赛事', city: '西安' })
    await repos.userEvents.favorite(event.id)

    const removed = await repos.userEvents.unfavorite(event.id)
    assert.equal(removed.deleted, true)
    assert.equal(await repos.userEvents.getStatus(event.id), null)

    const again = await repos.userEvents.unfavorite(event.id)
    assert.equal(again.deleted, false)
  })

  test('备注与报名时间可更新，按状态筛选与统计正确', async () => {
    const event = await seedEvent(repos, { name: '备注赛事', city: '南京' })
    const relation = await repos.userEvents.favorite(event.id)

    const noted = await repos.userEvents.updateNotes(relation.id, '起跑区 A')
    assert.equal(noted.notes, '起跑区 A')

    const timed = await repos.userEvents.updateRegistrationTime(relation.id, '2026-09-01T01:00:00.000Z')
    assert.equal(timed.registration_time, '2026-09-01T01:00:00.000Z')

    const favorites = await repos.userEvents.findByStatus('favorite')
    assert.equal(favorites.some((row) => row.id === relation.id), true)

    const count = await repos.userEvents.countByStatus('favorite')
    assert.equal(count >= 1, true)

    const plans = await repos.userEvents.listPlans({ limit: 5 })
    assert.equal(plans.length <= 5, true)
  })

  test('非法状态被拒绝，且不存在的赛事无法收藏', async () => {
    const event = await seedEvent(repos, { name: '非法状态赛事', city: '重庆' })
    await assert.rejects(
      () => repos.userEvents.setStatus({ event_id: event.id, user_status: 'winner' }),
      (error) => error instanceof DatabaseError
    )
    await assert.rejects(
      () => repos.userEvents.favorite('01920000-0000-4000-8000-0000000000ff'),
      (error) => error instanceof DatabaseError && error.code === ERROR_CODES.FOREIGN_KEY_CONSTRAINT
    )
  })
})
