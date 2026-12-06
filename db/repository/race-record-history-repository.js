/**
 * RaceRecordHistoryRepository：成绩修改历史。
 *
 * 约束（第五阶段任务书）：
 * - 历史记录只由 RaceRecordRepository 在同一个事务中写入。
 * - 普通业务流程不允许修改或删除历史记录。
 * - 只有物理删除成绩时，才由外键 race_record_history.record_id → race_records.id
 *   ON DELETE CASCADE 级联删除历史。
 */

import { DatabaseValidationError, ERROR_CODES } from '../utils/errors.js'
import { parseJson } from '../utils/json.js'
import { BaseRepository } from './base-repository.js'

export class RaceRecordHistoryRepository extends BaseRepository {
  /**
   * @param {object} options
   * @param {import('../database.js').Database} options.db 数据库实例
   */
  constructor({ db }) {
    super({ db, table: 'race_record_history' })
  }

  /**
   * 查询某条成绩的全部修改历史（按修改时间升序）。
   * @param {string} recordId 成绩 ID
   * @param {object} [options]
   * @param {'ASC'|'DESC'} [options.order] 排序方向
   * @returns {Promise<Array<object>>} 历史记录（old_data / new_data 为原始 JSON 文本）
   */
  async findByRecord(recordId, { order = 'ASC' } = {}) {
    const direction = String(order).toUpperCase()
    if (direction !== 'ASC' && direction !== 'DESC') {
      throw new DatabaseValidationError('排序方向只能是 ASC 或 DESC', { field: 'order' })
    }
    return this.findAll({
      where: { record_id: recordId },
      orderBy: [
        ['modified_at', direction],
        ['id', direction]
      ]
    })
  }

  /**
   * 查询某条成绩最近一次修改历史。
   * @param {string} recordId 成绩 ID
   * @returns {Promise<object|null>} 历史记录
   */
  async findLatest(recordId) {
    const rows = await this.findByRecord(recordId, { order: 'DESC' })
    return rows.length > 0 ? rows[0] : null
  }

  /**
   * 查询某次修改的旧数据（已解析为对象）。
   * @param {string} id 历史记录 ID
   * @returns {Promise<object>} 修改前的数据
   */
  async getOldData(id) {
    const row = await this.findByIdOrFail(id)
    return parseJson(row.old_data, { field: 'old_data' })
  }

  /**
   * 查询某次修改的新数据（已解析为对象）。
   * @param {string} id 历史记录 ID
   * @returns {Promise<object>} 修改后的数据
   */
  async getNewData(id) {
    const row = await this.findByIdOrFail(id)
    return parseJson(row.new_data, { field: 'new_data' })
  }

  /**
   * 查询单条历史记录，并把 old_data / new_data 解析为对象。
   * @param {string} id 历史记录 ID
   * @returns {Promise<object>} 解析后的历史记录
   */
  async findByIdWithParsedData(id) {
    const row = await this.findByIdOrFail(id)
    return {
      ...row,
      old_data: parseJson(row.old_data, { field: 'old_data' }),
      new_data: parseJson(row.new_data, { field: 'new_data' })
    }
  }

  /**
   * 禁止普通业务修改历史记录。
   * @returns {Promise<never>} 总是抛错
   */
  async update() {
    throw new DatabaseValidationError('成绩修改历史不允许修改', {
      field: 'race_record_history',
      code: ERROR_CODES.INVALID_ARGUMENT
    })
  }

  /**
   * 禁止普通业务删除历史记录。
   * @returns {Promise<never>} 总是抛错
   */
  async delete() {
    throw new DatabaseValidationError('成绩修改历史不允许删除（仅物理删除成绩时级联清理）', {
      field: 'race_record_history',
      code: ERROR_CODES.INVALID_ARGUMENT
    })
  }
}

export default RaceRecordHistoryRepository
