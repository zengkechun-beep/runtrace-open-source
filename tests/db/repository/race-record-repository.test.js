/**
 * RaceRecordRepository / RaceRecordHistoryRepository 测试（真实 SQLite 文件）。
 *
 * 重点验证：
 * - 修改成绩必须在同一事务内写入历史；
 * - 历史写入失败时成绩更新回滚；
 * - 软删除不会删除历史、证书、奖牌。
 */

import assert from 'node:assert/strict'
import { after, before, describe, test } from 'node:test'

import { RaceRecordRepository } from '../../../db/repository/race-record-repository.js'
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
  scene = await createRepositoryScene({ prefix: 'runtrace-records-' })
  repos = scene.repos
})

after(async () => {
  await scene.close()
  cleanupTempDirs()
})

describe('RaceRecordRepository', () => {
  test('新增成绩后可按 ID 查询，秒数与日期正确保存', async () => {
    const record = await seedRecord(repos, {
      event_name: '2026 北京马拉松',
      race_date: '2026-10-18',
      finish_time_seconds: 13200
    })
    const found = await repos.raceRecords.findById(record.id)
    assert.equal(found.finish_time_seconds, 13200)
    assert.equal(found.race_date, '2026-10-18')
    assert.equal(found.source_type, 'manual')
    assert.ok(found.created_at)
  })

  test('允许保存赛事库中不存在的完赛记录（event_id / category_id 为空）', async () => {
    const record = await repos.raceRecords.createRecord({
      event_name: '县城半程马拉松',
      province: '河北',
      city: '保定',
      race_date: '2025-04-12',
      project_name: '半程马拉松',
      distance_km: 21.0975,
      finish_time_seconds: 6100,
      source_type: 'manual'
    })
    assert.equal(record.event_id, null)
    assert.equal(record.category_id, null)
    assert.equal(record.event_name, '县城半程马拉松')
  })

  test('比赛项目必须属于所选赛事', async () => {
    const eventA = await seedEvent(repos, { name: '赛事 A', city: '北京' })
    const eventB = await seedEvent(repos, { name: '赛事 B', city: '上海' })
    const categoryB = await seedCategory(repos, eventB.id, { name: '马拉松', distance_km: 42.195 })

    await assert.rejects(
      () =>
        repos.raceRecords.createRecord({
          event_id: eventA.id,
          category_id: categoryB.id,
          event_name: '赛事 A',
          race_date: '2026-10-18',
          project_name: '马拉松',
          distance_km: 42.195,
          source_type: 'manual'
        }),
      (error) => error instanceof DatabaseValidationError && /不属于/.test(error.message)
    )
  })

  test('修改成绩同时写入历史记录（旧数据与新数据）', async () => {
    const record = await seedRecord(repos, { event_name: '历史测试赛事', finish_time_seconds: 13200 })

    const updated = await repos.raceRecords.updateRecord(record.id, {
      finish_time_seconds: 13000,
      net_time_seconds: 12900
    })
    assert.equal(updated.finish_time_seconds, 13000)

    const history = await repos.raceRecordHistory.findByRecord(record.id)
    assert.equal(history.length, 1)
    assert.equal(history[0].record_id, record.id)
    assert.equal(JSON.parse(history[0].old_data).finish_time_seconds, 13200)
    assert.equal(JSON.parse(history[0].new_data).finish_time_seconds, 13000)
    assert.ok(history[0].modified_at)
  })

  test('历史记录写入失败时成绩更新整体回滚', async () => {
    const record = await seedRecord(repos, { event_name: '回滚测试赛事', finish_time_seconds: 13200 })
    const failing = new RaceRecordRepository({
      db: scene.db,
      historyRepository: {
        insert: async () => {
          throw new Error('历史写入失败')
        }
      }
    })

    await assert.rejects(
      () => failing.updateRecord(record.id, { finish_time_seconds: 12000 }),
      /历史写入失败/
    )

    const unchanged = await repos.raceRecords.findById(record.id)
    assert.equal(unchanged.finish_time_seconds, 13200)
    assert.equal((await repos.raceRecordHistory.findByRecord(record.id)).length, 0)
  })

  test('软删除后列表不可见，恢复后重新可见', async () => {
    const record = await seedRecord(repos, { event_name: '软删除成绩赛事' })

    await repos.raceRecords.softDeleteRecord(record.id)
    assert.equal(await repos.raceRecords.findActiveById(record.id), null)

    const visible = await repos.raceRecords.listRecords()
    assert.equal(visible.some((row) => row.id === record.id), false)

    const deleted = await repos.raceRecords.findDeletedRecords()
    assert.equal(deleted.some((row) => row.id === record.id), true)

    const restored = await repos.raceRecords.restoreRecord(record.id)
    assert.equal(restored.deleted_at, null)
    assert.equal((await repos.raceRecords.listRecords()).some((row) => row.id === record.id), true)
  })

  test('软删除成绩不会删除历史、证书与奖牌', async () => {
    const record = await seedRecord(repos, { event_name: '软删除保留关联赛事' })
    await repos.raceRecords.updateRecord(record.id, { finish_time_seconds: 13100 })
    const certificate = await repos.certificates.addCertificate({
      record_id: record.id,
      file_path: scene.filePath('_doc/certificates/c1.pdf'),
      file_name: 'c1.pdf',
      file_size: 1024,
      mime_type: 'application/pdf',
      certificate_type: 'electronic'
    })
    const medal = await repos.medals.createMedal({
      record_id: record.id,
      medal_name: '完赛奖牌',
      design_template: 'classic',
      design_version: 1
    })

    await repos.raceRecords.softDeleteRecord(record.id)

    assert.equal((await repos.raceRecordHistory.findByRecord(record.id)).length, 1)
    assert.ok(await repos.certificates.findById(certificate.id))
    assert.ok(await repos.medals.findById(medal.id))
  })

  test('最佳全马与最佳半马成绩计算正确', async () => {
    await repos.raceRecords.createRecord({
      event_name: '全马 A',
      race_date: '2024-10-20',
      project_name: '马拉松',
      distance_km: 42.195,
      finish_time_seconds: 14400,
      source_type: 'manual'
    })
    await repos.raceRecords.createRecord({
      event_name: '全马 B',
      race_date: '2025-10-19',
      project_name: '马拉松',
      distance_km: 42.195,
      finish_time_seconds: 13800,
      source_type: 'manual'
    })
    await repos.raceRecords.createRecord({
      event_name: '半马 A',
      race_date: '2025-04-13',
      project_name: '半程马拉松',
      distance_km: 21.0975,
      finish_time_seconds: 6300,
      source_type: 'manual'
    })
    // 短距离不应被当作全马
    await repos.raceRecords.createRecord({
      event_name: '十公里',
      race_date: '2025-05-01',
      project_name: '十公里',
      distance_km: 10,
      finish_time_seconds: 3000,
      source_type: 'manual'
    })

    const all = await repos.raceRecords.listRecords()
    const marathonTimes = all
      .filter((row) => row.distance_km >= 42 && row.distance_km < 43 && row.finish_time_seconds !== null)
      .map((row) => row.finish_time_seconds)
    const halfTimes = all
      .filter((row) => row.distance_km >= 21 && row.distance_km < 22 && row.finish_time_seconds !== null)
      .map((row) => row.finish_time_seconds)

    const bestMarathon = await repos.raceRecords.findBestMarathon()
    assert.equal(bestMarathon.finish_time_seconds, Math.min(...marathonTimes))
    assert.equal(bestMarathon.distance_km >= 42 && bestMarathon.distance_km < 43, true)

    const bestHalf = await repos.raceRecords.findBestHalfMarathon()
    assert.equal(bestHalf.finish_time_seconds, Math.min(...halfTimes))
  })

  test('累计参赛次数、累计距离、参赛城市数量统计正确', async () => {
    const runsBefore = await repos.raceRecords.countRuns()
    const distanceBefore = await repos.raceRecords.totalDistance()
    const citiesBefore = await repos.raceRecords.countCities()

    await repos.raceRecords.createRecord({
      event_name: '统计赛事 1',
      city: '拉萨',
      race_date: '2025-06-01',
      project_name: '马拉松',
      distance_km: 42.195,
      finish_time_seconds: 15000,
      source_type: 'manual'
    })
    await repos.raceRecords.createRecord({
      event_name: '统计赛事 2',
      city: '拉萨',
      race_date: '2025-09-01',
      project_name: '半程马拉松',
      distance_km: 21.0975,
      finish_time_seconds: 6600,
      source_type: 'manual'
    })

    assert.equal(await repos.raceRecords.countRuns(), runsBefore + 2)
    const distanceAfter = await repos.raceRecords.totalDistance()
    assert.equal(Math.abs(distanceAfter - distanceBefore - 63.2925) < 0.0005, true)
    assert.equal(await repos.raceRecords.countCities(), citiesBefore + 1)
  })

  test('按年份、城市、项目、赛事查询成绩', async () => {
    const event = await seedEvent(repos, { name: '查询赛事', city: '银川' })
    const record = await seedRecord(repos, {
      event_id: event.id,
      event_name: '查询赛事',
      city: '银川',
      race_date: '2023-09-24',
      project_name: '马拉松'
    })

    assert.equal((await repos.raceRecords.findByYear(2023)).some((row) => row.id === record.id), true)
    assert.equal((await repos.raceRecords.findByYear('2023')).some((row) => row.id === record.id), true)
    assert.equal((await repos.raceRecords.findByCity('银川')).some((row) => row.id === record.id), true)
    assert.equal(
      (await repos.raceRecords.findByProject('马拉松')).some((row) => row.id === record.id),
      true
    )
    assert.equal((await repos.raceRecords.findByEvent(event.id)).some((row) => row.id === record.id), true)

    await assert.rejects(
      () => repos.raceRecords.findByYear('2023; DROP TABLE race_records'),
      (error) => error instanceof DatabaseValidationError
    )
  })

  test('listRecords 支持组合筛选与分页', async () => {
    const rows = await repos.raceRecords.listRecords({ city: '北京', limit: 2, offset: 0 })
    assert.equal(rows.length <= 2, true)
    assert.equal(rows.every((row) => row.city === '北京'), true)

    await assert.rejects(
      () => repos.raceRecords.listRecords({ limit: 1001 }),
      (error) => error instanceof DatabaseError || error instanceof DatabaseValidationError
    )
  })

  test('备注中的文本按字面保存，不会造成注入', async () => {
    const record = await seedRecord(repos, {
      event_name: '注入测试赛事',
      notes: "'; DROP TABLE race_records; -- 完赛"
    })
    const found = await repos.raceRecords.findById(record.id)
    assert.equal(found.notes, "'; DROP TABLE race_records; -- 完赛")
    assert.equal((await repos.raceRecords.count({})) > 0, true)
  })
})

describe('RaceRecordHistoryRepository', () => {
  test('按时间排序查询历史，并可单独读取旧数据与新数据', async () => {
    const record = await seedRecord(repos, { event_name: '多次修改赛事', finish_time_seconds: 13200 })
    await repos.raceRecords.updateRecord(record.id, { finish_time_seconds: 13100 })
    await repos.raceRecords.updateRecord(record.id, { finish_time_seconds: 13000 })

    const ascending = await repos.raceRecordHistory.findByRecord(record.id, { order: 'ASC' })
    assert.equal(ascending.length, 2)
    assert.equal(JSON.parse(ascending[0].new_data).finish_time_seconds, 13100)
    assert.equal(JSON.parse(ascending[1].new_data).finish_time_seconds, 13000)

    const descending = await repos.raceRecordHistory.findByRecord(record.id, { order: 'DESC' })
    assert.equal(JSON.parse(descending[0].new_data).finish_time_seconds, 13000)

    const latest = await repos.raceRecordHistory.findLatest(record.id)
    assert.equal(latest.id, descending[0].id)

    const oldData = await repos.raceRecordHistory.getOldData(latest.id)
    assert.equal(oldData.finish_time_seconds, 13100)

    const newData = await repos.raceRecordHistory.getNewData(latest.id)
    assert.equal(newData.finish_time_seconds, 13000)
  })

  test('历史记录不允许被更新或删除', async () => {
    const record = await seedRecord(repos, { event_name: '历史保护赛事' })
    await repos.raceRecords.updateRecord(record.id, { finish_time_seconds: 12900 })
    const history = await repos.raceRecordHistory.findByRecord(record.id)

    await assert.rejects(
      () => repos.raceRecordHistory.update(history[0].id, { new_data: '{}' }),
      (error) => error instanceof DatabaseValidationError
    )
    await assert.rejects(
      () => repos.raceRecordHistory.delete(history[0].id),
      (error) => error instanceof DatabaseValidationError
    )
    assert.ok(await repos.raceRecordHistory.findById(history[0].id))
  })

  test('物理删除成绩时历史随外键级联删除（只有此时允许）', async () => {
    const record = await seedRecord(repos, { event_name: '物理删除赛事' })
    await repos.raceRecords.updateRecord(record.id, { finish_time_seconds: 12800 })
    assert.equal((await repos.raceRecordHistory.findByRecord(record.id)).length, 1)

    await scene.db.run('DELETE FROM "race_records" WHERE "id" = ?', [record.id])

    assert.equal(await repos.raceRecords.findById(record.id), null)
    assert.equal((await repos.raceRecordHistory.findByRecord(record.id)).length, 0)
  })

  test('查询不存在的成绩历史返回空数组，非法 ID 被拒绝', async () => {
    assert.deepEqual(await repos.raceRecordHistory.findByRecord('01920000-0000-4000-8000-0000000000aa'), [])
    await assert.rejects(
      () => repos.raceRecordHistory.findByRecord('not-a-uuid'),
      (error) => error instanceof DatabaseValidationError
    )
    await assert.rejects(
      () => repos.raceRecordHistory.getOldData('01920000-0000-4000-8000-0000000000ab'),
      (error) => error instanceof DatabaseError && error.code === ERROR_CODES.NOT_FOUND
    )
  })
})
