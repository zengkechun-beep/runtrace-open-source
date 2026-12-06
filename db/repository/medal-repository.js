/**
 * MedalRepository：电子奖牌（一条完赛记录最多对应一枚奖牌）。
 *
 * 规则：
 * - record_id 有唯一索引，重复创建会被数据库拒绝（映射为 DB_UNIQUE_CONSTRAINT）；
 * - 软删除成绩不会自动删除奖牌（奖牌记录独立保留）；
 * - 奖牌设计升级只更新 design_template / design_version，不删除用户已有奖牌记录。
 */

import { DatabaseValidationError, ERROR_CODES } from '../utils/errors.js'
import { BaseRepository } from './base-repository.js'

export class MedalRepository extends BaseRepository {
  /**
   * @param {object} options
   * @param {import('../database.js').Database} options.db 数据库实例
   * @param {import('../services/file-manager.js').FileManager} [options.fileManager] 文件管理服务
   */
  constructor({ db, fileManager = null }) {
    super({ db, table: 'medals' })
    this.fileManager = fileManager
  }

  /**
   * 创建电子奖牌记录。
   * @param {object} data 奖牌字段（record_id、medal_name 必填）
   * @returns {Promise<object>} 创建后的奖牌
   */
  async createMedal(data) {
    return this.insert(data)
  }

  /**
   * 按成绩查询奖牌（一条成绩最多一枚）。
   * @param {string} recordId 成绩 ID
   * @returns {Promise<object|null>} 奖牌
   */
  async findByRecord(recordId) {
    return this.findOne({ record_id: recordId })
  }

  /**
   * 按一批成绩批量查询奖牌（避免奖牌墙逐条查询）。
   * @param {Array<string>} recordIds 成绩 ID 列表
   * @returns {Promise<Array<object>>} 奖牌列表
   */
  async findByRecords(recordIds) {
    if (!Array.isArray(recordIds) || recordIds.length === 0) {
      return []
    }
    return this.findAll({ where: { record_id: recordIds } })
  }

  /**
   * 更新奖牌（名称 / 模板 / 图片路径 / 真实奖牌照片）。
   * @param {string} id 奖牌 ID
   * @param {object} changes 变更字段
   * @returns {Promise<object>} 更新后的奖牌
   */
  async updateMedal(id, changes) {
    return this.update(id, changes)
  }

  /**
   * 按成绩更新奖牌。
   * @param {string} recordId 成绩 ID
   * @param {object} changes 变更字段
   * @returns {Promise<object>} 更新后的奖牌
   */
  async updateByRecord(recordId, changes) {
    const medal = await this.findByRecord(recordId)
    if (!medal) {
      throw new DatabaseValidationError(`该成绩还没有电子奖牌：${String(recordId)}`, {
        field: 'record_id',
        code: ERROR_CODES.NOT_FOUND
      })
    }
    return this.update(medal.id, changes)
  }

  /**
   * 删除奖牌记录：先提交数据库，再清理奖牌图片文件。
   * @param {string} id 奖牌 ID
   * @returns {Promise<{medal: object, cleanup: {deleted: Array<string>, failed: Array<object>}}>} 删除结果
   */
  async deleteMedal(id) {
    const medal = await this.findByIdOrFail(id)

    await this.db.transaction(async () => {
      await this.db.run('DELETE FROM "medals" WHERE "id" = ?', [id])
    })

    if (!this.fileManager) {
      return { medal, cleanup: { deleted: [], failed: [] } }
    }
    const cleanup = await this.fileManager.deleteMany([
      medal.medal_image_path,
      medal.real_medal_photo_path
    ])
    return { medal, cleanup }
  }

  /**
   * 查询奖牌列表。
   * @param {object} [options]
   * @param {number} [options.limit] 限制条数
   * @param {number} [options.offset] 跳过条数
   * @returns {Promise<Array<object>>} 奖牌列表（按生成时间降序）
   */
  async listMedals({ limit, offset } = {}) {
    return this.findAll({
      orderBy: [
        ['generated_at', 'DESC'],
        ['created_at', 'DESC']
      ],
      limit,
      offset
    })
  }
}

export default MedalRepository
