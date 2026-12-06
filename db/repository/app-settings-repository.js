/**
 * AppSettingsRepository：应用设置（key-value）。
 *
 * 约定：
 * - key 是主键（不允许自动生成，由调用方给出）；
 * - value 统一按字符串保存，JSON 配置用 setJson / getJson 转换；
 * - JSON 解析失败必须抛明确错误，不能静默返回错误数据。
 */

import { DatabaseValidationError, ERROR_CODES } from '../utils/errors.js'
import { parseJson, stringifyJson } from '../utils/json.js'
import { BaseRepository } from './base-repository.js'

export class AppSettingsRepository extends BaseRepository {
  /**
   * @param {object} options
   * @param {import('../database.js').Database} options.db 数据库实例
   */
  constructor({ db }) {
    super({ db, table: 'app_settings' })
  }

  /**
   * 读取配置项。
   * @param {string} key 配置键
   * @returns {Promise<object|null>} 配置行
   */
  async getSetting(key) {
    return this.findById(key)
  }

  /**
   * 读取配置值（不存在返回 null）。
   * @param {string} key 配置键
   * @returns {Promise<string|null>} 配置值
   */
  async getValue(key) {
    const row = await this.getSetting(key)
    return row ? row.value : null
  }

  /**
   * 写入配置（存在则更新，不存在则插入）。
   * @param {string} key 配置键
   * @param {string} value 配置值
   * @returns {Promise<object>} 配置行
   */
  async setValue(key, value) {
    if (typeof value !== 'string') {
      throw new DatabaseValidationError('配置值必须是字符串（JSON 请用 setJson）', {
        field: 'value',
        code: ERROR_CODES.INVALID_ARGUMENT
      })
    }
    return this.db.transaction(async () => {
      const existing = await this.findById(key)
      if (existing) {
        return this.update(key, { value })
      }
      return this.insert({ key, value })
    })
  }

  /**
   * 读取 JSON 配置。
   * @param {string} key 配置键
   * @param {*} [fallback] 配置不存在时的返回值
   * @returns {Promise<*>} 解析后的配置值
   */
  async getJson(key, fallback = null) {
    const row = await this.getSetting(key)
    if (!row) {
      return fallback
    }
    return parseJson(row.value, { field: key })
  }

  /**
   * 写入 JSON 配置。
   * @param {string} key 配置键
   * @param {*} value 任意可序列化值
   * @returns {Promise<object>} 配置行
   */
  async setJson(key, value) {
    const text = stringifyJson(value, { field: key })
    return this.setValue(key, text)
  }

  /**
   * 删除配置。
   * @param {string} key 配置键
   * @returns {Promise<{deleted: boolean}>} 删除结果
   */
  async deleteSetting(key) {
    const exists = await this.exists({ key })
    if (!exists) {
      return { deleted: false, key }
    }
    return this.delete(key)
  }

  /**
   * 查询全部配置（按 key 升序）。
   * @returns {Promise<Array<object>>} 配置列表
   */
  async listSettings() {
    return this.findAll({ orderBy: [['key', 'ASC']] })
  }

  /**
   * 判断配置是否存在。
   * @param {string} key 配置键
   * @returns {Promise<boolean>} 是否存在
   */
  async hasSetting(key) {
    return this.exists({ key })
  }
}

export default AppSettingsRepository
