/**
 * RaceCategoryRepository：赛事比赛项目（全马、半马等）。
 *
 * 删除规则（第三阶段已验收，不得修改）：
 * - race_categories.event_id → events.id 是 ON DELETE RESTRICT（赛事不能被级联删除）
 * - race_records.category_id → race_categories.id 是 ON DELETE SET NULL（成绩不丢）
 * - user_events.category_id → race_categories.id 是 ON DELETE SET NULL（报名关系不丢）
 */

import { DatabaseValidationError, ERROR_CODES } from '../utils/errors.js'
import { BaseRepository } from './base-repository.js'

export class RaceCategoryRepository extends BaseRepository {
  /**
   * @param {object} options
   * @param {import('../database.js').Database} options.db 数据库实例
   */
  constructor({ db }) {
    super({ db, table: 'race_categories' })
  }

  /**
   * 新增比赛项目。项目必须属于未删除的赛事。
   * @param {object} data 项目字段（必须包含 event_id）
   * @returns {Promise<object>} 创建后的项目
   */
  async createCategory(data) {
    await this._assertEventUsable(data && data.event_id)
    return this.insert(data)
  }

  /**
   * 批量为同一赛事创建比赛项目（同一事务，任一条失败整体回滚）。
   * @param {string} eventId 赛事 ID
   * @param {Array<object>} categories 项目数据（event_id 会被统一覆盖）
   * @returns {Promise<Array<object>>} 创建后的项目
   */
  async createManyCategories(eventId, categories) {
    await this._assertEventUsable(eventId)
    if (!Array.isArray(categories) || categories.length === 0) {
      throw new DatabaseValidationError('批量创建项目需要非空数组', { field: 'categories' })
    }
    const rows = categories.map((category) => ({ ...category, event_id: eventId }))
    return this.insertMany(rows)
  }

  /**
   * 查询某赛事的全部项目。
   * @param {string} eventId 赛事 ID
   * @param {object} [options]
   * @param {number} [options.limit] 限制条数
   * @returns {Promise<Array<object>>} 项目列表（按距离降序）
   */
  async findByEvent(eventId, { limit } = {}) {
    return this.findAll({
      where: { event_id: eventId },
      orderBy: [
        ['distance_km', 'DESC'],
        ['name', 'ASC']
      ],
      limit
    })
  }

  /**
   * 批量查询多个赛事的项目（一次 SQL，避免列表页 N+1 查询）。
   * @param {Array<string>} eventIds 赛事 ID 列表
   * @param {object} [options]
   * @param {number} [options.limit] 限制条数
   * @returns {Promise<Array<object>>} 项目列表（按赛事、距离降序）
   */
  async findByEvents(eventIds, { limit } = {}) {
    if (!Array.isArray(eventIds) || eventIds.length === 0) {
      return []
    }
    return this.findAll({
      where: { event_id: eventIds },
      orderBy: [
        ['event_id', 'ASC'],
        ['distance_km', 'DESC'],
        ['name', 'ASC']
      ],
      limit
    })
  }

  /**
   * 查询项目的报名信息。
   * @param {string} id 项目 ID
   * @returns {Promise<object|null>} 报名相关字段（不存在时抛 DB_NOT_FOUND）
   */
  async getRegistrationInfo(id) {
    const row = await this.findByIdOrFail(id)
    return {
      id: row.id,
      event_id: row.event_id,
      name: row.name,
      distance_km: row.distance_km,
      registration_fee: row.registration_fee,
      participant_limit: row.participant_limit,
      registration_start: row.registration_start,
      registration_end: row.registration_end,
      registration_status: row.registration_status
    }
  }

  /**
   * 更新项目资料。
   * @param {string} id 项目 ID
   * @param {object} changes 变更字段
   * @returns {Promise<object>} 更新后的项目
   */
  async updateCategory(id, changes) {
    if (changes && Object.prototype.hasOwnProperty.call(changes, 'event_id')) {
      await this._assertEventUsable(changes.event_id)
    }
    return this.update(id, changes)
  }

  /**
   * 删除项目（物理删除）。
   *
   * 关联数据由外键处理：成绩与报名关系中的 category_id 会被置为 NULL，
   * 个人成绩与报名记录本身不会丢失。
   *
   * 注意：用户数据仍引用该项目时，应改用 `removeOrSoftDeleteCategory()`，
   * 否则会丢失用户的参赛状态 / 完赛记录的项目关联（V2 起支持项目软删除）。
   *
   * @param {string} id 项目 ID
   * @returns {Promise<{deleted: boolean}>} 删除结果
   */
  async deleteCategory(id) {
    return this.delete(id)
  }

  /**
   * 统计该项目被多少条用户数据引用（参赛状态 / 完赛记录）。
   * @param {string} id 项目 ID
   * @returns {Promise<{ userEvents: number, raceRecords: number, total: number }>}
   */
  async countUserReferences(id) {
    const userEvents = await this.db.get(
      'SELECT COUNT(*) AS total FROM "user_events" WHERE "category_id" = ?',
      [id]
    )
    const raceRecords = await this.db.get(
      'SELECT COUNT(*) AS total FROM "race_records" WHERE "category_id" = ?',
      [id]
    )
    const events = Number(userEvents ? userEvents.total : 0)
    const records = Number(raceRecords ? raceRecords.total : 0)
    return { userEvents: events, raceRecords: records, total: events + records }
  }

  /**
   * 软删除项目（V2）：标记 deleted_at，保留项目行与用户关联。
   * @param {string} id 项目 ID
   * @returns {Promise<object>} 软删除后的项目
   */
  async softDeleteCategory(id) {
    return this.softDelete(id)
  }

  /**
   * 恢复已软删除的项目。
   * @param {string} id 项目 ID
   * @returns {Promise<object>} 恢复后的项目
   */
  async restoreCategory(id) {
    return this.restore(id)
  }

  /**
   * 查询已软删除的项目。
   * @param {object} [options]
   * @param {number} [options.limit]
   * @param {number} [options.offset]
   * @returns {Promise<Array<object>>} 已删除项目
   */
  async findDeletedCategories({ limit, offset } = {}) {
    return this.findDeleted({ limit, offset })
  }

  /**
   * 物理删除项目（仅限确认没有任何用户数据引用时使用）。
   *
   * `race_categories` 在 V2 起使用软删除，`BaseRepository.delete()` 会拒绝；
   * 因此这里直接执行物理删除 SQL。同步服务只有在
   * `countUserReferences()` 为 0 时才会调用它。
   *
   * @param {string} id 项目 ID
   * @returns {Promise<{ deleted: number }>} 实际删除行数
   */
  async hardDeleteCategory(id) {
    const result = await this.db.run('DELETE FROM "race_categories" WHERE "id" = ?', [id])
    return { deleted: result.changes }
  }

  /**
   * 安全删除项目：被用户数据引用时软删除，否则物理删除。
   *
   * 这是同步服务删除本地多余项目时必须使用的方法：
   * - 有 user_events / race_records 引用 → 只置 deleted_at，用户数据仍指向该项目；
   * - 无任何引用 → 物理删除（外键级联/置空不会再影响任何用户数据）。
   *
   * @param {string} id 项目 ID
   * @returns {Promise<{ id: string, action: 'soft_deleted'|'deleted', references: { userEvents: number, raceRecords: number, total: number } }>}
   */
  async removeOrSoftDeleteCategory(id) {
    const references = await this.countUserReferences(id)
    if (references.total > 0) {
      await this.softDeleteCategory(id)
      return { id, action: 'soft_deleted', references }
    }
    await this.hardDeleteCategory(id)
    return { id, action: 'deleted', references }
  }

  /**
   * 删除某个赛事的全部项目（同一事务）。
   * @param {string} eventId 赛事 ID
   * @returns {Promise<{deleted: number}>} 删除数量
   */
  async deleteCategoriesByEvent(eventId) {
    return this.db.transaction(async () => {
      const result = await this.db.run('DELETE FROM "race_categories" WHERE "event_id" = ?', [
        eventId
      ])
      return { deleted: result.changes }
    })
  }

  /**
   * 统计某赛事的项目数量。
   * @param {string} eventId 赛事 ID
   * @returns {Promise<number>} 数量
   */
  async countByEvent(eventId) {
    return this.count({ event_id: eventId })
  }

  /**
   * 校验赛事存在且未被软删除。
   * @param {*} eventId 赛事 ID
   * @returns {Promise<void>}
   */
  async _assertEventUsable(eventId) {
    if (typeof eventId !== 'string' || eventId.trim().length === 0) {
      throw new DatabaseValidationError('项目必须关联一个赛事（event_id）', { field: 'event_id' })
    }
    const event = await this.db.get(
      'SELECT "id", "deleted_at" FROM "events" WHERE "id" = ? LIMIT 1',
      [eventId]
    )
    if (!event) {
      throw new DatabaseValidationError(`赛事不存在：${eventId}`, {
        field: 'event_id',
        code: ERROR_CODES.FOREIGN_KEY_CONSTRAINT
      })
    }
    if (event.deleted_at !== null && event.deleted_at !== undefined) {
      throw new DatabaseValidationError(`赛事已删除，不能添加比赛项目：${eventId}`, {
        field: 'event_id',
        code: ERROR_CODES.FOREIGN_KEY_CONSTRAINT
      })
    }
  }
}

export default RaceCategoryRepository
