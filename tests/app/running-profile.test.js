/**
 * 第七阶段：个人资料（首次创建、重复读取、修改保存、重启后仍然存在）。
 *
 * 使用真实 SQLite 文件与真实 Repository，不 Mock 数据层。
 */

import assert from 'node:assert/strict'
import { after, before, describe, test } from 'node:test'

import { Database } from '../../db/database.js'
import { createRepositories } from '../../db/repository/index.js'
import { createRunningScene } from '../support/running-fixture.js'
import { cleanupTempDirs } from '../support/temp-db.js'
import { loadProfile, saveProfile } from '../../services/running/profile-service.js'

describe('个人资料（第七阶段）', () => {
  let scene
  let repositories

  before(async () => {
    scene = await createRunningScene({ prefix: 'runtrace-profile-' })
    repositories = scene.repos
  })

  after(async () => {
    try {
      await scene.close()
    } catch (error) {
      // 最后一个用例已经关闭连接，这里忽略重复关闭
    }
    cleanupTempDirs()
  })

  test('首次使用时创建默认个人资料', async () => {
    const profile = await loadProfile(repositories.userProfile)

    assert.ok(profile.id, '应当生成资料 ID')
    assert.equal(profile.nickname, '跑者')
    assert.equal(profile.running_years, 0)
    assert.equal(await repositories.userProfile.count({}), 1)
  })

  test('再次进入读取已有资料（不会重复创建）', async () => {
    const first = await loadProfile(repositories.userProfile)
    const second = await loadProfile(repositories.userProfile)

    assert.equal(second.id, first.id)
    assert.equal(await repositories.userProfile.count({}), 1)
  })

  test('修改资料后立即保存到数据库', async () => {
    const profile = await loadProfile(repositories.userProfile)
    await saveProfile(repositories.userProfile, profile.id, {
      nickname: '张跑跑',
      running_years: '6',
      bio: '全马 PB 3:30，目标是跑遍全国。'
    })

    const refreshed = await repositories.userProfile.requireProfile()
    assert.equal(refreshed.nickname, '张跑跑')
    assert.equal(refreshed.running_years, 6)
    assert.equal(refreshed.bio, '全马 PB 3:30，目标是跑遍全国。')
  })

  test('关闭并重新打开数据库后资料仍然存在', async () => {
    await scene.db.close()

    const db = new Database({ driver: scene.createDriver(), config: scene.config })
    await db.open()
    try {
      const reopened = createRepositories({ db, fileManager: scene.fileManager })

      const profile = await reopened.userProfile.requireProfile()
      assert.equal(profile.nickname, '张跑跑')
      assert.equal(profile.running_years, 6)
      assert.equal(await reopened.userProfile.count({}), 1)
    } finally {
      await db.close()
    }
  })
})
