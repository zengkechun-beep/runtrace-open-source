/**
 * EventUpdateRepository：赛事动态（报名、路线、日程、公告等）。
 *
 * 动态内容必须保留来源与来源链接（source / source_url）。
 */

import { BaseRepository } from './base-repository.js'

export class EventUpdateRepository extends BaseRepository {
  /**
   * @param {object} options
   * @param {import('../database.js').Database} options.db 数据库实例
   */
  constructor({ db }) {
    super({ db, table: 'event_updates' })
  }

  /**
   * 新增赛事动态。
   * @param {object} data 动态字段（event_id、title、content 必填）
   * @returns {Promise<object>} 创建后的动态
   */
  async createUpdate(data) {
    return this.insert(data)
  }

  /**
   * 按赛事查询动态（按发布时间降序，未发布时间的排在后面）。
   * @param {string} eventId 赛事 ID
   * @param {object} [options]
   * @param {string} [options.updateType] 动态类型
   * @param {number} [options.limit] 限制条数
   * @param {number} [options.offset] 跳过条数
   * @returns {Promise<Array<object>>} 动态列表
   */
  async findByEvent(eventId, { updateType, limit, offset } = {}) {
    const where = { event_id: eventId }
    if (updateType !== undefined) {
      where.update_type = updateType
    }
    return this.findAll({
      where,
      orderBy: [
        ['published_at', 'DESC'],
        ['created_at', 'DESC']
      ],
      limit,
      offset
    })
  }

  /**
   * 按动态类型筛选。
   * @param {string} updateType 动态类型
   * @param {object} [options]
   * @param {number} [options.limit] 限制条数
   * @returns {Promise<Array<object>>} 动态列表
   */
  async findByType(updateType, { limit } = {}) {
    return this.findAll({
      where: { update_type: updateType },
      orderBy: [['published_at', 'DESC']],
      limit
    })
  }

  /**
   * 删除动态（物理删除，动态没有软删除字段）。
   * @param {string} id 动态 ID
   * @returns {Promise<{deleted: boolean}>} 删除结果
   */
  async deleteUpdate(id) {
    return this.delete(id)
  }

  /**
   * 统计某赛事的动态数量。
   * @param {string} eventId 赛事 ID
   * @returns {Promise<number>} 数量
   */
  async countByEvent(eventId) {
    return this.count({ event_id: eventId })
  }
}

export default EventUpdateRepository
