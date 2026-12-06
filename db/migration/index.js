/**
 * 数据库迁移注册表。
 *
 * 版本号唯一来源：PRAGMA user_version（不使用额外的版本表）。
 * 迁移文件按版本顺序在 migrations/ 目录中独立存放，已发布的历史迁移不得修改，
 * 未来新增版本时追加 m0002-xxx.js 并登记到 MIGRATIONS。
 *
 * 本文件只做注册与校验，不执行任何 SQL。
 */

import { DB_SCHEMA_VERSION } from '../config.js'
import { DatabaseMigrationError, ERROR_CODES } from '../utils/errors.js'
import { m0001Initial } from './migrations/m0001-initial.js'
import { m0002CategorySoftDelete } from './migrations/m0002-category-soft-delete.js'
import { m0003NearbyPlaces } from './migrations/m0003-nearby-places.js'
import { m0004CategoryVenues } from './migrations/m0004-category-venues.js'

/**
 * 迁移列表，必须按版本升序且从 1 开始连续。
 * @type {ReadonlyArray<{ version: number, name: string, description?: string, up: Function, down?: Function }>}
 */
export const MIGRATIONS = Object.freeze([m0001Initial, m0002CategorySoftDelete, m0003NearbyPlaces, m0004CategoryVenues])

/** 当前 App 支持的最新数据库版本 */
export const LATEST_SCHEMA_VERSION = MIGRATIONS[MIGRATIONS.length - 1].version

/**
 * 校验迁移注册表。
 *
 * 校验项：
 * 1. 每个迁移必须有整数 version（>= 1）、非空 name、函数 up。
 * 2. 版本不能重复。
 * 3. 版本必须升序且从 1 开始连续（不允许缺号、跳版本）。
 * 4. 最新版本必须等于 App 支持的版本（DB_CONFIG.schemaVersion）。
 *
 * @param {Array<object>} [migrations] 迁移列表，默认 MIGRATIONS
 * @param {object} [options]
 * @param {number} [options.expectedVersion] 期望的最新版本，默认 DB_CONFIG.schemaVersion
 * @returns {{ targetVersion: number, migrations: ReadonlyArray<object> }} 校验后的注册表
 * @throws {DatabaseMigrationError} 注册表不合法
 */
export function validateMigrationRegistry(migrations = MIGRATIONS, { expectedVersion = DB_SCHEMA_VERSION } = {}) {
  if (!Array.isArray(migrations) || migrations.length === 0) {
    throw new DatabaseMigrationError('迁移注册表不能为空', {
      code: ERROR_CODES.MIGRATION_FAILED
    })
  }

  const seen = new Set()
  let previousVersion = 0

  for (const migration of migrations) {
    if (!migration || typeof migration !== 'object') {
      throw new DatabaseMigrationError('迁移项必须是对象', {
        code: ERROR_CODES.MIGRATION_FAILED
      })
    }

    const { version, name, up } = migration

    if (typeof version !== 'number' || !Number.isInteger(version) || version < 1) {
      throw new DatabaseMigrationError(`迁移版本号必须是从 1 开始的整数，实际：${String(version)}`, {
        code: ERROR_CODES.MIGRATION_FAILED,
        details: { version }
      })
    }
    if (typeof name !== 'string' || name.trim() === '') {
      throw new DatabaseMigrationError(`迁移 V${version} 缺少 name`, {
        code: ERROR_CODES.MIGRATION_FAILED,
        details: { version }
      })
    }
    if (typeof up !== 'function') {
      throw new DatabaseMigrationError(`迁移 V${version}（${name}）缺少 up() 函数`, {
        code: ERROR_CODES.MIGRATION_FAILED,
        details: { version, name }
      })
    }
    if (seen.has(version)) {
      throw new DatabaseMigrationError(`迁移版本号重复：V${version}`, {
        code: ERROR_CODES.MIGRATION_FAILED,
        details: { version }
      })
    }
    if (version !== previousVersion + 1) {
      throw new DatabaseMigrationError(
        `迁移版本必须从 V1 开始连续升序，V${previousVersion} 之后出现了 V${version}（禁止跳过中间版本）`,
        { code: ERROR_CODES.MIGRATION_FAILED, details: { previousVersion, version } }
      )
    }

    seen.add(version)
    previousVersion = version
  }

  if (previousVersion !== expectedVersion) {
    throw new DatabaseMigrationError(
      `迁移注册表最新版本为 V${previousVersion}，但 App 支持的数据库版本是 V${expectedVersion}`,
      {
        code: ERROR_CODES.MIGRATION_FAILED,
        details: { registryVersion: previousVersion, expectedVersion }
      }
    )
  }

  return { targetVersion: previousVersion, migrations: Object.freeze([...migrations]) }
}

/**
 * 计算从 currentVersion 升级到最新版本需要执行的迁移（升序）。
 *
 * @param {number} currentVersion 当前 user_version
 * @param {ReadonlyArray<object>} [migrations] 迁移列表，默认 MIGRATIONS
 * @returns {Array<object>} 待执行迁移
 */
export function getPendingMigrations(currentVersion, migrations = MIGRATIONS) {
  if (typeof currentVersion !== 'number' || !Number.isInteger(currentVersion) || currentVersion < 0) {
    throw new DatabaseMigrationError(`当前数据库版本不合法：${String(currentVersion)}`, {
      code: ERROR_CODES.MIGRATION_FAILED,
      details: { currentVersion }
    })
  }
  return migrations.filter((migration) => migration.version > currentVersion)
}

export default MIGRATIONS
