/**
 * UserProfileRepository 测试（真实 SQLite 文件）。
 */

import assert from 'node:assert/strict'
import { after, before, describe, test } from 'node:test'

import { DatabaseError, DatabaseValidationError, ERROR_CODES } from '../../../db/utils/errors.js'
import { cleanupTempDirs } from '../../support/temp-db.js'
import { createRepositoryScene } from '../../support/repository-fixture.js'

let scene
let repos

before(async () => {
  scene = await createRepositoryScene({ prefix: 'runtrace-profile-' })
  repos = scene.repos
})

after(async () => {
  await scene.close()
  cleanupTempDirs()
})

describe('UserProfileRepository', () => {
  test('初始没有资料：getProfile 返回 null，hasProfile 为 false', async () => {
    assert.equal(await repos.userProfile.getProfile(), null)
    assert.equal(await repos.userProfile.hasProfile(), false)
  })

  test('requireProfile 在没有资料时抛 DB_NOT_FOUND', async () => {
    await assert.rejects(
      () => repos.userProfile.requireProfile(),
      (error) => error instanceof DatabaseError && error.code === ERROR_CODES.NOT_FOUND
    )
  })

  test('创建资料后可以查询，且只允许一份', async () => {
    const profile = await repos.userProfile.createProfile({
      nickname: '跑者小曾',
      running_years: 6,
      bio: '第五次跑北马'
    })
    assert.ok(profile.id)
    assert.equal(profile.nickname, '跑者小曾')
    assert.equal(profile.created_at.endsWith('Z'), true)

    const loaded = await repos.userProfile.getProfile()
    assert.equal(loaded.id, profile.id)
    assert.equal(await repos.userProfile.hasProfile(), true)

    await assert.rejects(
      () => repos.userProfile.createProfile({ nickname: '第二个人' }),
      (error) => error instanceof DatabaseValidationError && /只允许一份/.test(error.message)
    )
  })

  test('ensureProfile 幂等：已存在时返回同一条记录', async () => {
    const existing = await repos.userProfile.requireProfile()
    const same = await repos.userProfile.ensureProfile({ nickname: '不会生效' })
    assert.equal(same.id, existing.id)
    assert.equal(same.nickname, '跑者小曾')
  })

  test('更新昵称 / 头像 / 跑龄 / 简介', async () => {
    const profile = await repos.userProfile.requireProfile()

    const renamed = await repos.userProfile.updateNickname(profile.id, '新昵称')
    assert.equal(renamed.nickname, '新昵称')

    const withAvatar = await repos.userProfile.updateAvatar(profile.id, '_doc/avatar/me.jpg')
    assert.equal(withAvatar.avatar_path, '_doc/avatar/me.jpg')

    const years = await repos.userProfile.updateRunningYears(profile.id, 7)
    assert.equal(years.running_years, 7)

    const bio = await repos.userProfile.updateBio(profile.id, '新的简介')
    assert.equal(bio.bio, '新的简介')

    const cleared = await repos.userProfile.updateAvatar(profile.id, null)
    assert.equal(cleared.avatar_path, null)
  })

  test('非法字段与非法类型被拒绝', async () => {
    const profile = await repos.userProfile.requireProfile()
    await assert.rejects(
      () => repos.userProfile.update(profile.id, { nickname: 123 }),
      (error) => error instanceof DatabaseValidationError
    )
    await assert.rejects(
      () => repos.userProfile.update(profile.id, { running_years: '很多年' }),
      (error) => error instanceof DatabaseValidationError
    )
    await assert.rejects(
      () => repos.userProfile.update(profile.id, { not_a_field: 1 }),
      (error) => error instanceof DatabaseValidationError && /不存在字段/.test(error.message)
    )
  })
})
