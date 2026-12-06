/**
 * 迁移 V1：首次建库。
 *
 * 直接复用第三阶段的 Schema 定义（db/schema），不在此处复制另一套建表 SQL，
 * 保证“迁移执行的语句”与“Schema 测试验证的语句”永远同一份。
 *
 * 执行约束：
 * 1. 每条 CREATE TABLE / CREATE INDEX 独立执行，禁止用分号拼接多语句。
 * 2. 全部语句由 m0001-initial 迁移在同一个事务中完成，由 migration-runner 负责
 *    事务边界、user_version 更新与外键完整性检查。
 * 3. 任意一条语句失败时由外层事务回滚，不会留下半成品数据库。
 */

import { getSchemaStatements } from '../../schema/index.js'
import { DatabaseMigrationError, ERROR_CODES } from '../../utils/errors.js'

export const m0001Initial = Object.freeze({
  /** 迁移版本号，必须与 DB_CONFIG.schemaVersion 一致 */
  version: 1,
  /** 迁移名称（写入日志与错误信息） */
  name: 'initial-schema',
  /** 用途说明 */
  description: '创建 12 张核心表与 18 个索引',

  /**
   * 执行迁移。
   * @param {object} context
   * @param {import('../../database.js').Database} context.db 事务中的数据库实例
   * @param {object} [context.logger] 日志对象
   * @returns {Promise<void>}
   */
  async up({ db, logger }) {
    const statements = getSchemaStatements()
    for (const sql of statements) {
      await db.run(sql)
    }
    if (logger && typeof logger.info === 'function') {
      logger.info(`[RunTrace] V1 初始迁移完成：${statements.length} 条建表/建索引语句`)
    }
  },

  /**
   * V1 是首次建库，不支持自动降级：降级意味着删除全部用户数据。
   * 需要回到更早状态时只能恢复备份文件（db/backup.js 的 restoreDatabase）。
   * @returns {never}
   * @throws {DatabaseMigrationError} 始终抛出
   */
  down() {
    throw new DatabaseMigrationError(
      'V1 首次建库不支持自动降级：降级会删除全部表与用户数据，请改用备份恢复（restoreDatabase）',
      { code: ERROR_CODES.MIGRATION_FAILED, details: { version: 1, name: 'initial-schema' } }
    )
  }
})

export default m0001Initial
