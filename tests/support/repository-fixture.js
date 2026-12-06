/**
 * 第五阶段测试共用的 Repository 场景构造工具。
 *
 * 全部基于真实 SQLite 文件（NodeSqliteDriver + node:sqlite）与真实文件系统，
 * 不使用内存数据库，也不 Mock Repository。
 */

import fs from 'node:fs'
import path from 'node:path'
import { initDatabase } from '../../db/init.js'
import { clearActiveDatabase } from '../../db/connection-registry.js'
import { createRepositories } from '../../db/repository/index.js'
import { FileManager } from '../../db/services/file-manager.js'
import { createTestScene } from './test-db.js'

/** 测试期间屏蔽日志噪音 */
export const silentLogger = {
  log() {},
  info() {},
  warn() {},
  error() {},
  debug() {}
}

/**
 * 创建一套 Repository 场景：临时目录 + 已初始化的数据库 + FileManager + 12 个 Repository。
 * @param {object} [options]
 * @param {string} [options.prefix] 临时目录前缀
 * @returns {Promise<object>} 场景对象
 */
export async function createRepositoryScene({ prefix = 'runtrace-repo-' } = {}) {
  const scene = createTestScene(prefix)
  const db = await initDatabase({
    driver: scene.createDriver(),
    config: scene.config,
    // 必须显式传工厂：默认工厂是 plus 驱动，在 Node 环境下无法创建“同类型驱动”，
    // 会让备份校验（validateBackupFile）误报“备份文件不存在”。
    driverFactory: scene.driverFactory,
    logger: silentLogger
  })
  const fileDriver = scene.createDriver()
  const fileManager = new FileManager({
    driver: fileDriver,
    privateRoot: scene.directory,
    logger: silentLogger
  })
  const repos = createRepositories({ db, fileManager })

  return {
    ...scene,
    db,
    fileManager,
    repos,
    /** 在临时目录内写一个文件（测试用，生产代码不允许直接用 fs） */
    writeFile(relativePath, content = 'binary-content') {
      const target = path.join(scene.directory, relativePath)
      fs.mkdirSync(path.dirname(target), { recursive: true })
      fs.writeFileSync(target, content)
      return target
    },
    /** 临时目录内的绝对路径 */
    filePath(relativePath) {
      return path.join(scene.directory, relativePath)
    },
    /** 关闭本场景自己的连接（单进程模式下避免影响其他测试文件的活动实例） */
    async close() {
      if (typeof db.isOpen === 'function' && db.isOpen()) {
        await db.close()
      }
      clearActiveDatabase(db)
    }
  }
}

/**
 * 造一场赛事。
 * @param {object} repos Repository 集合
 * @param {object} [overrides] 覆盖字段
 * @returns {Promise<object>} 赛事
 */
export function seedEvent(repos, overrides = {}) {
  return repos.events.createEvent({
    name: '2026 北京马拉松',
    province: '北京',
    city: '北京',
    start_date: '2026-10-18',
    event_status: 'upcoming',
    verification_status: 'official_confirmed',
    source: 'manual',
    is_custom: 1,
    ...overrides
  })
}

/**
 * 造一个比赛项目。
 * @param {object} repos Repository 集合
 * @param {string} eventId 赛事 ID
 * @param {object} [overrides] 覆盖字段
 * @returns {Promise<object>} 项目
 */
export function seedCategory(repos, eventId, overrides = {}) {
  return repos.raceCategories.createCategory({
    event_id: eventId,
    name: '马拉松',
    distance_km: 42.195,
    registration_fee: 200,
    participant_limit: 30000,
    registration_status: 'open',
    ...overrides
  })
}

/**
 * 造一条完赛记录。
 * @param {object} repos Repository 集合
 * @param {object} [overrides] 覆盖字段
 * @returns {Promise<object>} 成绩
 */
export function seedRecord(repos, overrides = {}) {
  return repos.raceRecords.createRecord({
    event_name: '2026 北京马拉松',
    province: '北京',
    city: '北京',
    race_date: '2026-10-18',
    project_name: '马拉松',
    distance_km: 42.195,
    finish_time_seconds: 13200,
    net_time_seconds: 13100,
    gun_time_seconds: 13200,
    source_type: 'manual',
    ...overrides
  })
}
