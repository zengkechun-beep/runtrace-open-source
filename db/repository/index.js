/**
 * Repository 统一出口。
 *
 * 业务层通过这里获取数据访问对象，不直接拼 SQL、不直接调用驱动。
 * 所有 Repository 共享同一个 Database 实例（事务因此能覆盖跨 Repository 的操作）。
 */

export { BaseRepository } from './base-repository.js'
export {
  TABLE_FIELDS,
  getTableFields,
  CREATED_AT,
  UPDATED_AT,
  DELETED_AT
} from './table-fields.js'

export { UserProfileRepository } from './user-profile-repository.js'
export { EventRepository } from './event-repository.js'
export { RaceCategoryRepository } from './race-category-repository.js'
export { UserEventRepository } from './user-event-repository.js'
export { RaceRecordRepository } from './race-record-repository.js'
export { RaceRecordHistoryRepository } from './race-record-history-repository.js'
export { AlbumRepository } from './album-repository.js'
export { PhotoRepository } from './photo-repository.js'
export { CertificateRepository } from './certificate-repository.js'
export { MedalRepository } from './medal-repository.js'
export { EventUpdateRepository } from './event-update-repository.js'
export { AppSettingsRepository } from './app-settings-repository.js'

import { UserProfileRepository } from './user-profile-repository.js'
import { EventRepository } from './event-repository.js'
import { RaceCategoryRepository } from './race-category-repository.js'
import { UserEventRepository } from './user-event-repository.js'
import { RaceRecordRepository } from './race-record-repository.js'
import { RaceRecordHistoryRepository } from './race-record-history-repository.js'
import { AlbumRepository } from './album-repository.js'
import { PhotoRepository } from './photo-repository.js'
import { CertificateRepository } from './certificate-repository.js'
import { MedalRepository } from './medal-repository.js'
import { EventUpdateRepository } from './event-update-repository.js'
import { AppSettingsRepository } from './app-settings-repository.js'

/**
 * 一次性创建 12 个 Repository，共用同一个 Database 与 FileManager。
 * @param {object} options
 * @param {import('../database.js').Database} options.db 数据库实例
 * @param {import('../services/file-manager.js').FileManager} [options.fileManager] 文件管理服务
 * @returns {object} 全部 Repository
 */
export function createRepositories({ db, fileManager = null } = {}) {
  const history = new RaceRecordHistoryRepository({ db })
  return {
    userProfile: new UserProfileRepository({ db }),
    events: new EventRepository({ db }),
    raceCategories: new RaceCategoryRepository({ db }),
    userEvents: new UserEventRepository({ db }),
    raceRecords: new RaceRecordRepository({ db, historyRepository: history }),
    raceRecordHistory: history,
    albums: new AlbumRepository({ db, fileManager }),
    photos: new PhotoRepository({ db, fileManager }),
    certificates: new CertificateRepository({ db, fileManager }),
    medals: new MedalRepository({ db, fileManager }),
    eventUpdates: new EventUpdateRepository({ db }),
    appSettings: new AppSettingsRepository({ db })
  }
}
