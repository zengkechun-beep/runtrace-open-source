/**
 * 第七阶段：个人跑马统计（全部来自真实 race_records）。
 */

import assert from 'node:assert/strict'
import { after, before, describe, test } from 'node:test'

import { seedRecord } from '../support/repository-fixture.js'
import { createRunningScene } from '../support/running-fixture.js'
import { cleanupTempDirs } from '../support/temp-db.js'
import { computeStats, formatBestTime, toStatsViewModel } from '../../services/running/stats-service.js'
import { deleteRecord } from '../../services/running/record-service.js'

describe('个人跑马统计（第七阶段）', () => {
  let scene
  let repositories
  let marathon2026
  let half2025
  let marathon2025

  before(async () => {
    scene = await createRunningScene({ prefix: 'runtrace-stats-' })
    repositories = scene.repos

    marathon2026 = await seedRecord(repositories, {
      event_name: '2026 北京马拉松',
      city: '北京',
      race_date: '2026-10-18',
      project_name: '马拉松',
      distance_km: 42.195,
      finish_time_seconds: 13200
    })
    half2025 = await seedRecord(repositories, {
      event_name: '2025 上海半程马拉松',
      city: '上海',
      race_date: '2025-04-20',
      project_name: '半程马拉松',
      distance_km: 21.0975,
      finish_time_seconds: 6000
    })
    marathon2025 = await seedRecord(repositories, {
      event_name: '2025 北京马拉松',
      city: '北京',
      race_date: '2025-09-01',
      project_name: '马拉松',
      distance_km: 42.195,
      finish_time_seconds: 14000
    })
  })

  after(async () => {
    await scene.close()
    cleanupTempDirs()
  })

  test('累计参赛次数正确', async () => {
    const stats = await computeStats({ repositories })
    assert.equal(stats.totalRuns, 3)
    assert.equal(toStatsViewModel(stats).totalRuns, '3')
  })

  test('累计跑步距离正确', async () => {
    const stats = await computeStats({ repositories })
    assert.equal(Number(stats.totalDistanceKilometers.toFixed(4)), 105.4875)
  })

  test('参赛城市数量正确（去重且忽略空值）', async () => {
    const stats = await computeStats({ repositories })
    assert.equal(stats.cityCount, 2)
  })

  test('全马与半马完赛次数按距离正确区分', async () => {
    const stats = await computeStats({ repositories })
    assert.equal(stats.marathonCount, 2)
    assert.equal(stats.halfCount, 1)
  })

  test('最佳全马与最佳半马成绩正确', async () => {
    const stats = await computeStats({ repositories })

    assert.equal(stats.bestMarathon.id, marathon2026.id)
    assert.equal(stats.bestMarathon.finish_time_seconds, 13200)
    assert.equal(formatBestTime(stats.bestMarathon), '03:40:00')

    assert.equal(stats.bestHalf.id, half2025.id)
    assert.equal(formatBestTime(stats.bestHalf), '01:40:00')
  })

  test('年度统计正确（默认最近年份，可指定年份）', async () => {
    const latest = await computeStats({ repositories })
    assert.equal(latest.year, 2026)
    assert.equal(latest.yearRuns, 1)
    assert.equal(Number(latest.yearDistanceKilometers.toFixed(4)), 42.195)

    const year2025 = await computeStats({ repositories, year: 2025 })
    assert.equal(year2025.year, 2025)
    assert.equal(year2025.yearRuns, 2)
    assert.equal(Number(year2025.yearDistanceKilometers.toFixed(4)), 63.2925)
    assert.equal(year2025.totalRuns, 3, '年度筛选不应影响总览统计')
  })

  test('软删除的成绩不参与统计', async () => {
    await deleteRecord(repositories, marathon2026.id)

    const stats = await computeStats({ repositories })
    assert.equal(stats.totalRuns, 2)
    assert.equal(stats.marathonCount, 1)
    assert.equal(stats.cityCount, 2)
    assert.equal(stats.bestMarathon.id, marathon2025.id)
    assert.equal(stats.bestMarathon.finish_time_seconds, 14000)
    assert.equal(stats.year, 2025)
    assert.equal(stats.yearRuns, 2)
  })

  test('恢复成绩后统计重新计算', async () => {
    await repositories.raceRecords.restoreRecord(marathon2026.id)

    const stats = await computeStats({ repositories })
    assert.equal(stats.totalRuns, 3)
    assert.equal(stats.marathonCount, 2)
    assert.equal(stats.bestMarathon.id, marathon2026.id)
    assert.equal(Number(stats.totalDistanceKilometers.toFixed(4)), 105.4875)
    assert.equal(stats.year, 2026)
  })
})
