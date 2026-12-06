/**
 * RaceCategoryRepository 测试（真实 SQLite 文件）。
 */

import assert from 'node:assert/strict'
import { after, before, describe, test } from 'node:test'

import { DatabaseError, DatabaseValidationError, ERROR_CODES } from '../../../db/utils/errors.js'
import { cleanupTempDirs } from '../../support/temp-db.js'
import {
  createRepositoryScene,
  seedCategory,
  seedEvent,
  seedRecord
} from '../../support/repository-fixture.js'

let scene
let repos

before(async () => {
  scene = await createRepositoryScene({ prefix: 'runtrace-categories-' })
  repos = scene.repos
})

after(async () => {
  await scene.close()
  cleanupTempDirs()
})

describe('RaceCategoryRepository', () => {
  test('新增项目后可按赛事查询，并按距离倒序', async () => {
    const event = await seedEvent(repos, { name: '双项目赛事', city: '深圳' })
    await seedCategory(repos, event.id, { name: '半程马拉松', distance_km: 21.0975 })
    await seedCategory(repos, event.id, { name: '马拉松', distance_km: 42.195 })

    const rows = await repos.raceCategories.findByEvent(event.id)
    assert.equal(rows.length, 2)
    assert.equal(rows[0].name, '马拉松')
    assert.equal(rows[1].name, '半程马拉松')
  })

  test('批量创建项目在同一事务内完成', async () => {
    const event = await seedEvent(repos, { name: '批量项目赛事', city: '苏州' })
    const created = await repos.raceCategories.createManyCategories(event.id, [
      { name: '马拉松', distance_km: 42.195, registration_status: 'open' },
      { name: '半程马拉松', distance_km: 21.0975, registration_status: 'not_started' }
    ])
    assert.equal(created.length, 2)
    assert.equal(created.every((row) => row.event_id === event.id), true)
    assert.equal(await repos.raceCategories.countByEvent(event.id), 2)
  })

  test('批量创建中有一条非法数据时整体回滚', async () => {
    const event = await seedEvent(repos, { name: '回滚项目赛事', city: '合肥' })
    await assert.rejects(
      () =>
        repos.raceCategories.createManyCategories(event.id, [
          { name: '马拉松', distance_km: 42.195 },
          { name: '非法项目', distance_km: -1 }
        ]),
      (error) => error instanceof DatabaseError
    )
    assert.equal(await repos.raceCategories.countByEvent(event.id), 0)
  })

  test('查询项目报名信息', async () => {
    const event = await seedEvent(repos, { name: '报名信息赛事', city: '青岛' })
    const category = await seedCategory(repos, event.id, {
      name: '马拉松',
      distance_km: 42.195,
      registration_fee: 200,
      participant_limit: 25000,
      registration_status: 'open'
    })
    const info = await repos.raceCategories.getRegistrationInfo(category.id)
    assert.equal(info.name, '马拉松')
    assert.equal(info.registration_fee, 200)
    assert.equal(info.participant_limit, 25000)
    assert.equal(info.registration_status, 'open')
  })

  test('已软删除的赛事不允许新增项目', async () => {
    const event = await seedEvent(repos, { name: '已删除赛事', city: '长沙' })
    await repos.events.softDeleteEvent(event.id)
    await assert.rejects(
      () => repos.raceCategories.createCategory({ event_id: event.id, name: '马拉松', distance_km: 42.195 }),
      (error) => error instanceof DatabaseError && error.code === ERROR_CODES.FOREIGN_KEY_CONSTRAINT
    )
  })

  test('软删除项目后不再出现在列表里，但成绩与报名关系的关联仍保留', async () => {
    const event = await seedEvent(repos, { name: '删项目赛事', city: '厦门' })
    const category = await seedCategory(repos, event.id, { name: '马拉松', distance_km: 42.195 })
    const record = await seedRecord(repos, {
      event_id: event.id,
      category_id: category.id,
      event_name: '删项目赛事'
    })
    const relation = await repos.userEvents.favorite(event.id, { category_id: category.id })

    await repos.raceCategories.softDeleteCategory(category.id)

    assert.equal((await repos.raceCategories.findByEvent(event.id)).length, 0)
    assert.equal((await repos.raceCategories.findDeletedCategories()).length, 1)

    const savedRecord = await repos.raceRecords.findById(record.id)
    assert.equal(savedRecord.category_id, category.id, '软删除不能动用户成绩的项目关联')

    const savedRelation = await repos.userEvents.findById(relation.id)
    assert.equal(savedRelation.category_id, category.id)
  })

  test('物理删除项目后成绩与报名关系的 category_id 变为 NULL，成绩不丢失', async () => {
    const event = await seedEvent(repos, { name: '物理删项目赛事', city: '泉州' })
    const category = await seedCategory(repos, event.id, { name: '马拉松', distance_km: 42.195 })
    const record = await seedRecord(repos, {
      event_id: event.id,
      category_id: category.id,
      event_name: '物理删项目赛事'
    })
    const relation = await repos.userEvents.favorite(event.id, { category_id: category.id })

    await repos.raceCategories.hardDeleteCategory(category.id)

    const savedRecord = await repos.raceRecords.findById(record.id)
    assert.ok(savedRecord)
    assert.equal(savedRecord.category_id, null)
    assert.equal(savedRecord.finish_time_seconds, 13200)

    const savedRelation = await repos.userEvents.findById(relation.id)
    assert.equal(savedRelation.category_id, null)
  })

  test('有用户引用时 removeOrSoftDeleteCategory 只软删除，无引用时才物理删除', async () => {
    const event = await seedEvent(repos, { name: '分级删除赛事', city: '珠海' })
    const referenced = await seedCategory(repos, event.id, { name: '全马', distance_km: 42.195 })
    const orphan = await seedCategory(repos, event.id, { name: '五公里', distance_km: 5 })
    await repos.userEvents.favorite(event.id, { category_id: referenced.id })

    const softResult = await repos.raceCategories.removeOrSoftDeleteCategory(referenced.id)
    assert.equal(softResult.action, 'soft_deleted')
    assert.equal(softResult.references.total, 1)

    const hardResult = await repos.raceCategories.removeOrSoftDeleteCategory(orphan.id)
    assert.equal(hardResult.action, 'deleted')
    assert.equal(await repos.raceCategories.findById(orphan.id), null)
  })

  test('软删除的项目可以被恢复', async () => {
    const event = await seedEvent(repos, { name: '恢复项目赛事', city: '佛山' })
    const category = await seedCategory(repos, event.id, { name: '半马', distance_km: 21.0975 })

    await repos.raceCategories.softDeleteCategory(category.id)
    await repos.raceCategories.restoreCategory(category.id)

    const restored = await repos.raceCategories.findByIdOrFail(category.id)
    assert.equal(restored.deleted_at, null)
    assert.equal((await repos.raceCategories.findByEvent(event.id)).length, 1)
  })

  test('非法的费用与人数被拒绝', async () => {
    const event = await seedEvent(repos, { name: '校验赛事', city: '天津' })
    await assert.rejects(
      () => repos.raceCategories.createCategory({ event_id: event.id, name: '马拉松', distance_km: 42.195, registration_fee: -1 }),
      (error) => error instanceof DatabaseError
    )
    await assert.rejects(
      () => repos.raceCategories.createCategory({ event_id: event.id, name: '马拉松', distance_km: 42.195, participant_limit: -1 }),
      (error) => error instanceof DatabaseError
    )
    await assert.rejects(
      () => repos.raceCategories.createCategory({ event_id: event.id, name: '', distance_km: 42.195 }),
      (error) => error instanceof DatabaseValidationError
    )
  })
})
