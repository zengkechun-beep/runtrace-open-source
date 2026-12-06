/**
 * 第七阶段（业务页面）测试场景。
 *
 * 与 Repository 测试不同，这里创建的数据库实例会从全局活动实例中注销，
 * 避免同一进程内其他测试文件的 closeDatabase() 把它关掉；关闭也走实例本身。
 */

import { clearActiveDatabase } from '../../db/connection-registry.js'
import { createRepositoryScene } from './repository-fixture.js'

/**
 * 创建一套与全局单例隔离的 Repository 场景。
 * @param {object} [options]
 * @param {string} [options.prefix] 临时目录前缀
 * @returns {Promise<object>} 场景对象
 */
export async function createRunningScene({ prefix = 'runtrace-running-' } = {}) {
  const scene = await createRepositoryScene({ prefix })
  clearActiveDatabase(scene.db)

  return {
    ...scene,
    /** 只关闭本场景自己的连接（不触碰全局活动实例） */
    async close() {
      await scene.db.close()
    }
  }
}
