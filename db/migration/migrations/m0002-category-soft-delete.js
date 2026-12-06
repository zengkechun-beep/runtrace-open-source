/**
 * V2 迁移：为 race_categories 增加 deleted_at（项目软删除）。
 *
 * 背景：服务端删除比赛项目时，本地不能直接物理删除，否则
 * user_events.category_id / race_records.category_id 会被外键置空，
 * 用户的参赛状态与完赛记录会失去项目关联。改为软删除后：
 * - 已删除项目不再出现在赛事详情的项目列表中；
 * - 用户已有数据仍保留原 category_id。
 *
 * 只做「加列」，不修改 V1 的建表语句，也不改动任何历史迁移文件。
 */

import { DatabaseMigrationError, ERROR_CODES } from '../../utils/errors.js'

export const m0002CategorySoftDelete = {
  version: 2,
  name: 'category-soft-delete',
  description: '为 race_categories 增加 deleted_at，支持项目软删除以保留用户关联',

  /**
   * @param {{ db: import('../../database.js').Database, logger?: Console }} context
   */
  async up({ db, logger }) {
    if (logger && typeof logger.info === 'function') {
      logger.info('[RunTrace] 数据库迁移 V2：为 race_categories 增加 deleted_at')
    }
    await db.run('ALTER TABLE "race_categories" ADD COLUMN "deleted_at" TEXT')
  },

  /**
   * SQLite（尤其是 Android 内置的 3.28）不支持可靠的 DROP COLUMN，
   * 因此不提供自动降级，避免半删除状态破坏用户数据。
   */
  down() {
    throw new DatabaseMigrationError('数据库迁移不支持自动降级，请使用备份恢复（restoreDatabase）', {
      code: ERROR_CODES.MIGRATION_FAILED
    })
  }
}

export default m0002CategorySoftDelete
