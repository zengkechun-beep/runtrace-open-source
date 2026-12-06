/**
 * 迁移执行器。
 *
 * 流程（每个版本一个事务）：
 * 1. 读取 PRAGMA user_version。
 * 2. 版本高于 App 支持版本 → 直接报错，不支持自动降级。
 * 3. 计算待执行迁移（必须从 currentVersion + 1 开始连续）。
 * 4. 仅当已有数据库（currentVersion > 0）需要升级时，先执行升级前备份。
 * 5. 逐个迁移：事务内 up() → 写入 user_version → PRAGMA foreign_key_check → （可选）quick_check → 提交。
 * 6. 任意一步失败：回滚当前事务，user_version 不增加，原始错误通过 cause 保留。
 *
 * 注意：SQLite 的 PRAGMA foreign_keys 不能在事务内部切换，因此本执行器
 * 全程保持外键开启（由驱动在 open 时开启并校验），不在迁移中关闭外键。
 */

import { DB_SCHEMA_VERSION } from '../config.js'
import { DatabaseMigrationError, ERROR_CODES, describeError } from '../utils/errors.js'
import { MIGRATIONS, validateMigrationRegistry } from './index.js'

/**
 * 执行数据库迁移。
 *
 * @param {import('../database.js').Database} db 数据库实例（已打开）
 * @param {object} [options]
 * @param {number} [options.targetVersion] 目标版本，默认 DB_CONFIG.schemaVersion
 * @param {ReadonlyArray<object>} [options.migrations] 迁移列表，默认 MIGRATIONS
 * @param {((info: { fromVersion: number, targetVersion: number, pending: Array<object> }) => Promise<*>)|null} [options.beforeUpgrade]
 *        升级前回调（用于备份）。仅在已有数据库需要升级时调用；抛错即中止升级。
 * @param {object} [options.logger] 日志对象，默认 console
 * @returns {Promise<{ fromVersion: number, toVersion: number, applied: Array<{version: number, name: string}>, backup: * }>}
 *          迁移结果
 * @throws {DatabaseMigrationError} 版本过高、迁移失败（含 cause）
 */
export async function runMigrations(
  db,
  { targetVersion = DB_SCHEMA_VERSION, migrations = MIGRATIONS, beforeUpgrade = null, logger = console } = {}
) {
  const registry = validateMigrationRegistry(migrations, { expectedVersion: targetVersion })
  const effectiveTarget = registry.targetVersion

  const fromVersion = await db.getUserVersion()

  if (fromVersion > effectiveTarget) {
    throw new DatabaseMigrationError(
      `数据库版本 V${fromVersion} 高于当前 App 支持的 V${effectiveTarget}，拒绝打开（不支持自动降级，请升级 App 或恢复旧版备份）`,
      {
        code: ERROR_CODES.VERSION_UNSUPPORTED,
        details: { fromVersion, targetVersion: effectiveTarget }
      }
    )
  }

  const pending = registry.migrations.filter((migration) => migration.version > fromVersion)

  if (pending.length === 0) {
    return { fromVersion, toVersion: fromVersion, applied: [], backup: null }
  }

  const expectedNext = fromVersion + 1
  if (pending[0].version !== expectedNext) {
    throw new DatabaseMigrationError(
      `缺少迁移 V${expectedNext}：数据库当前 V${fromVersion}，下一个可用迁移是 V${pending[0].version}（禁止跳过中间版本）`,
      {
        code: ERROR_CODES.MIGRATION_FAILED,
        details: { fromVersion, nextMigration: pending[0].version, targetVersion: effectiveTarget }
      }
    )
  }

  let backup = null
  if (fromVersion > 0 && typeof beforeUpgrade === 'function') {
    backup = await beforeUpgrade({
      fromVersion,
      targetVersion: effectiveTarget,
      pending: pending.map((migration) => ({ version: migration.version, name: migration.name }))
    })
  }

  const applied = []

  for (const migration of pending) {
    try {
      await db.transaction(async (tx) => {
        await migration.up({ db: tx, logger })

        // 迁移自己的语句执行完之后才写版本号：失败时 user_version 不会提前增加
        await tx.setUserVersion(migration.version)

        const violations = await tx.foreignKeyCheck()
        if (violations.length > 0) {
          throw new DatabaseMigrationError(
            `迁移 V${migration.version} 完成后外键检查发现 ${violations.length} 条违规记录`,
            { code: ERROR_CODES.MIGRATION_FAILED, details: { violations } }
          )
        }

        const health = await tx.quickCheck()
        if (health !== 'ok') {
          throw new DatabaseMigrationError(`迁移 V${migration.version} 后数据库完整性检查未通过：${health}`, {
            code: ERROR_CODES.MIGRATION_FAILED,
            details: { quickCheck: health }
          })
        }
      })
    } catch (error) {
      throw new DatabaseMigrationError(
        `升级到 V${migration.version}（${migration.name}）失败，已回滚到 V${fromVersion}：${describeError(error)}`,
        {
          code: ERROR_CODES.MIGRATION_FAILED,
          cause: error,
          details: {
            fromVersion,
            version: migration.version,
            name: migration.name,
            applied: applied.map((item) => item.version)
          }
        }
      )
    }

    applied.push({ version: migration.version, name: migration.name })
    if (logger && typeof logger.info === 'function') {
      logger.info(`[RunTrace] 数据库迁移完成：V${migration.version}（${migration.name}）`)
    }
  }

  return {
    fromVersion,
    toVersion: applied[applied.length - 1].version,
    applied,
    backup
  }
}

export default runMigrations
