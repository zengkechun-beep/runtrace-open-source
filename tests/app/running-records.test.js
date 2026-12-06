/**
 * 第七阶段：成绩列表、详情、修改历史、软删除与恢复（真实 SQLite）。
 */

import assert from 'node:assert/strict'
import { after, before, describe, test } from 'node:test'

import { seedRecord } from '../support/repository-fixture.js'
import { createRunningScene } from '../support/running-fixture.js'
import { cleanupTempDirs } from '../support/temp-db.js'
import {
  createEmptyForm,
  formatDuration
} from '../../services/running/record-form.js'
import {
  deleteRecord,
  listDeletedRecords,
  listRecords,
  loadRecordDetail,
  restoreRecord,
  updateRecord
} from '../../services/running/record-service.js'

/**
 * 造一份改成绩的表单（基于已有记录回填）。
 * @param {object} record 成绩
 * @param {object} [overrides] 覆盖字段
 * @returns {object} 表单
 */
function formFromRecord(record, overrides = {}) {
  return {
    ...createEmptyForm(),
    event_id: record.event_id || '',
    category_id: record.category_id || '',
    event_name: record.event_name,
    province: record.province || '',
    city: record.city || '',
    race_date: record.race_date,
    project_name: record.project_name,
    distance_km: String(record.distance_km),
    finish_time: formatDuration(record.finish_time_seconds),
    net_time: formatDuration(record.net_time_seconds),
    gun_time: formatDuration(record.gun_time_seconds),
    ...overrides
  }
}

describe('成绩管理（第七阶段）', () => {
  let scene
  let repositories

  before(async () => {
    scene = await createRunningScene({ prefix: 'runtrace-records-' })
    repositories = scene.repos
  })

  after(async () => {
    await scene.close()
    cleanupTempDirs()
  })

  test('成绩列表按比赛日期倒序', async () => {
    await seedRecord(repositories, { event_name: '2024 北京马拉松', race_date: '2024-10-20' })
    await seedRecord(repositories, { event_name: '2026 北京马拉松', race_date: '2026-10-18' })
    await seedRecord(repositories, { event_name: '2025 北京马拉松', race_date: '2025-10-19' })

    const rows = await listRecords(repositories, { limit: 10 })
    const dates = rows.map((row) => row.race_date)

    assert.deepEqual(dates, ['2026-10-18', '2025-10-19', '2024-10-20'])
  })

  test('查看成绩详情（含空历史）', async () => {
    const record = await seedRecord(repositories, { event_name: '2026 成都马拉松', city: '成都' })
    const detail = await loadRecordDetail(repositories, record.id)

    assert.equal(detail.record.id, record.id)
    assert.equal(detail.record.event_name, '2026 成都马拉松')
    assert.deepEqual(detail.history, [])
  })

  test('修改成绩后产生历史记录，内容为修改前后完整数据', async () => {
    const record = await seedRecord(repositories, {
      event_name: '2026 西安马拉松',
      city: '西安',
      finish_time_seconds: 15000,
      net_time_seconds: 14900
    })

    await updateRecord(
      repositories,
      record.id,
      formFromRecord(record, { finish_time: '04:00:00', project_name: '马拉松', notes: '赛道平坦' })
    )

    const detail = await loadRecordDetail(repositories, record.id)
    assert.equal(detail.record.finish_time_seconds, 14400)
    assert.equal(detail.record.notes, '赛道平坦')
    assert.equal(detail.history.length, 1)

    const history = detail.history[0]
    assert.ok(history.modifiedAt)
    const finishChange = history.changes.find((change) => change.field === 'finish_time_seconds')
    assert.ok(finishChange, '历史中应包含完赛成绩变化')
    assert.equal(finishChange.before, '04:10:00')
    assert.equal(finishChange.after, '04:00:00')
  })

  test('多次修改的历史按时间倒序返回', async () => {
    const record = await seedRecord(repositories, { event_name: '2026 广州马拉松', city: '广州' })

    await updateRecord(repositories, record.id, formFromRecord(record, { notes: '第一次修改' }))
    await updateRecord(repositories, record.id, formFromRecord(record, { notes: '第二次修改' }))

    const detail = await loadRecordDetail(repositories, record.id)
    assert.equal(detail.history.length, 2)
    assert.equal(detail.record.notes, '第二次修改')
    const secondNotes = detail.history[0].changes.find((change) => change.field === 'notes')
    assert.equal(secondNotes.after, '第二次修改')
    const firstNotes = detail.history[1].changes.find((change) => change.field === 'notes')
    assert.equal(firstNotes.after, '第一次修改')
  })

  test('修改失败时成绩与历史均不发生部分提交', async () => {
    const record = await seedRecord(repositories, {
      event_name: '2026 兰州马拉松',
      city: '兰州',
      finish_time_seconds: 16000
    })

    const originalInsert = repositories.raceRecordHistory.insert.bind(repositories.raceRecordHistory)
    repositories.raceRecordHistory.insert = async () => {
      throw new Error('模拟历史写入失败')
    }

    try {
      await assert.rejects(
        () => updateRecord(repositories, record.id, formFromRecord(record, { finish_time: '04:30:00' })),
        /模拟历史写入失败/
      )
    } finally {
      repositories.raceRecordHistory.insert = originalInsert
    }

    const detail = await loadRecordDetail(repositories, record.id)
    assert.equal(detail.record.finish_time_seconds, 16000, '成绩应回滚到修改前')
    assert.equal(detail.history.length, 0, '历史记录不应写入')
  })

  test('删除后正常列表不再显示，出现在已删除列表', async () => {
    const record = await seedRecord(repositories, { event_name: '2026 南京马拉松', city: '南京' })
    await deleteRecord(repositories, record.id)

    const active = await listRecords(repositories, { limit: 100 })
    assert.equal(
      active.some((row) => row.id === record.id),
      false
    )

    const deleted = await listDeletedRecords(repositories, { limit: 100 })
    assert.equal(
      deleted.some((row) => row.id === record.id),
      true
    )
  })

  test('删除后历史记录仍然保留（软删除不物理删除）', async () => {
    const record = await seedRecord(repositories, { event_name: '2026 武汉马拉松', city: '武汉' })
    await updateRecord(repositories, record.id, formFromRecord(record, { notes: '删除前的修改' }))
    await deleteRecord(repositories, record.id)

    const rows = await repositories.raceRecordHistory.findByRecord(record.id, { order: 'DESC' })
    assert.equal(rows.length, 1)

    const raw = await repositories.raceRecords.findById(record.id)
    assert.ok(raw, '软删除后记录仍然存在')
    assert.ok(raw.deleted_at, 'deleted_at 应有值')
  })

  test('恢复后重新出现在正常列表', async () => {
    const record = await seedRecord(repositories, { event_name: '2026 重庆马拉松', city: '重庆' })
    await deleteRecord(repositories, record.id)
    await restoreRecord(repositories, record.id)

    const active = await listRecords(repositories, { limit: 100 })
    assert.equal(
      active.some((row) => row.id === record.id),
      true
    )

    const detail = await loadRecordDetail(repositories, record.id)
    assert.equal(detail.record.deleted_at, null)
  })
})
