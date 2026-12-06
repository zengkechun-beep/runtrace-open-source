/**
 * Database：驱动之上的统一数据库门面。
 *
 * 职责：
 * 1. 串行化所有数据库操作（Promise 队列），避免同一连接上的并发语句互相干扰。
 * 2. 提供事务封装 transaction(fn)，事务内的所有操作自动加入同一个事务，
 *    不会因为队列重入而死锁。
 * 3. 统一 user_version 读写、外键状态查询、完整性检查等基础能力。
 *
 * 注意：本文件不包含任何业务 SQL，业务 SQL 属于 Repository 层（第五阶段）。
 */

import { DB_CONFIG } from './config.js'
import { DatabaseTransactionError, DatabaseValidationError, ERROR_CODES } from './utils/errors.js'
import { assertDriverInterface } from './driver/driver-contract.js'
import { nowIso } from './utils/time.js'

/**
 * 数据库门面。
 */
export class Database {
  /**
   * @param {object} options
   * @param {object} options.driver 已实现驱动接口的驱动实例
   * @param {object} [options.config] 数据库配置，默认 DB_CONFIG
   * @param {Function|null} [options.driverFactory] 创建同类型驱动的工厂（备份校验 / 恢复时使用）
   * @param {object} [options.logger] 日志对象（需提供 warn / error），默认 console
   */
  constructor({ driver, config = DB_CONFIG, driverFactory = null, logger = console } = {}) {
    assertDriverInterface(driver, 'Database.driver')

    this.driver = driver
    this.config = config
    this.driverFactory = driverFactory
    this.logger = logger || console

    this._queue = Promise.resolve()
    this._inTransaction = false
    this._openedAt = null
  }

  /** 数据库别名 */
  get name() {
    return this.config.name
  }

  /** 数据库文件路径 */
  get path() {
    return this.config.path
  }

  /** 是否处于事务中 */
  get inTransaction() {
    return this._inTransaction
  }

  /**
   * 打开数据库（驱动内部会开启并校验外键约束）。
   * @returns {Promise<Database>} this
   */
  async open() {
    await this._enqueue(() => this.driver.open())
    this._openedAt = nowIso()
    return this
  }

  /**
   * 关闭数据库（驱动内部会先回滚未结束的事务）。
   * @returns {Promise<void>}
   */
  async close() {
    await this._enqueue(() => this.driver.close())
    this._inTransaction = false
  }

  /**
   * 是否已打开。
   * @returns {Promise<boolean>}
   */
  async isOpen() {
    return this.driver.isOpen()
  }

  /**
   * 执行单条写语句。
   * @param {string} sql SQL（使用 ? 占位符）
   * @param {Array} [params] 参数
   * @returns {Promise<{ changes: number }>} 受影响行数
   */
  async run(sql, params = []) {
    if (this._inTransaction) {
      return this.driver.execute(sql, params)
    }
    return this._enqueue(() => this.driver.execute(sql, params))
  }

  /**
   * 查询单行。
   * @param {string} sql SQL
   * @param {Array} [params] 参数
   * @returns {Promise<object|null>} 首行，无结果返回 null
   */
  async get(sql, params = []) {
    const rows = await this.all(sql, params)
    return rows.length > 0 ? rows[0] : null
  }

  /**
   * 查询多行。
   * @param {string} sql SQL
   * @param {Array} [params] 参数
   * @returns {Promise<Array<object>>} 结果行
   */
  async all(sql, params = []) {
    if (this._inTransaction) {
      return this.driver.select(sql, params)
    }
    return this._enqueue(() => this.driver.select(sql, params))
  }

  /**
   * 按顺序逐条执行多条 SQL（禁止用分号拼接）。
   * @param {Array<string|{sql: string, params?: Array}>} statements 语句列表
   * @returns {Promise<void>}
   */
  async runMany(statements) {
    if (this._inTransaction) {
      return this.driver.executeMany(statements)
    }
    return this._enqueue(() => this.driver.executeMany(statements))
  }

  /**
   * 在事务中执行一段逻辑。
   *
   * - 事务内的 run / get / all 直接走驱动，不再排队，避免自我死锁。
   * - fn 抛错时回滚并原样抛出该错误（保留 cause）。
   * - 已在事务中时直接加入外层事务（不支持真正的嵌套事务）。
   *
   * @template T
   * @param {(db: Database) => Promise<T>} fn 事务体
   * @returns {Promise<T>} fn 的返回值
   */
  async transaction(fn) {
    if (typeof fn !== 'function') {
      throw new DatabaseValidationError('transaction(fn) 需要一个函数', { field: 'fn' })
    }

    // 已在事务中：直接执行，由外层事务统一提交或回滚
    if (this._inTransaction) {
      return fn(this)
    }

    return this._enqueue(async () => {
      await this.driver.beginTransaction()
      this._inTransaction = true

      try {
        const result = await fn(this)
        await this.driver.commit()
        return result
      } catch (error) {
        try {
          await this.driver.rollback()
        } catch (rollbackError) {
          this.logger.error(
            `[RunTrace] 事务回滚失败（原始错误将优先抛出）：${rollbackError && rollbackError.message}`
          )
        }
        throw error
      } finally {
        this._inTransaction = false
      }
    })
  }

  /**
   * 读取 PRAGMA user_version。
   * @returns {Promise<number>} 版本号
   */
  async getUserVersion() {
    const row = await this.get('PRAGMA user_version')
    if (!row) {
      throw new DatabaseTransactionError('读取 PRAGMA user_version 失败：没有返回结果', {
        code: ERROR_CODES.EXECUTE_FAILED
      })
    }
    const value = row.user_version
    if (typeof value !== 'number' || !Number.isInteger(value) || value < 0) {
      throw new DatabaseTransactionError(`PRAGMA user_version 返回值不合法：${String(value)}`, {
        code: ERROR_CODES.EXECUTE_FAILED
      })
    }
    return value
  }

  /**
   * 写入 PRAGMA user_version。
   * @param {number} version 目标版本（非负整数）
   * @returns {Promise<void>}
   */
  async setUserVersion(version) {
    if (typeof version !== 'number' || !Number.isInteger(version) || version < 0) {
      throw new DatabaseValidationError('数据库版本必须是非负整数', { field: 'version' })
    }
    await this.run(`PRAGMA user_version = ${version}`)
  }

  /**
   * 读取 PRAGMA foreign_keys 的当前值。
   * @returns {Promise<number>} 1 表示开启，0 表示关闭
   */
  async foreignKeysEnabled() {
    const row = await this.get('PRAGMA foreign_keys')
    return row ? Number(row.foreign_keys) : 0
  }

  /**
   * 执行 PRAGMA foreign_key_check。
   * @returns {Promise<Array<object>>} 违规记录（正常应为空数组）
   */
  async foreignKeyCheck() {
    return this.all('PRAGMA foreign_key_check')
  }

  /**
   * 执行 PRAGMA quick_check，用于确认数据库文件没有结构性损坏。
   * @returns {Promise<string>} 'ok' 或 SQLite 返回的问题描述
   */
  async quickCheck() {
    const rows = await this.all('PRAGMA quick_check')
    if (rows.length === 0) {
      return 'no-result'
    }
    const first = rows[0]
    const value = first ? Object.values(first)[0] : null
    return typeof value === 'string' ? value : String(value)
  }

  /**
   * 创建一个指向另一个数据库文件的同类型 Database（用于备份文件校验）。
   *
   * @param {object} options
   * @param {object} options.driver 已创建、尚未打开的驱动实例
   * @param {object} [options.config] 该文件的配置（path 指向备份文件）
   * @returns {Database} 新的 Database 实例
   */
  createSibling({ driver, config }) {
    return new Database({
      driver,
      config: config || { ...this.config, path: driver.path },
      driverFactory: this.driverFactory,
      logger: this.logger
    })
  }

  /**
   * 串行执行一个任务。
   * 无论上一个任务成功还是失败，后续任务都会继续执行。
   *
   * @template T
   * @param {() => Promise<T>} task 任务
   * @returns {Promise<T>} 任务结果
   */
  _enqueue(task) {
    const result = this._queue.then(() => task())
    this._queue = result.then(
      () => undefined,
      () => undefined
    )
    return result
  }
}

export default Database
