/**
 * 数据库模块统一出口。
 *
 * 业务层（页面 / Store / 未来的 Repository）只从本文件导入，
 * 不直接引用 db/ 下的内部文件，便于后续调整内部结构。
 *
 * 本文件不包含任何 SQL，也不打开数据库；初始化由 initDatabase() 显式触发。
 */

export {
  initDatabase,
  getDatabase,
  closeDatabase,
  isDatabaseReady
} from './init.js'

export {
  BOOTSTRAP_STATUS,
  BOOTSTRAP_CODES,
  AppBootstrapError,
  AppBootstrap,
  waitForPlusRuntime,
  getAppBootstrap,
  startDatabase,
  retryDatabase,
  getBootstrapState,
  subscribeBootstrapState,
  requireDatabase,
  getRepositories,
  isAppDatabaseReady,
  closeAppDatabase
} from './app-bootstrap.js'

export {
  restoreDatabase,
  createBackup,
  validateBackupFile,
  pruneBackups,
  buildBackupFileName,
  parseBackupFileName,
  BACKUP_FILE_PATTERN,
  PRESERVE_FILE_PREFIX
} from './backup.js'

export { runMigrations } from './migration/migration-runner.js'
export {
  MIGRATIONS,
  LATEST_SCHEMA_VERSION,
  validateMigrationRegistry,
  getPendingMigrations
} from './migration/index.js'

export {
  assertSchemaIntegrity,
  collectSchemaState,
  diffSchemaState,
  parseTableDefinition,
  EXPECTED_TABLES,
  EXPECTED_INDEXES,
  EXPECTED_FOREIGN_KEYS
} from './integrity.js'

export { Database } from './database.js'
export { DB_CONFIG, DB_NAME, DB_FILE_NAME, DB_PATH, DB_SCHEMA_VERSION, DB_BACKUP_DIR, DB_BACKUP_KEEP } from './config.js'
export { PlusSqliteDriver, createPlusSqliteDriver } from './driver/plus-sqlite-driver.js'
export {
  DatabaseError,
  DatabaseOpenError,
  DatabaseExecuteError,
  DatabaseTransactionError,
  DatabaseValidationError,
  DatabaseMigrationError,
  ERROR_CODES,
  classifySqliteError,
  isConstraintError,
  describeError,
  toDatabaseError
} from './utils/errors.js'
export { getActiveDatabase } from './connection-registry.js'

export {
  BaseRepository,
  TABLE_FIELDS,
  getTableFields,
  CREATED_AT,
  UPDATED_AT,
  DELETED_AT,
  createRepositories,
  UserProfileRepository,
  EventRepository,
  RaceCategoryRepository,
  UserEventRepository,
  RaceRecordRepository,
  RaceRecordHistoryRepository,
  AlbumRepository,
  PhotoRepository,
  CertificateRepository,
  MedalRepository,
  EventUpdateRepository,
  AppSettingsRepository
} from './repository/index.js'

export { FileManager, PRIVATE_ROOT } from './services/file-manager.js'
