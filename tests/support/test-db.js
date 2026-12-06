/**
 * 第四阶段测试共用的场景构造工具。
 *
 * 所有测试都使用真实 SQLite 文件（NodeSqliteDriver + node:sqlite），
 * 不使用内存数据库，也不模拟 SQLite 行为。
 */

import path from 'node:path'
import { DB_SCHEMA_VERSION } from '../../db/config.js'
import { NodeSqliteDriver } from './node-sqlite-driver.js'
import { createTempDir } from './temp-db.js'

/**
 * 构造一份指向临时目录的数据库配置。
 * @param {string} directory 临时目录
 * @param {object} [overrides] 覆盖项
 * @returns {object} 配置对象
 */
export function createTestConfig(directory, overrides = {}) {
  return {
    name: 'runtrace-test',
    fileName: 'runtrace.db',
    path: path.join(directory, 'runtrace.db'),
    description: '跑迹测试数据库',
    schemaVersion: DB_SCHEMA_VERSION,
    backupDir: path.join(directory, 'backup'),
    backupKeep: 3,
    busyTimeoutMs: 1000,
    ...overrides
  }
}

/**
 * 创建一个测试场景：临时目录 + 配置 + 驱动工厂。
 * @param {string} [prefix] 临时目录前缀
 * @param {object} [overrides] 配置覆盖项
 * @returns {{directory: string, config: object, driverFactory: Function, createDriver: Function}}
 */
export function createTestScene(prefix = 'runtrace-phase4-', overrides = {}) {
  const directory = createTempDir(prefix)
  const config = createTestConfig(directory, overrides)

  return {
    directory,
    config,
    driverFactory: (options) => new NodeSqliteDriver({ path: options.path }),
    createDriver: ({ path: dbPath = config.path, enableForeignKeys = true } = {}) =>
      new NodeSqliteDriver({ path: dbPath, enableForeignKeys })
  }
}

/**
 * 只有一个自增计数表的最小数据库，用于测试事务与版本管理。
 * @param {object} options
 * @param {string} options.path 数据库文件路径
 * @param {boolean} [options.open] 是否打开
 * @returns {Promise<{driver: NodeSqliteDriver, run: Function}>}
 */
export async function createCounterDriver({ path: dbPath, open = true } = {}) {
  const driver = new NodeSqliteDriver({ path: dbPath })
  if (open) {
    await driver.open()
  }
  return driver
}
