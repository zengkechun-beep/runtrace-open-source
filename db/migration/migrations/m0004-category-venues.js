/** 各比赛项目的起终点名称；只新增列，不触及用户档案与相册。 */
import { DatabaseMigrationError, ERROR_CODES } from '../../utils/errors.js'

export const m0004CategoryVenues = {
  version: 4,
  name: 'category-venues',
  description: '按项目缓存起终点名称',
  async up({ db }) {
    await db.run('ALTER TABLE "race_categories" ADD COLUMN "start_venue" TEXT')
    await db.run('ALTER TABLE "race_categories" ADD COLUMN "finish_venue" TEXT')
  },
  down() {
    throw new DatabaseMigrationError('数据库迁移不支持自动降级，请使用备份恢复', {
      code: ERROR_CODES.MIGRATION_FAILED
    })
  }
}
