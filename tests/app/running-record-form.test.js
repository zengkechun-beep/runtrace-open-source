/**
 * 第七阶段：成绩录入与表单校验（真实 SQLite）。
 */

import assert from 'node:assert/strict'
import { after, before, describe, test } from 'node:test'

import { seedCategory, seedEvent } from '../support/repository-fixture.js'
import { createRunningScene } from '../support/running-fixture.js'
import { cleanupTempDirs } from '../support/temp-db.js'
import { createEmptyForm } from '../../services/running/record-form.js'
import { createRecord, listRecords } from '../../services/running/record-service.js'
import { DatabaseValidationError } from '../../db/utils/errors.js'

/**
 * 造一份手动录入表单。
 * @param {object} [overrides] 覆盖字段
 * @returns {object} 表单
 */
function manualForm(overrides = {}) {
  return {
    ...createEmptyForm(),
    event_name: '2026 杭州马拉松',
    race_date: '2026-11-01',
    province: '浙江',
    city: '杭州',
    project_name: '马拉松',
    distance_km: '42.195',
    finish_time: '03:45:20',
    ...overrides
  }
}

describe('成绩录入（第七阶段）', () => {
  let scene
  let repositories

  before(async () => {
    scene = await createRunningScene({ prefix: 'runtrace-form-' })
    repositories = scene.repos
  })

  after(async () => {
    await scene.close()
    cleanupTempDirs()
  })

  test('手动录入未收录赛事：保存成功且 event_id 为空', async () => {
    const created = await createRecord(repositories, manualForm())

    assert.ok(created.id)
    assert.equal(created.event_id, null)
    assert.equal(created.category_id, null)
    assert.equal(created.event_name, '2026 杭州马拉松')
    assert.equal(created.finish_time_seconds, 13520)
    assert.equal(created.source_type, 'manual')
  })

  test('关联已有赛事与比赛项目', async () => {
    const event = await seedEvent(repositories, { name: '2026 上海马拉松', city: '上海', province: '上海' })
    const category = await seedCategory(repositories, event.id, { name: '半程马拉松', distance_km: 21.0975 })

    const created = await createRecord(
      repositories,
      manualForm({
        event_id: event.id,
        category_id: category.id,
        event_name: event.name,
        city: '上海',
        province: '上海',
        race_date: '2026-04-19',
        project_name: '半程马拉松',
        distance_km: '21.0975',
        finish_time: '01:32:10'
      })
    )

    assert.equal(created.event_id, event.id)
    assert.equal(created.category_id, category.id)
    assert.equal(created.finish_time_seconds, 5530)
  })

  test('时间字符串正确转换为整数秒', async () => {
    const created = await createRecord(
      repositories,
      manualForm({
        event_name: '2025 厦门马拉松',
        city: '厦门',
        race_date: '2025-01-05',
        finish_time: '4:05:09',
        net_time: '04:04:00',
        gun_time: '04:05:09'
      })
    )

    assert.equal(created.finish_time_seconds, 14709)
    assert.equal(created.net_time_seconds, 14640)
    assert.equal(created.gun_time_seconds, 14709)
  })

  test('非法时间被拒绝', async () => {
    await assert.rejects(
      () => createRecord(repositories, manualForm({ finish_time: '3:45' })),
      (error) => {
        assert.ok(error instanceof DatabaseValidationError)
        assert.match(error.message, /格式应为 HH:MM:SS/)
        return true
      }
    )

    await assert.rejects(
      () => createRecord(repositories, manualForm({ finish_time: '03:75:00' })),
      /格式应为 HH:MM:SS/
    )

    await assert.rejects(
      () => createRecord(repositories, manualForm({ finish_time: '00:00:00' })),
      /必须大于 0/
    )
  })

  test('必填字段为空时拒绝保存', async () => {
    await assert.rejects(() => createRecord(repositories, manualForm({ event_name: '' })), /赛事名称不能为空/)
    await assert.rejects(() => createRecord(repositories, manualForm({ city: '' })), /赛事城市不能为空/)
    await assert.rejects(() => createRecord(repositories, manualForm({ project_name: '' })), /参赛项目不能为空/)
    await assert.rejects(() => createRecord(repositories, manualForm({ race_date: '' })), /比赛日期不能为空/)
    await assert.rejects(() => createRecord(repositories, manualForm({ finish_time: '' })), /完赛成绩不能为空/)
  })

  test('非法距离与排名被拒绝', async () => {
    await assert.rejects(() => createRecord(repositories, manualForm({ distance_km: '0' })), /必须大于 0/)
    await assert.rejects(() => createRecord(repositories, manualForm({ distance_km: 'abc' })), /必须是数字/)
    await assert.rejects(() => createRecord(repositories, manualForm({ overall_rank: '0' })), /大于 0 的整数/)
    await assert.rejects(() => createRecord(repositories, manualForm({ overall_rank: '1.5' })), /必须是整数/)
    await assert.rejects(() => createRecord(repositories, manualForm({ gender_rank: 'abc' })), /必须是整数/)
    await assert.rejects(
      () => createRecord(repositories, manualForm({ race_date: '2026-02-30' })),
      /必须是合法日期/
    )
  })

  test('非法输入不会写入数据库', async () => {
    const before = await listRecords(repositories, { limit: 100 })
    await assert.rejects(() => createRecord(repositories, manualForm({ distance_km: '-1' })))
    const after = await listRecords(repositories, { limit: 100 })
    assert.equal(after.length, before.length)
  })
})
