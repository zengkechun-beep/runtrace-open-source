/** V3：赛事周边资料只缓存公开商家信息，用户相册保持私有。 */

import { DatabaseMigrationError, ERROR_CODES } from '../../utils/errors.js'

export const m0003NearbyPlaces = {
  version: 3,
  name: 'event-nearby-places',
  description: '为赛事增加起终点酒店和美食的审核后缓存',
  async up({ db, logger }) {
    if (logger && typeof logger.info === 'function') {
      logger.info('[RunTrace] 数据库迁移 V3：增加赛事周边资料')
    }
    await db.run('ALTER TABLE "events" ADD COLUMN "nearby_places" TEXT NOT NULL DEFAULT \'[]\'')
  },
  down() {
    throw new DatabaseMigrationError('数据库迁移不支持自动降级，请使用备份恢复（restoreDatabase）', {
      code: ERROR_CODES.MIGRATION_FAILED
    })
  }
}

export default m0003NearbyPlaces
