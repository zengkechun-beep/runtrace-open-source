/**
 * UserEventRepository：用户与赛事的关系（收藏 / 报名 / 中签 / 完赛）。
 *
 * 注意：
 * - user_status 是「用户个人参赛状态」，与 events.event_status（赛事本身状态）、
 *   race_categories.registration_status（报名阶段）是三个不同概念，不能混用。
 * - 唯一性由数据库的两条部分唯一索引保证：
 *   category_id IS NULL     → (event_id) 唯一
 *   category_id IS NOT NULL → (event_id, category_id) 唯一
 *   因此这里必须先按「含 NULL 的组合」查重，再决定插入还是更新。
 */

import { DatabaseValidationError } from '../utils/errors.js'
import { BaseRepository } from './base-repository.js'

export class UserEventRepository extends BaseRepository {
  /**
   * @param {object} options
   * @param {import('../database.js').Database} options.db 数据库实例
   */
  constructor({ db }) {
    super({ db, table: 'user_events' })
  }

  /**
   * 查询某个赛事（可指定项目）的用户关系。
   * @param {string} eventId 赛事 ID
   * @param {string|null} [categoryId] 项目 ID，null 表示不分项目
   * @returns {Promise<object|null>} 关系记录
   */
  async findRelation(eventId, categoryId = null) {
    return this.findOne({ event_id: eventId, category_id: categoryId })
  }

  /**
   * 查询用户对某赛事的参赛状态。
   * @param {string} eventId 赛事 ID
   * @param {string|null} [categoryId] 项目 ID
   * @returns {Promise<string|null>} user_status，没有关系时返回 null
   */
  async getStatus(eventId, categoryId = null) {
    const relation = await this.findRelation(eventId, categoryId)
    return relation ? relation.user_status : null
  }

  /**
   * 设置（或创建）用户参赛状态。
   *
   * 已存在同一 event_id + category_id 的关系时更新，不会产生重复记录。
   *
   * @param {object} input
   * @param {string} input.event_id 赛事 ID
   * @param {string|null} [input.category_id] 项目 ID
   * @param {string} input.user_status 用户状态
   * @param {string|null} [input.registration_time] 报名时间（ISO UTC）
   * @param {string|null} [input.notes] 备注
   * @returns {Promise<object>} 关系记录
   */
  async setStatus({ event_id, category_id = null, user_status, registration_time, notes }) {
    if (typeof event_id !== 'string' || event_id.trim().length === 0) {
      throw new DatabaseValidationError('必须指定赛事（event_id）', { field: 'event_id' })
    }

    const payload = { user_status }
    if (registration_time !== undefined) {
      payload.registration_time = registration_time
    }
    if (notes !== undefined) {
      payload.notes = notes
    }

    return this.db.transaction(async () => {
      const existing = await this.findRelation(event_id, category_id)
      if (existing) {
        return this.update(existing.id, payload)
      }
      return this.insert({
        event_id,
        category_id,
        ...payload
      })
    })
  }

  /**
   * 收藏赛事（重复收藏是幂等的，返回同一条记录）。
   * @param {string} eventId 赛事 ID
   * @param {object} [options]
   * @param {string|null} [options.category_id] 项目 ID
   * @param {string|null} [options.notes] 备注
   * @returns {Promise<object>} 关系记录
   */
  async favorite(eventId, { category_id = null, notes } = {}) {
    const existing = await this.findRelation(eventId, category_id)
    if (existing) {
      return existing
    }
    return this.setStatus({ event_id: eventId, category_id, user_status: 'favorite', notes })
  }

  /**
   * 取消收藏（删除关系记录）。
   * @param {string} eventId 赛事 ID
   * @param {object} [options]
   * @param {string|null} [options.category_id] 项目 ID
   * @returns {Promise<{deleted: boolean}>} 删除结果
   */
  async unfavorite(eventId, { category_id = null } = {}) {
    const relation = await this.findRelation(eventId, category_id)
    if (!relation) {
      return { deleted: false }
    }
    return this.delete(relation.id)
  }

  /**
   * 设置为已报名。
   * @param {string} eventId 赛事 ID
   * @param {object} [options]
   * @param {string|null} [options.category_id] 项目 ID
   * @param {string|null} [options.registration_time] 报名时间
   * @returns {Promise<object>} 关系记录
   */
  async setRegistered(eventId, { category_id = null, registration_time } = {}) {
    return this.setStatus({
      event_id: eventId,
      category_id,
      user_status: 'registered',
      registration_time
    })
  }

  /**
   * 设置为已中签。
   * @param {string} eventId 赛事 ID
   * @param {object} [options]
   * @param {string|null} [options.category_id] 项目 ID
   * @returns {Promise<object>} 关系记录
   */
  async setSelected(eventId, { category_id = null } = {}) {
    return this.setStatus({ event_id: eventId, category_id, user_status: 'selected' })
  }

  /**
   * 设置为未中签。
   * @param {string} eventId 赛事 ID
   * @param {object} [options]
   * @param {string|null} [options.category_id] 项目 ID
   * @returns {Promise<object>} 关系记录
   */
  async setNotSelected(eventId, { category_id = null } = {}) {
    return this.setStatus({ event_id: eventId, category_id, user_status: 'not_selected' })
  }

  /**
   * 设置为已完赛。
   * @param {string} eventId 赛事 ID
   * @param {object} [options]
   * @param {string|null} [options.category_id] 项目 ID
   * @returns {Promise<object>} 关系记录
   */
  async setCompleted(eventId, { category_id = null } = {}) {
    return this.setStatus({ event_id: eventId, category_id, user_status: 'completed' })
  }

  /**
   * 更新报名时间。
   * @param {string} relationId 关系 ID
   * @param {string|null} registrationTime 报名时间（ISO UTC）
   * @returns {Promise<object>} 关系记录
   */
  async updateRegistrationTime(relationId, registrationTime) {
    return this.update(relationId, { registration_time: registrationTime })
  }

  /**
   * 更新备注。
   * @param {string} relationId 关系 ID
   * @param {string|null} notes 备注
   * @returns {Promise<object>} 关系记录
   */
  async updateNotes(relationId, notes) {
    return this.update(relationId, { notes })
  }

  /**
   * 查询全部个人赛事计划（按创建时间倒序）。
   * @param {object} [options]
   * @param {number} [options.limit] 限制条数
   * @param {number} [options.offset] 跳过条数
   * @returns {Promise<Array<object>>} 关系列表
   */
  async listPlans({ limit, offset } = {}) {
    return this.findAll({
      orderBy: [
        ['created_at', 'DESC'],
        ['id', 'ASC']
      ],
      limit,
      offset
    })
  }

  /**
   * 按状态筛选赛事。
   * @param {string} status 用户状态
   * @param {object} [options]
   * @param {number} [options.limit] 限制条数
   * @returns {Promise<Array<object>>} 关系列表
   */
  async findByStatus(status, { limit } = {}) {
    return this.findAll({
      where: { user_status: status },
      orderBy: [['created_at', 'DESC']],
      limit
    })
  }

  /**
   * 查询某个赛事的全部用户关系（不同项目各一条）。
   * @param {string} eventId 赛事 ID
   * @returns {Promise<Array<object>>} 关系列表
   */
  async findByEvent(eventId) {
    return this.findAll({ where: { event_id: eventId }, orderBy: [['created_at', 'ASC']] })
  }

  /**
   * 统计某个状态的赛事数量。
   * @param {string} status 用户状态
   * @returns {Promise<number>} 数量
   */
  async countByStatus(status) {
    return this.count({ user_status: status })
  }
}

export default UserEventRepository
