/**
 * 个人资料服务（V1.0 单机，无注册登录，只有一份本地资料）。
 *
 * 页面只调用这里，不直接拼 SQL、不直接操作驱动。
 */

import { DatabaseValidationError } from '../../db/utils/errors.js'

/** 首次使用时的默认资料 */
export const DEFAULT_PROFILE = Object.freeze({
  nickname: '跑者',
  running_years: 0,
  bio: ''
})

/**
 * 读取本地资料；首次使用时自动创建默认资料。
 * @param {object} userProfileRepository UserProfileRepository
 * @returns {Promise<object>} 资料
 */
export async function loadProfile(userProfileRepository) {
  return userProfileRepository.ensureProfile({ ...DEFAULT_PROFILE })
}

/**
 * 校验并转换资料编辑表单。
 * @param {object} form 表单（字符串）
 * @returns {{nickname: string, running_years: number|null, bio: string|null}} 可写字段
 * @throws {DatabaseValidationError} 校验失败
 */
export function buildProfileChanges(form = {}) {
  const nickname =
    form.nickname === null || form.nickname === undefined ? '' : String(form.nickname).trim()

  if (nickname === '') {
    throw new DatabaseValidationError('昵称不能为空', { field: 'nickname' })
  }
  if (nickname.length > 64) {
    throw new DatabaseValidationError('昵称不能超过 64 个字符', { field: 'nickname' })
  }

  const runningYearsText =
    form.running_years === null || form.running_years === undefined
      ? ''
      : String(form.running_years).trim()

  let runningYears = null
  if (runningYearsText !== '') {
    if (!/^\d+$/.test(runningYearsText)) {
      throw new DatabaseValidationError('跑龄必须是整数（年）', { field: 'running_years' })
    }
    runningYears = Number(runningYearsText)
    if (runningYears < 0 || runningYears > 100) {
      throw new DatabaseValidationError('跑龄应在 0 到 100 年之间', { field: 'running_years' })
    }
  }

  const bioText = form.bio === null || form.bio === undefined ? '' : String(form.bio).trim()
  if (bioText.length > 2000) {
    throw new DatabaseValidationError('个人简介不能超过 2000 个字符', { field: 'bio' })
  }

  return {
    nickname,
    running_years: runningYears,
    bio: bioText === '' ? null : bioText
  }
}

/**
 * 保存资料修改。
 * @param {object} userProfileRepository UserProfileRepository
 * @param {string} profileId 资料 ID
 * @param {object} form 表单
 * @returns {Promise<object>} 更新后的资料
 */
export async function saveProfile(userProfileRepository, profileId, form) {
  const changes = buildProfileChanges(form)
  return userProfileRepository.update(profileId, changes)
}

/**
 * 把资料转换为编辑表单（字符串绑定）。
 * @param {object} profile 资料
 * @returns {object} 表单
 */
export function profileToForm(profile = {}) {
  return {
    nickname: profile.nickname || '',
    running_years:
      profile.running_years === null || profile.running_years === undefined
        ? ''
        : String(profile.running_years),
    bio: profile.bio || ''
  }
}
