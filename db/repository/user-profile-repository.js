/**
 * UserProfileRepository：本地个人资料（V1.0 单机，只有一份主要资料，无注册登录）。
 */

import { DatabaseError, DatabaseValidationError, ERROR_CODES } from '../utils/errors.js'
import { BaseRepository } from './base-repository.js'

export class UserProfileRepository extends BaseRepository {
  /**
   * @param {object} options
   * @param {import('../database.js').Database} options.db 数据库实例
   */
  constructor({ db }) {
    super({ db, table: 'user_profile' })
  }

  /**
   * 获取本地用户资料（没有时返回 null）。
   * @returns {Promise<object|null>} 资料
   */
  async getProfile() {
    return this.findOne({}, { orderBy: [['created_at', 'ASC']] })
  }

  /**
   * 获取本地用户资料，没有时抛出 DB_NOT_FOUND。
   * @returns {Promise<object>} 资料
   */
  async requireProfile() {
    const profile = await this.getProfile()
    if (!profile) {
      throw new DatabaseError('本地还没有用户资料', {
        code: ERROR_CODES.NOT_FOUND,
        details: { table: this.table }
      })
    }
    return profile
  }

  /**
   * 创建用户资料。V1.0 只允许一份资料。
   * @param {object} data 资料字段（nickname / avatar_path / running_years / bio）
   * @returns {Promise<object>} 创建后的资料
   */
  async createProfile(data = {}) {
    const existing = await this.count({})
    if (existing > 0) {
      throw new DatabaseValidationError('本地已存在用户资料，V1.0 只允许一份', {
        field: 'user_profile',
        code: ERROR_CODES.INVALID_ARGUMENT
      })
    }
    return this.insert(data)
  }

  /**
   * 确保资料存在：存在则返回，不存在则创建。
   * @param {object} [defaults] 创建时使用的默认字段
   * @returns {Promise<object>} 资料
   */
  async ensureProfile(defaults = {}) {
    const existing = await this.getProfile()
    if (existing) {
      return existing
    }
    return this.insert(defaults)
  }

  /**
   * 更新昵称。
   * @param {string} id 资料 ID
   * @param {string} nickname 昵称
   * @returns {Promise<object>} 更新后的资料
   */
  async updateNickname(id, nickname) {
    return this.update(id, { nickname })
  }

  /**
   * 更新头像路径。
   * @param {string} id 资料 ID
   * @param {string|null} avatarPath 头像文件路径
   * @returns {Promise<object>} 更新后的资料
   */
  async updateAvatar(id, avatarPath) {
    return this.update(id, { avatar_path: avatarPath })
  }

  /**
   * 更新跑龄（年）。
   * @param {string} id 资料 ID
   * @param {number|null} runningYears 跑龄
   * @returns {Promise<object>} 更新后的资料
   */
  async updateRunningYears(id, runningYears) {
    return this.update(id, { running_years: runningYears })
  }

  /**
   * 更新个人简介。
   * @param {string} id 资料 ID
   * @param {string|null} bio 简介
   * @returns {Promise<object>} 更新后的资料
   */
  async updateBio(id, bio) {
    return this.update(id, { bio })
  }

  /**
   * 判断是否已创建资料。
   * @returns {Promise<boolean>} 是否存在
   */
  async hasProfile() {
    return this.exists({})
  }
}

export default UserProfileRepository
