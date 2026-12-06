/**
 * 应用数据库启动入口。
 *
 * 职责边界：
 * - 只负责「让应用按正确顺序拿到可用的数据库」，不重复实现数据库初始化逻辑；
 *   真正的建库 / 版本检查 / 迁移 / 备份 / 结构校验仍然由第四阶段的 initDatabase() 完成。
 * - 不新建第二套连接管理：数据库实例来自 initDatabase()（内部登记到 ConnectionRegistry），
 *   Repository 复用同一个实例，页面永远不直接创建连接、也不直接操作 SQL 驱动。
 *
 * 启动状态机：
 *
 *     idle ──start()──▶ initializing ──成功──▶ ready
 *                            │
 *                            └──失败──▶ failed ──retry()──▶ initializing ──▶ ready
 *
 * 并发安全：多个页面 / 多个启动流程同时调用 start() 时复用同一个 Promise，
 * 不会打开第二个数据库连接；失败后 _pending 被清空，retry() 才会重新尝试。
 *
 * 环境说明：plus.sqlite 只在 uni-app App 端（Android / iOS）可用。
 * App 端由 App.vue 传入 waitForPlusRuntime 作为 runtimeReady，确保 plus 就绪后再初始化；
 * 其它环境（H5 / 小程序）不会等待，而是由 initDatabase() 抛出明确的「不支持」错误，
 * 状态进入 failed，绝不会被当成初始化成功。
 */

import { DB_CONFIG } from './config.js'
import { initDatabase } from './init.js'
import { PlusSqliteDriver } from './driver/plus-sqlite-driver.js'
import { clearActiveDatabase, getActiveDatabase } from './connection-registry.js'
import { createRepositories } from './repository/index.js'
import { FileManager } from './services/file-manager.js'
import { recoverInterruptedRestore } from '../services/backup/restore-service.js'
import { DatabaseError, ERROR_CODES, describeError } from './utils/errors.js'

/** 数据库启动状态 */
export const BOOTSTRAP_STATUS = Object.freeze({
  /** 尚未开始初始化 */
  IDLE: 'idle',
  /** 正在初始化（页面应展示加载态，不允许访问数据库） */
  INITIALIZING: 'initializing',
  /** 初始化成功，可以正常使用数据库 */
  READY: 'ready',
  /** 初始化失败（页面必须展示错误与重试，不允许静默进入正常状态） */
  FAILED: 'failed'
})

/** 启动流程专用错误码 */
export const BOOTSTRAP_CODES = Object.freeze({
  /** 数据库启动失败（原始错误挂在 cause 上） */
  BOOTSTRAP_FAILED: 'DB_BOOTSTRAP_FAILED',
  /** 数据库尚未就绪就尝试访问 */
  NOT_READY: 'DB_NOT_READY'
})

/**
 * 数据库启动错误。
 *
 * 在保留原始错误（cause）的同时，提供一个应用层可以识别的错误类型与文案，
 * 页面只需要展示 message，排查问题时可以继续读取 cause 与 details.originalCode。
 */
export class AppBootstrapError extends DatabaseError {
  /**
   * @param {string} message 面向用户的错误说明
   * @param {object} [options]
   * @param {string} [options.code] 错误码，默认 DB_BOOTSTRAP_FAILED
   * @param {Error|null} [options.cause] 原始错误
   * @param {object|null} [options.details] 附加信息
   * @param {string} [options.stage] 失败阶段：runtime / init / verify / access
   */
  constructor(message, { code = BOOTSTRAP_CODES.BOOTSTRAP_FAILED, cause = null, details = null, stage = 'init' } = {}) {
    super(message, { code, cause, details: { ...(details || {}), stage } })
    this.name = 'AppBootstrapError'
    this.stage = stage
  }
}

/**
 * 把任意底层错误转换成应用可识别的启动错误（保留原始错误信息）。
 * @param {*} error 原始错误
 * @param {string} [stage] 失败阶段
 * @returns {AppBootstrapError} 启动错误
 */
function toBootstrapError(error, stage = 'init') {
  if (error instanceof AppBootstrapError) {
    return error
  }
  const originalCode = error && typeof error.code === 'string' ? error.code : null
  const reason = describeError(error)
  return new AppBootstrapError(`本地数据库启动失败：${reason}`, {
    cause: error instanceof Error ? error : null,
    code: BOOTSTRAP_CODES.BOOTSTRAP_FAILED,
    details: { originalCode },
    stage
  })
}

/**
 * 判断 plus.sqlite 是否已经可用。
 * @returns {boolean} 是否可用
 */
function isPlusSqliteAvailable() {
  try {
    return typeof plus !== 'undefined' && !!plus && !!plus.sqlite
  } catch (error) {
    return false
  }
}

/**
 * 等待 App 端 plus 运行时就绪（仅 App-Plus 环境调用）。
 *
 * 说明：App.vue 的 onLaunch 触发时 plus 可能尚未注入，
 * 这里同时监听 plusready 事件并轮询，确保后续 PlusSqliteDriver 能拿到 plus.sqlite。
 *
 * @param {object} [options]
 * @param {number} [options.timeoutMs] 超时时间（毫秒），默认 10000
 * @param {number} [options.pollIntervalMs] 轮询间隔（毫秒），默认 50
 * @returns {Promise<string>} 就绪后返回 'plus'
 * @throws {AppBootstrapError} 超时仍不可用（code 为 DB_UNSUPPORTED_ENV）
 */
export function waitForPlusRuntime({ timeoutMs = 10000, pollIntervalMs = 50 } = {}) {
  if (isPlusSqliteAvailable()) {
    return Promise.resolve('plus')
  }

  return new Promise((resolve, reject) => {
    const hasDocument = typeof document !== 'undefined' && document && typeof document.addEventListener === 'function'
    let settled = false
    let pollTimer = null
    let timeoutTimer = null

    const cleanup = () => {
      if (pollTimer !== null) {
        clearInterval(pollTimer)
        pollTimer = null
      }
      if (timeoutTimer !== null) {
        clearTimeout(timeoutTimer)
        timeoutTimer = null
      }
      if (hasDocument) {
        document.removeEventListener('plusready', onPlusReady)
      }
    }

    const settle = () => {
      if (settled) {
        return
      }
      settled = true
      cleanup()
      resolve('plus')
    }

    function onPlusReady() {
      if (isPlusSqliteAvailable()) {
        settle()
      }
    }

    if (hasDocument) {
      document.addEventListener('plusready', onPlusReady)
    }

    pollTimer = setInterval(() => {
      if (isPlusSqliteAvailable()) {
        settle()
      }
    }, pollIntervalMs)

    timeoutTimer = setTimeout(() => {
      if (settled) {
        return
      }
      settled = true
      cleanup()
      reject(
        new AppBootstrapError(
          `等待 App 运行时超时（${timeoutMs}ms）：plus.sqlite 不可用，请确认应用运行在 Android / iOS App 端`,
          { code: ERROR_CODES.UNSUPPORTED_ENV, details: { timeoutMs }, stage: 'runtime' }
        )
      )
    }, timeoutMs)
  })
}

/**
 * 应用数据库启动器。
 *
 * 每次 App 启动只应有一个实例（见 getAppBootstrap）；测试可以自行 new 独立实例。
 */
export class AppBootstrap {
  /**
   * @param {object} [options]
   * @param {Function|null} [options.driverFactory] 驱动工厂（测试注入 NodeSqliteDriver；生产不传则走 plus.sqlite）
   * @param {object} [options.config] 数据库配置，默认 DB_CONFIG
   * @param {object} [options.logger] 日志对象，默认 console
   * @param {Function|null} [options.initImpl] 初始化实现，默认 initDatabase（测试可注入可控实现）
   * @param {Function|null} [options.runtimeReady] 运行时就绪等待函数（App 端传 waitForPlusRuntime）
   * @param {Function|null} [options.repositoryFactory] Repository 工厂，默认 createRepositories
   */
  constructor({
    driverFactory = null,
    config = DB_CONFIG,
    logger = console,
    initImpl = null,
    runtimeReady = null,
    repositoryFactory = null
  } = {}) {
    this.config = config
    this.driverFactory = typeof driverFactory === 'function' ? driverFactory : null
    this.logger = logger || {}
    this._init = typeof initImpl === 'function' ? initImpl : initDatabase
    this._runtimeReady = typeof runtimeReady === 'function' ? runtimeReady : null
    this._createRepositories = typeof repositoryFactory === 'function' ? repositoryFactory : createRepositories

    /** @type {string} 当前状态（idle / initializing / ready / failed） */
    this.status = BOOTSTRAP_STATUS.IDLE
    /** @type {AppBootstrapError|null} 最近一次失败原因 */
    this.error = null
    /** @type {object|null} 可用的数据库实例 */
    this.database = null
    /** @type {object|null} Repository 集合（首次访问时创建） */
    this.repositories = null
    /** @type {object|null} 文件管理器 */
    this.fileManager = null

    this._pending = null
    this._listeners = new Set()
  }

  /** 数据库是否已经可用 */
  get isReady() {
    return this.status === BOOTSTRAP_STATUS.READY && !!this.database
  }

  /**
   * 取当前启动状态快照（供页面渲染，不要直接修改）。
   * @returns {Readonly<object>} 状态快照
   */
  getState() {
    return Object.freeze({
      status: this.status,
      error: this.error,
      database: this.database,
      repositories: this.repositories,
      isReady: this.isReady
    })
  }

  /**
   * 订阅启动状态变化。
   * @param {Function} listener 回调，参数为状态快照
   * @returns {Function} 取消订阅函数
   */
  subscribe(listener) {
    if (typeof listener !== 'function') {
      throw new AppBootstrapError('订阅启动状态的 listener 必须是函数', {
        code: ERROR_CODES.INVALID_ARGUMENT,
        stage: 'access'
      })
    }
    this._listeners.add(listener)
    return () => {
      this._listeners.delete(listener)
    }
  }

  /**
   * 启动数据库（幂等）。
   *
   * - 已就绪：直接返回同一个数据库实例，不重复初始化；
   * - 初始化中：返回正在进行的那一个 Promise（不会打开第二个连接）；
   * - 失败后：再次调用会重新尝试（与 retry() 等价）。
   *
   * @returns {Promise<object>} 初始化完成的数据库实例
   */
  start() {
    if (this.isReady) {
      return Promise.resolve(this.database)
    }
    if (this._pending) {
      return this._pending
    }
    const task = this._run()
    this._pending = task
    // 任务结束后（无论成功还是失败）释放占位，保证失败后 retry() 能真正重新执行。
    // 注意：_run() 里同步失败时 Promise 已经 reject，占位必须在这里、拿到 Promise 之后再清，
    // 不能依赖 _run() 的 finally（那时 Promise 还没赋给 _pending）。
    const clearPending = () => {
      if (this._pending === task) {
        this._pending = null
      }
    }
    task.then(clearPending, clearPending)
    return task
  }

  /**
   * 初始化失败后的重试入口（成功后再次调用不会重复初始化）。
   * @returns {Promise<object>} 初始化完成的数据库实例
   */
  retry() {
    if (this._pending) {
      return this._pending
    }
    this.error = null
    return this.start()
  }

  /**
   * 取已就绪的数据库实例；未就绪时抛出可识别的错误（页面不应在初始化完成前查询数据库）。
   * @returns {Promise<object>} 数据库实例
   * @throws {AppBootstrapError} 尚未就绪
   */
  async requireDatabase() {
    if (this.status === BOOTSTRAP_STATUS.INITIALIZING) {
      throw new AppBootstrapError('本地数据库正在初始化，暂时不能访问，请稍后重试', {
        code: BOOTSTRAP_CODES.NOT_READY,
        stage: 'access'
      })
    }
    if (this.status !== BOOTSTRAP_STATUS.READY || !this.database) {
      throw new AppBootstrapError(`本地数据库尚未就绪（当前状态：${this.status}），请先完成初始化`, {
        code: BOOTSTRAP_CODES.NOT_READY,
        stage: 'access'
      })
    }
    const open = await this.database.isOpen()
    if (!open) {
      throw new AppBootstrapError('本地数据库连接已关闭，请重新启动应用或重试初始化', {
        code: BOOTSTRAP_CODES.NOT_READY,
        stage: 'access'
      })
    }
    return this.database
  }

  /**
   * 取 Repository 集合（统一数据访问入口）。
   *
   * Repository 复用启动阶段初始化的数据库实例，不会新建连接。
   * @returns {Promise<object>} 12 个 Repository
   * @throws {AppBootstrapError} 尚未就绪
   */
  async getRepositories() {
    const db = await this.requireDatabase()
    if (!this.repositories) {
      const fileManager = this.fileManager || new FileManager({ driver: db.driver, logger: this.logger })
      this.fileManager = fileManager
      this.repositories = this._createRepositories({ db, fileManager })
    }
    return this.repositories
  }

  /**
   * 关闭数据库并把状态复位为 idle（应用退出或测试清理时使用）。
   * @returns {Promise<void>}
   */
  async close() {
    if (this._pending) {
      try {
        await this._pending
      } catch (error) {
        // 初始化本身就失败了，这里只需要继续清理
      }
    }
    const db = this.database
    this.database = null
    this.repositories = null
    this.fileManager = null
    this.error = null

    if (db) {
      try {
        await db.close()
      } catch (error) {
        this.logger.warn?.(`[RunTrace] 关闭数据库失败：${describeError(error)}`)
      }
      if (getActiveDatabase() === db) {
        clearActiveDatabase(db)
      }
    }
    this._setStatus(BOOTSTRAP_STATUS.IDLE)
  }

  /** 实际执行初始化的内部流程 */
  async _run() {
    this.error = null
    this._setStatus(BOOTSTRAP_STATUS.INITIALIZING)

    try {
      if (this._runtimeReady) {
        await this._runtimeReady()
      }

      const driver = this.driverFactory
        ? this.driverFactory({ name: this.config.name, path: this.config.path })
        : null

      // 恢复中断检查必须发生在打开数据库之前：上次恢复可能把数据库换成了新库、
      // 而媒体文件没写全，直接使用会读到一个「看起来正常但内容不一致」的库。
      // 这里用同一套驱动做文件层面的回滚，回滚完成后再走正常初始化。
      // App 端不传 driverFactory 时，需要临时构造一个未打开的 plus 驱动，
      // 因为下面的检查只做文件读写，不需要连上数据库。
      const recoveryDriver =
        driver ||
        (PlusSqliteDriver.isEnvironmentSupported()
          ? new PlusSqliteDriver({ name: this.config.name, path: this.config.path })
          : null)

      if (recoveryDriver) {
        const recoveryFileManager = new FileManager({ driver: recoveryDriver, logger: this.logger })
        await recoverInterruptedRestore({
          fileManager: recoveryFileManager,
          config: this.config,
          driverFactory: this.driverFactory,
          logger: this.logger
        })
      }

      const db = await this._init({
        driver,
        driverFactory: this.driverFactory,
        config: this.config,
        logger: this.logger
      })

      await this._assertUsable(db)

      this.database = db
      this.repositories = null
      this.fileManager = null
      this._setStatus(BOOTSTRAP_STATUS.READY)
      return db
    } catch (error) {
      this.database = null
      this.repositories = null
      this.fileManager = null
      this.error = toBootstrapError(error)
      this._setStatus(BOOTSTRAP_STATUS.FAILED)
      throw this.error
    }
  }

  /**
   * 确认初始化返回的是真正可用的连接，避免「假成功」。
   * @param {object|null} db 初始化返回值
   * @returns {Promise<void>}
   */
  async _assertUsable(db) {
    if (!db || typeof db.isOpen !== 'function') {
      throw new AppBootstrapError('数据库初始化未返回可用的连接实例', { stage: 'verify' })
    }
    const open = await db.isOpen()
    if (!open) {
      throw new AppBootstrapError('数据库初始化返回的连接不可用（未打开）', { stage: 'verify' })
    }
  }

  /**
   * 更新状态并通知订阅者。
   * @param {string} status 新状态
   */
  _setStatus(status) {
    this.status = status
    if (this._listeners.size === 0) {
      return
    }
    const snapshot = this.getState()
    for (const listener of Array.from(this._listeners)) {
      try {
        listener(snapshot)
      } catch (error) {
        this.logger.warn?.(`[RunTrace] 启动状态监听回调异常：${describeError(error)}`)
      }
    }
  }
}

/** 应用级单例 */
let defaultBootstrap = null

/**
 * 取应用级启动器（单例）。第一次调用时创建，后续参数被忽略。
 * @param {object} [options] 创建参数（同 AppBootstrap）
 * @returns {AppBootstrap} 启动器
 */
export function getAppBootstrap(options = {}) {
  if (!defaultBootstrap) {
    defaultBootstrap = new AppBootstrap(options)
  }
  return defaultBootstrap
}

/**
 * 启动应用数据库（页面与 App.vue 使用的统一入口）。
 * @param {object} [options] 创建参数（仅首次生效）
 * @returns {Promise<object>} 数据库实例
 */
export function startDatabase(options = {}) {
  return getAppBootstrap(options).start()
}

/**
 * 初始化失败后的重试。
 * @param {object} [options] 创建参数（仅首次生效）
 * @returns {Promise<object>} 数据库实例
 */
export function retryDatabase(options = {}) {
  return getAppBootstrap(options).retry()
}

/**
 * 取启动状态快照。
 * @returns {Readonly<object>} 状态快照
 */
export function getBootstrapState() {
  return getAppBootstrap().getState()
}

/**
 * 订阅启动状态变化。
 * @param {Function} listener 回调
 * @returns {Function} 取消订阅函数
 */
export function subscribeBootstrapState(listener) {
  return getAppBootstrap().subscribe(listener)
}

/**
 * 取已就绪的数据库实例（未就绪时抛 DB_NOT_READY）。
 * @returns {Promise<object>} 数据库实例
 */
export function requireDatabase() {
  return getAppBootstrap().requireDatabase()
}

/**
 * 取 Repository 集合（统一数据访问入口）。
 * @returns {Promise<object>} 12 个 Repository
 */
export function getRepositories() {
  return getAppBootstrap().getRepositories()
}

/**
 * 数据库是否已就绪（同步判断，用于界面上一帧渲染）。
 * @returns {boolean} 是否就绪
 */
export function isAppDatabaseReady() {
  return getAppBootstrap().isReady
}

/** 关闭应用数据库并把启动状态复位（通常只在应用退出或调试时使用） */
export async function closeAppDatabase() {
  await getAppBootstrap().close()
}
