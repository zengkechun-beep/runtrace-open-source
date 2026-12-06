/**
 * 数据库集中配置。
 *
 * 所有数据库名称、文件名、路径、版本号、备份策略只允许在此处定义，
 * 其他模块必须从本文件导入，禁止重复硬编码。
 *
 * 注意：SQLite 仅 uni-app App 端（Android/iOS）可用，
 * 因此数据库文件放在 App 私有目录 `_doc`，不放入任何可公开访问目录。
 */

/** 数据库别名（plus.sqlite 的 name 参数） */
export const DB_NAME = 'runtrace'

/** 数据库文件名 */
export const DB_FILE_NAME = 'runtrace.db'

/** 数据库文件路径：App 私有目录 */
export const DB_PATH = `_doc/${DB_FILE_NAME}`

/** 数据库描述 */
export const DB_DESCRIPTION = '跑迹 RunTrace 本地单机数据库'

/** 当前数据库结构版本（PRAGMA user_version 的目标值） */
export const DB_SCHEMA_VERSION = 4

/** 升级前备份目录：App 私有目录 */
export const DB_BACKUP_DIR = '_doc/backup'

/** 默认备份保留数量 */
export const DB_BACKUP_KEEP = 3

/** busy_timeout（毫秒）：并发写入时等待锁的时长 */
export const DB_BUSY_TIMEOUT_MS = 5000

/** 完整的只读配置对象，便于整体注入与测试覆盖 */
export const DB_CONFIG = Object.freeze({
  name: DB_NAME,
  fileName: DB_FILE_NAME,
  path: DB_PATH,
  description: DB_DESCRIPTION,
  schemaVersion: DB_SCHEMA_VERSION,
  backupDir: DB_BACKUP_DIR,
  backupKeep: DB_BACKUP_KEEP,
  busyTimeoutMs: DB_BUSY_TIMEOUT_MS
})

export default DB_CONFIG
