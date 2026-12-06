/**
 * 完整备份的固定参数。
 *
 * 单独成文件的原因：备份格式版本会随包结构演进，页面、服务与测试都要读同一份
 * 常量；散落在各处会出现“manifest 里写 1、校验时按 2 判断”的错位。
 */

/** 备份包结构版本（与数据库 schema 版本相互独立）。 */
export const BACKUP_FORMAT_VERSION = 1

/** 备份包内根目录名。 */
export const BACKUP_ROOT = 'RunTrace_Backup'

/** 与 manifest.json 的 versionName 保持一致的应用版本。 */
export const BACKUP_APP_VERSION = '1.0.0'

/** 备份包内各分类目录（相对 BACKUP_ROOT）。 */
export const BACKUP_DIRECTORIES = {
  database: 'database',
  medals: 'medals',
  albums: 'albums',
  certificates: 'certificates'
}

/** 备份包内的清单文件名。 */
export const BACKUP_MANIFEST_NAME = 'manifest.json'

/** 数据库在备份包内的相对路径。 */
export const BACKUP_DATABASE_ENTRY = `${BACKUP_ROOT}/${BACKUP_DIRECTORIES.database}/runtrace.db`

/** 备份文件名的前缀与扩展名。 */
export const BACKUP_FILE_PREFIX = 'RunTrace_Backup'
export const BACKUP_FILE_EXTENSION = '.zip'

/** 归档校验用的哈希算法标识（写入 manifest，便于将来替换）。 */
export const BACKUP_CHECKSUM_ALGORITHM = 'sha256'

/** 恢复前保护副本与临时解压目录所在目录（相对 FileManager 私有根）。 */
export const BACKUP_WORK_DIR = 'backup'
