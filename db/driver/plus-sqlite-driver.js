/**
 * 生产驱动：uni-app App 端 `plus.sqlite`（HTML5+ SQLite 模块）。
 *
 * 适用范围：Android / iOS App 端。H5、小程序不支持该模块，
 * 构造时会给出明确的 DatabaseOpenError 而不是静默失败。
 *
 * 关键限制与对策：
 * 1. plus.sqlite 不支持参数绑定 → 统一用 bindSql 把参数转义成 SQL 字面量。
 * 2. plus.sqlite 全部为回调 API → 统一封装为 Promise。
 * 3. plus.sqlite 不返回受影响行数 → 通过 `SELECT changes()` 读取。
 * 4. Android 不支持一次传入用分号拼接的多条 SQL → executeMany 逐条执行。
 * 5. 不使用 last_insert_rowid()，项目统一使用 UUID 主键。
 */

import { DB_CONFIG, DB_BUSY_TIMEOUT_MS } from '../config.js'
import { bindSql } from '../utils/sql-literal.js'
import {
  DatabaseError,
  DatabaseExecuteError,
  DatabaseOpenError,
  DatabaseTransactionError,
  ERROR_CODES,
  describeError,
  toDatabaseError
} from '../utils/errors.js'
import { assertDriverInterface } from './driver-contract.js'
import { baseName, joinPath, normalizePath, parentDirectory } from '../utils/paths.js'
import { base64ToBytes, bytesToBase64 } from '../utils/binary.js'
import { debugLog } from '../../services/app/log.js'

/**
 * 获取 plus 运行时。
 * @param {object|null} injected 测试或特殊环境注入的 plus 对象
 * @returns {object} plus 运行时
 * @throws {DatabaseOpenError} 当前环境不支持 plus.sqlite
 */
function resolvePlusRuntime(injected) {
  if (injected) return injected

  if (typeof plus === 'undefined' || !plus || !plus.sqlite) {
    throw new DatabaseOpenError(
      '当前运行环境不支持 plus.sqlite：该模块仅在 uni-app App 端（Android / iOS）可用，H5 与小程序不支持本模块',
      { code: ERROR_CODES.UNSUPPORTED_ENV }
    )
  }
  return plus
}

export class PlusSqliteDriver {
  /**
   * @param {object} [options]
   * @param {string} [options.name] 数据库别名，默认取 DB_CONFIG.name
   * @param {string} [options.path] 数据库文件路径，默认取 DB_CONFIG.path（_doc/runtrace.db）
   * @param {object|null} [options.plusRuntime] 注入的 plus 运行时（仅测试用）
   */
  constructor({ name = DB_CONFIG.name, path = DB_CONFIG.path, plusRuntime = null } = {}) {
    this.name = name
    this.path = path
    this._plusRuntime = plusRuntime
    this._opened = false
    this._transactionActive = false
    this._busyTimeoutMs = null

    assertDriverInterface(this, 'PlusSqliteDriver')
  }

  /**
   * 判断当前环境是否支持 plus.sqlite。
   * @returns {boolean}
   */
  static isEnvironmentSupported() {
    return typeof plus !== 'undefined' && !!plus && !!plus.sqlite
  }

  /** 获取 plus 运行时（延迟解析，便于在非 App 环境给出明确错误） */
  _runtime() {
    return resolvePlusRuntime(this._plusRuntime)
  }

  /** 获取 plus.sqlite */
  _sqlite() {
    const runtime = this._runtime()
    if (!runtime.sqlite) {
      throw new DatabaseOpenError('plus.sqlite 不可用：当前运行环境未提供 SQLite 模块', {
        code: ERROR_CODES.UNSUPPORTED_ENV
      })
    }
    return runtime.sqlite
  }

  /**
   * 调用 plus.sqlite 的回调 API 并转换为 Promise。
   * @param {string} method plus.sqlite 方法名
   * @param {object} [options] 除 name/success/fail 外的参数
   * @returns {Promise<*>}
   */
  _call(method, options = {}) {
    return new Promise((resolve, reject) => {
      const sqlite = this._sqlite()
      if (typeof sqlite[method] !== 'function') {
        reject(
          new DatabaseError(`plus.sqlite.${method} 不可用（当前运行环境版本过低）`, {
            code: ERROR_CODES.UNSUPPORTED_ENV
          })
        )
        return
      }

      let settled = false
      const succeed = (result) => {
        if (settled) return
        settled = true
        resolve(result)
      }
      const failWith = (error) => {
        if (settled) return
        settled = true
        reject(error)
      }

      try {
        sqlite[method]({
          name: this.name,
          ...options,
          success: succeed,
          fail: failWith
        })
      } catch (error) {
        failWith(error)
      }
    })
  }

  /**
   * 打开数据库并完成连接级初始化（开启外键约束）。
   * @returns {Promise<void>}
   */
  async open() {
    const sqlite = this._sqlite()

    if (await this.isOpen()) {
      this._opened = true
      await this._prepareConnection()
      return
    }

    await new Promise((resolve, reject) => {
      let settled = false
      try {
        sqlite.openDatabase({
          name: this.name,
          path: this.path,
          success: (result) => {
            if (settled) return
            settled = true
            resolve(result)
          },
          fail: (error) => {
            if (settled) return
            settled = true
            reject(error)
          }
        })
      } catch (error) {
        if (settled) return
        settled = true
        reject(error)
      }
    }).catch((error) => {
      throw new DatabaseOpenError(
        `打开数据库失败（${this.path}）：${describeError(error)}`,
        { code: ERROR_CODES.OPEN_FAILED, cause: error, details: { path: this.path } }
      )
    })

    this._opened = true

    try {
      await this._prepareConnection()
    } catch (error) {
      // 外键约束无法确认时必须断开连接，避免在无外键保护下继续写入
      this._opened = false
      try {
        await this._call('closeDatabase', {})
      } catch (closeError) {
        console.error(`[RunTrace] 初始化失败后关闭数据库也失败：${describeError(closeError)}`)
      }
      throw error
    }
  }

  /**
   * 连接级初始化：开启外键约束并校验、设置 busy_timeout。
   * 外键约束未生效时直接失败，避免在无外键保护的情况下写入脏数据。
   * @returns {Promise<void>}
   */
  async _prepareConnection() {
    await this.execute('PRAGMA foreign_keys = ON')
    await this._verifyForeignKeysEnabled()

    this._busyTimeoutMs = await this._configureBusyTimeout(Number(DB_BUSY_TIMEOUT_MS))
  }

  /**
   * 设置并读回校验 busy_timeout。
   *
   * Android 的 execSQL 会拒绝「会返回结果集」的 PRAGMA（Queries can be performed
   * using SQLiteDatabase query or rawQuery methods only），因此优先走查询接口；
   * 查询接口失败时必须记录原因再回退，不允许静默掩盖。
   * 设置完成后重新读取 PRAGMA busy_timeout，确认设备上真正生效的值。
   *
   * @param {number} expectedMs 期望的等待毫秒数
   * @returns {Promise<number|null>} 读回的实际值，无法读取时为 null
   */
  async _configureBusyTimeout(expectedMs) {
    const assignment = `PRAGMA busy_timeout = ${expectedMs}`
    let setter = null

    try {
      await this.select(assignment)
      setter = 'select'
    } catch (selectError) {
      console.warn(
        `[RunTrace] 通过查询接口设置 busy_timeout 失败：${describeError(selectError)}；回退到执行接口`
      )

      try {
        await this.execute(assignment)
        setter = 'execute'
      } catch (executeError) {
        // busy_timeout 只影响并发忙等策略，设置失败不影响数据正确性
        console.warn(
          `[RunTrace] 设置 busy_timeout 失败（可忽略）：查询接口 ${describeError(selectError)}；执行接口 ${describeError(executeError)}`
        )
        return null
      }
    }

    let actual = null

    try {
      const rows = await this.select('PRAGMA busy_timeout')
      actual = this._readPragmaValue(rows)
    } catch (readError) {
      console.warn(`[RunTrace] 读取 busy_timeout 失败（可忽略）：${describeError(readError)}`)
      return null
    }

    if (actual === null) {
      console.warn('[RunTrace] 读取 busy_timeout 失败（可忽略）：PRAGMA busy_timeout 无返回')
      return null
    }

    if (actual !== expectedMs) {
      console.warn(
        `[RunTrace] busy_timeout 未按预期生效：期望 ${expectedMs}ms，实际 ${actual}ms（通过 ${setter} 设置）`
      )
      return actual
    }

    // 成功路径属于过程日志，只在非生产构建输出
    debugLog(
      `[RunTrace] busy_timeout 已生效：期望 ${expectedMs}ms，读回 ${actual}ms（通过 ${setter} 设置）`
    )
    return actual
  }

  /**
   * 确认外键约束已开启。
   * @returns {Promise<void>}
   * @throws {DatabaseOpenError} 无法确认或确认未开启
   */
  async _verifyForeignKeysEnabled() {
    let enabled = null

    try {
      const rows = await this.select('PRAGMA foreign_keys')
      enabled = this._readPragmaValue(rows)
    } catch (error) {
      enabled = null
    }

    if (enabled === null) {
      try {
        const rows = await this.select('SELECT * FROM pragma_foreign_keys')
        enabled = this._readPragmaValue(rows)
      } catch (error) {
        enabled = null
      }
    }

    if (enabled === null) {
      throw new DatabaseOpenError(
        '无法确认 SQLite 外键约束是否开启（PRAGMA foreign_keys 无返回），为避免写入脏数据已停止初始化',
        { code: ERROR_CODES.FOREIGN_KEYS_UNVERIFIED }
      )
    }

    if (Number(enabled) !== 1) {
      throw new DatabaseOpenError(
        `SQLite 外键约束未生效（当前值：${String(enabled)}），为避免写入脏数据已停止初始化`,
        { code: ERROR_CODES.FOREIGN_KEYS_UNVERIFIED }
      )
    }
  }

  /** 从 PRAGMA 查询结果中读取第一个值 */
  _readPragmaValue(rows) {
    if (!Array.isArray(rows) || rows.length === 0) return null
    const row = rows[0]
    if (!row || typeof row !== 'object') return null
    const firstKey = Object.keys(row)[0]
    if (typeof firstKey === 'undefined') return null
    const value = row[firstKey]
    if (value === null || value === undefined) return null
    const numeric = Number(value)
    return Number.isFinite(numeric) ? numeric : null
  }

  /**
   * 关闭数据库。存在未结束事务时先回滚。
   * @returns {Promise<void>}
   */
  async close() {
    if (this._transactionActive) {
      try {
        await this.rollback()
      } catch (error) {
        console.warn(`[RunTrace] 关闭数据库前回滚事务失败：${describeError(error)}`)
      }
    }

    if (!(await this.isOpen())) {
      this._opened = false
      return
    }

    try {
      await this._call('closeDatabase', {})
    } catch (error) {
      throw new DatabaseError(`关闭数据库失败：${describeError(error)}`, {
        code: ERROR_CODES.CLOSE_FAILED,
        cause: error
      })
    } finally {
      this._opened = false
    }
  }

  /**
   * 连接上实际生效的 busy_timeout（毫秒），未设置或无法读取时为 null。
   * @returns {number|null}
   */
  get busyTimeoutMs() {
    return this._busyTimeoutMs
  }

  /**
   * 数据库是否已打开。
   * @returns {Promise<boolean>}
   */
  async isOpen() {
    try {
      const sqlite = this._sqlite()
      if (typeof sqlite.isOpenDatabase === 'function') {
        return Boolean(sqlite.isOpenDatabase({ name: this.name, path: this.path }))
      }
      return this._opened === true
    } catch (error) {
      return this._opened === true
    }
  }

  /**
   * 执行单条写语句。
   * @param {string} sql 含 ? 占位符的 SQL
   * @param {Array<*>} [params]
   * @returns {Promise<{changes: number}>}
   */
  async execute(sql, params = []) {
    const bound = bindSql(sql, params)

    try {
      await this._call('executeSql', { sql: bound })
    } catch (error) {
      throw toDatabaseError(error, {
        sql: bound,
        ErrorClass: DatabaseExecuteError,
        prefix: 'SQL 执行失败：'
      })
    }

    return { changes: await this._readChanges() }
  }

  /**
   * 按顺序逐条执行多条语句（不拼接分号，兼容 Android）。
   * @param {Array<string|{sql: string, params?: Array<*>}>} statements
   * @returns {Promise<void>}
   */
  async executeMany(statements) {
    if (!Array.isArray(statements)) {
      throw new DatabaseExecuteError('executeMany 需要语句数组', {
        code: ERROR_CODES.INVALID_ARGUMENT
      })
    }

    for (const statement of statements) {
      if (typeof statement === 'string') {
        await this.execute(statement)
        continue
      }
      if (statement && typeof statement === 'object' && typeof statement.sql === 'string') {
        await this.execute(statement.sql, statement.params || [])
        continue
      }
      throw new DatabaseExecuteError('executeMany 的语句必须是字符串或 { sql, params } 对象', {
        code: ERROR_CODES.INVALID_ARGUMENT
      })
    }
  }

  /**
   * 执行查询。
   * @param {string} sql 含 ? 占位符的 SQL
   * @param {Array<*>} [params]
   * @returns {Promise<Array<object>>}
   */
  async select(sql, params = []) {
    const bound = bindSql(sql, params)

    let data
    try {
      data = await this._call('selectSql', { sql: bound })
    } catch (error) {
      throw toDatabaseError(error, {
        sql: bound,
        code: ERROR_CODES.QUERY_FAILED,
        ErrorClass: DatabaseExecuteError,
        prefix: 'SQL 查询失败：'
      })
    }

    if (data === null || data === undefined) return []
    const rows = Array.isArray(data) ? data : [data]
    return rows.map((row) => (row && typeof row === 'object' ? { ...row } : { value: row }))
  }

  /** 读取上一条写语句的受影响行数 */
  async _readChanges() {
    try {
      const rows = await this.select('SELECT changes() AS changes')
      if (!Array.isArray(rows) || rows.length === 0) return 0
      const value = Number(rows[0].changes)
      return Number.isFinite(value) ? value : 0
    } catch (error) {
      return 0
    }
  }

  /**
   * 开启事务。
   * @returns {Promise<void>}
   */
  async beginTransaction() {
    if (this._transactionActive) {
      throw new DatabaseTransactionError(
        '事务已开启，plus.sqlite 不支持嵌套事务；请在上层使用 Database.transaction(fn) 组织事务',
        { code: ERROR_CODES.TRANSACTION_STATE }
      )
    }

    try {
      await this._call('transaction', { operation: 'begin' })
    } catch (error) {
      throw toDatabaseError(error, {
        code: ERROR_CODES.TRANSACTION_FAILED,
        ErrorClass: DatabaseTransactionError,
        prefix: '开启事务失败：'
      })
    }

    this._transactionActive = true
  }

  /**
   * 提交事务。提交失败时尝试回滚，绝不假装成功。
   * @returns {Promise<void>}
   */
  async commit() {
    if (!this._transactionActive) {
      throw new DatabaseTransactionError('没有进行中的事务，无法提交', {
        code: ERROR_CODES.TRANSACTION_STATE
      })
    }

    try {
      await this._call('transaction', { operation: 'commit' })
      this._transactionActive = false
    } catch (error) {
      this._transactionActive = false
      try {
        await this._call('transaction', { operation: 'rollback' })
      } catch (rollbackError) {
        console.error(`[RunTrace] 提交事务失败后回滚也失败：${describeError(rollbackError)}`)
      }
      throw toDatabaseError(error, {
        code: ERROR_CODES.TRANSACTION_FAILED,
        ErrorClass: DatabaseTransactionError,
        prefix: '提交事务失败（已尝试回滚）：'
      })
    }
  }

  /**
   * 回滚事务。
   * @returns {Promise<void>}
   */
  async rollback() {
    if (!this._transactionActive) {
      throw new DatabaseTransactionError('没有进行中的事务，无法回滚', {
        code: ERROR_CODES.TRANSACTION_STATE
      })
    }

    try {
      await this._call('transaction', { operation: 'rollback' })
    } catch (error) {
      throw toDatabaseError(error, {
        code: ERROR_CODES.TRANSACTION_FAILED,
        ErrorClass: DatabaseTransactionError,
        prefix: '回滚事务失败：'
      })
    } finally {
      this._transactionActive = false
    }
  }

  // ── 文件操作（备份与恢复使用） ──────────────────────────────────────────────
  //
  // 使用 plus.io 操作 App 私有目录。本项目只支持 `_doc/` 前缀的路径
  // （数据库文件 _doc/runtrace.db 与备份文件 _doc/backup/*.db 都在这里），
  // 其他路径直接报错，避免误操作 App 的其他目录。
  //
  // 说明：本段实现依据 plus.io 官方文档（resolveLocalFileSystemURL /
  // getDirectory / createReader / copyTo / remove / getMetadata 均为回调 API），
  // 已完成静态检查与接口一致性检查，但尚未在 Android / iOS 真机上验证。

  /**
   * 递归创建目录；已存在时为 no-op。
   * @param {string} directory 目录路径（必须以 _doc 开头）
   * @returns {Promise<void>}
   */
  async ensureDir(directory) {
    await this._resolveDirectory(directory, { create: true })
  }

  /**
   * 判断文件或目录是否存在。
   * @param {string} filePath 路径
   * @returns {Promise<boolean>} 是否存在
   */
  async fileExists(filePath) {
    if (typeof filePath !== 'string' || filePath.trim() === '') {
      return false
    }
    try {
      await this._resolveEntry(filePath)
      return true
    } catch {
      return false
    }
  }

  /**
   * 读取文件状态；不存在时不抛错。
   * @param {string} filePath 路径
   * @returns {Promise<{ exists: boolean, size: number, isDirectory: boolean }>}
   */
  async fileStat(filePath) {
    try {
      const entry = await this._resolveEntry(filePath)
      if (entry.isDirectory) {
        return { exists: true, size: 0, isDirectory: true }
      }
      const metadata = await this._entryCall((success, fail) => entry.getMetadata(success, fail), {
        action: 'getMetadata',
        path: filePath
      })
      const size = metadata && typeof metadata.size === 'number' ? metadata.size : 0
      return { exists: true, size, isDirectory: false }
    } catch {
      return { exists: false, size: 0, isDirectory: false }
    }
  }

  /**
   * 复制文件（目标已存在时覆盖，目标父目录自动创建）。
   * @param {string} source 源文件路径
   * @param {string} target 目标文件路径
   * @returns {Promise<void>}
   */
  async copyFile(source, target) {
    const sourceEntry = await this._resolveEntry(source)
    if (sourceEntry.isDirectory) {
      throw new DatabaseError('copyFile 的源路径必须是文件，不能是目录', {
        code: ERROR_CODES.FILE_OPERATION_FAILED,
        details: { source }
      })
    }

    const targetParent = parentDirectory(normalizePath(target))
    const targetName = baseName(normalizePath(target))
    const parentEntry = await this._resolveDirectory(targetParent, { create: true })

    // 不同平台的 copyTo 对已存在目标的处理不一致，先删除再复制，保证是覆盖语义
    if (await this.fileExists(target)) {
      await this._removeEntry(target)
    }

    await this._entryCall(
      (success, fail) => sourceEntry.copyTo(parentEntry, targetName, success, fail),
      { action: 'copyTo', source, target }
    )
  }

  /**
   * 删除文件；文件不存在时为 no-op。
   * @param {string} filePath 文件路径
   * @returns {Promise<void>}
   */
  async deleteFile(filePath) {
    if (!(await this.fileExists(filePath))) {
      return
    }
    await this._removeEntry(filePath)
  }

  /**
   * 删除空目录；目录不存在时视为已完成。
   *
   * plus.io 的 `Entry.remove` 只能删空目录，所以恢复流程要先删文件再删目录。
   *
   * @param {string} directory 目录路径
   * @returns {Promise<void>}
   */
  async removeDirectory(directory) {
    if (!(await this.fileExists(directory))) {
      return
    }
    await this._removeEntry(directory)
  }

  /**
   * 列出目录内容；目录不存在时返回空数组。
   * @param {string} directory 目录路径
   * @returns {Promise<Array<{ name: string, path: string, size: number, isDirectory: boolean }>>}
   */
  async listDir(directory) {
    let entry
    try {
      entry = await this._resolveEntry(directory, { directory: true })
    } catch {
      return []
    }
    if (!entry.isDirectory) {
      return []
    }

    const reader = entry.createReader()
    const entries = await this._entryCall((success, fail) => reader.readEntries(success, fail), {
      action: 'readEntries',
      directory
    })

    const normalizedDir = normalizePath(directory)
    const result = []
    for (const child of entries) {
      let size = 0
      if (child.isFile) {
        try {
          const metadata = await this._entryCall(
            (success, fail) => child.getMetadata(success, fail),
            { action: 'getMetadata', path: child.name }
          )
          size = metadata && typeof metadata.size === 'number' ? metadata.size : 0
        } catch {
          size = 0
        }
      }
      result.push({
        name: child.name,
        path: joinPath(normalizedDir, child.name),
        size,
        isDirectory: !!child.isDirectory
      })
    }

    return result.sort((left, right) => left.name.localeCompare(right.name))
  }

  /**
   * 把私有目录路径转换成系统绝对路径。
   *
   * SQLite 的 `VACUUM INTO` 由数据库引擎自己打开目标文件，只认系统绝对路径
   * （`_doc/...` 这种 plus 私有路径它不认识），所以这里用 plus.io 转换一次；
   * 环境不支持时原样返回，由调用方决定是否退化为「复制数据库文件」。
   *
   * @param {string} filePath 私有目录路径
   * @returns {string} 绝对路径
   */
  absolutePath(filePath) {
    const normalized = normalizePath(filePath)
    const io = this._pa()
    if (io && typeof io.convertLocalFileSystemURL === 'function') {
      try {
        const converted = io.convertLocalFileSystemURL(normalized)
        if (converted) {
          return converted
        }
      } catch {
        // 转换失败时退回原路径
      }
    }
    return normalized
  }

  /**
   * 读取文件全部字节。
   *
   * 实现方式：Entry.file → FileReader.readAsDataURL → 去掉 dataURL 前缀后 Base64 解码。
   * 这是 plus 运行时上唯一稳定可用的二进制读取方式（plus.io 不提供同步读取）。
   *
   * @param {string} filePath 文件路径
   * @returns {Promise<Uint8Array>} 文件字节
   */
  async readFile(filePath) {
    const entry = await this._resolveEntry(filePath)
    if (entry.isDirectory) {
      throw new DatabaseError('readFile 的目标必须是文件，不能是目录', {
        code: ERROR_CODES.FILE_OPERATION_FAILED,
        details: { path: filePath }
      })
    }

    const file = await this._entryCall((success, fail) => entry.file(success, fail), {
      action: 'file',
      path: filePath
    })

    const io = this._pa()
    const FileReaderClass = io.FileReader || (typeof FileReader === 'function' ? FileReader : null)
    if (!FileReaderClass) {
      throw new DatabaseError('当前运行环境缺少 FileReader，无法读取文件', {
        code: ERROR_CODES.UNSUPPORTED_ENV,
        details: { path: filePath }
      })
    }

    const dataUrl = await new Promise((resolve, reject) => {
      const reader = new FileReaderClass()
      reader.onloadend = () => resolve(reader.result)
      reader.onerror = () => reject(reader.error || new Error('读取文件失败'))
      try {
        reader.readAsDataURL(file)
      } catch (error) {
        reject(error)
      }
    })

    if (typeof dataUrl !== 'string' || dataUrl.indexOf('base64,') < 0) {
      throw new DatabaseError('读取文件失败：返回值不是 base64 数据', {
        code: ERROR_CODES.FILE_OPERATION_FAILED,
        details: { path: filePath }
      })
    }

    return base64ToBytes(dataUrl.slice(dataUrl.indexOf('base64,') + 'base64,'.length))
  }

  /**
   * 写入文件（覆盖语义，父目录自动创建）。
   *
   * 实现方式：FileEntry.createWriter → writer.writeAsBinary(base64)。
   * 注意必须传纯 Base64，不能带 dataURL 前缀，否则文件里会被写入前缀字节。
   *
   * @param {string} filePath 文件路径
   * @param {Uint8Array|number[]} content 文件字节
   * @returns {Promise<void>}
   */
  async writeFile(filePath, content) {
    const bytes = content instanceof Uint8Array ? content : Uint8Array.from(content || [])
    const parent = parentDirectory(normalizePath(filePath))
    const name = baseName(normalizePath(filePath))
    const parentEntry = await this._resolveDirectory(parent, { create: true })

    const fileEntry = await this._entryCall(
      (success, fail) => parentEntry.getFile(name, { create: true, exclusive: false }, success, fail),
      { action: 'getFile', path: filePath }
    )

    // 优先 FileWriter（plus 标准接口）。注意必须等 truncate 完成再写，
    // 否则 onwrite 会在清空文件时就触发，回读得到 0 字节。
    let fallbackNeeded = false
    try {
      const writer = await this._entryCall((success, fail) => fileEntry.createWriter(success, fail), {
        action: 'createWriter',
        path: filePath
      })

      if (typeof writer.writeAsBinary !== 'function') {
        throw new DatabaseError('当前运行环境的 FileWriter 不支持写入二进制数据', {
          code: ERROR_CODES.UNSUPPORTED_ENV,
          details: { path: filePath }
        })
      }

      await new Promise((resolve, reject) => {
        writer.onwriteend = () => resolve()
        writer.onerror = () => reject(this._fileWriterError(writer, filePath))
        try {
          writer.truncate(0)
        } catch (error) {
          reject(error)
        }
      })

      await new Promise((resolve, reject) => {
        writer.onwriteend = () => resolve()
        writer.onerror = () => reject(this._fileWriterError(writer, filePath))
        try {
          writer.writeAsBinary(bytesToBase64(bytes))
        } catch (error) {
          reject(error)
        }
      })
    } catch (error) {
      this.logger?.warn?.(`[RunTrace] FileWriter 写入失败，尝试 Android 桥：${describeError(error)}`)
      fallbackNeeded = true
    }

    if (fallbackNeeded) {
      const writtenByAndroid = await this._writeFileWithAndroid(filePath, bytes)
      if (!writtenByAndroid) {
        throw new DatabaseError('写入文件失败：当前环境既无法用 FileWriter 写入，也无法调用 Android 文件接口', {
          code: ERROR_CODES.FILE_OPERATION_FAILED,
          details: { path: filePath }
        })
      }
    }

    // 回读校验，避免“写入成功但内容不对”（plus 已知问题）被静默放过
    const written = await this.readFile(filePath)
    if (written.length !== bytes.length) {
      throw new DatabaseError(
        `写入文件后回读长度不一致：期望 ${bytes.length}，实际 ${written.length}`,
        {
          code: ERROR_CODES.FILE_OPERATION_FAILED,
          details: { path: filePath, expected: bytes.length, actual: written.length }
        }
      )
    }
  }

  /**
   * 把 FileWriter 的错误对象转成带可读原因的 DatabaseError。
   *
   * @param {object} writer FileWriter
   * @param {string} filePath 目标路径
   * @returns {DatabaseError}
   */
  _fileWriterError(writer, filePath) {
    const cause = (writer && writer.error) || {}
    const detail = cause.message || cause.name || cause.code || '未知错误'
    return new DatabaseError(`写入文件失败：${detail}`, {
      code: ERROR_CODES.FILE_OPERATION_FAILED,
      details: { path: filePath }
    })
  }

  /**
   * 用 Android Java 桥写入字节（仅 Android 且 plus.android 可用时生效）。
   *
   * @param {string} filePath 私有目录路径
   * @param {Uint8Array} bytes 文件字节
   * @returns {Promise<boolean>} 是否已成功写入
   */
  async _writeFileWithAndroid(filePath, bytes) {
    const plusRuntime = typeof plus !== 'undefined' ? plus : null
    const android = plusRuntime && plusRuntime.android
    if (!android || typeof android.importClass !== 'function' || typeof plusRuntime.io?.convertLocalFileSystemURL !== 'function') {
      return false
    }
    try {
      const absolutePath = plusRuntime.io.convertLocalFileSystemURL(normalizePath(filePath))
      const Base64 = android.importClass('android.util.Base64')
      const FileOutputStream = android.importClass('java.io.FileOutputStream')
      const File = android.importClass('java.io.File')
      const parentPath = absolutePath.slice(0, absolutePath.lastIndexOf('/'))
      const parentFile = new File(parentPath)
      parentFile.mkdirs()
      const javaBytes = Base64.decode(bytesToBase64(bytes), Base64.DEFAULT)
      const stream = new FileOutputStream(absolutePath)
      try {
        stream.write(javaBytes)
        stream.flush()
      } finally {
        stream.close()
      }
      return true
    } catch (error) {
      this.logger?.warn?.(`[RunTrace] Android 写入失败，回退 FileWriter：${describeError(error)}`)
      return false
    }
  }

  /**
   * 把路径拆成片段；仅支持 `_doc/` 前缀。
   * @param {string} value 路径
   * @returns {string[]} 片段
   */
  _pathSegments(value) {
    const normalized = normalizePath(value)
    const segments = normalized.split('/').filter((segment) => segment !== '' && segment !== '.')
    if (segments.length === 0 || segments[0] !== '_doc') {
      throw new DatabaseError(`plus 驱动只支持 _doc 目录下的文件操作，收到：${value}`, {
        code: ERROR_CODES.FILE_OPERATION_FAILED,
        details: { path: value }
      })
    }
    return segments
  }

  /**
   * 解析路径对应的 Entry。
   * @param {string} value 路径
   * @param {object} [options]
   * @param {boolean} [options.directory] 是否按目录解析（补结尾斜杠）
   * @returns {Promise<object>} Entry
   */
  async _resolveEntry(value, { directory = false } = {}) {
    const segments = this._pathSegments(value)
    const base = segments.length === 1 ? `${segments[0]}/` : value
    const url = directory && !base.endsWith('/') ? `${base}/` : base
    return this._entryCall((success, fail) => this._pa().resolveLocalFileSystemURL(url, success, fail), {
      action: 'resolveLocalFileSystemURL',
      path: url
    })
  }

  /**
   * 解析目录 Entry，缺失时按需逐级创建。
   * @param {string} directory 目录路径
   * @param {object} options
   * @param {boolean} options.create 是否创建缺失层级
   * @returns {Promise<object>} DirectoryEntry
   */
  async _resolveDirectory(directory, { create }) {
    const segments = this._pathSegments(directory)
    let entry = await this._resolveEntry(segments[0], { directory: true })

    for (const segment of segments.slice(1)) {
      entry = await this._entryCall(
        (success, fail) =>
          entry.getDirectory(segment, { create, exclusive: false }, success, fail),
        { action: 'getDirectory', directory, segment }
      )
    }

    return entry
  }

  /**
   * 删除文件或目录。
   * @param {string} filePath 路径
   * @returns {Promise<void>}
   */
  async _removeEntry(filePath) {
    const entry = await this._resolveEntry(filePath)
    await this._entryCall((success, fail) => entry.remove(success, fail), {
      action: 'remove',
      path: filePath
    })
  }

  /**
   * 把 plus.io 的回调 API 封装为 Promise。
   * @param {(success: Function, fail: Function) => void} executor 调用 plus.io 的动作
   * @param {object} [context] 错误上下文
   * @returns {Promise<*>} 回调结果
   */
  _entryCall(executor, context = {}) {
    return new Promise((resolve, reject) => {
      let settled = false
      const succeed = (result) => {
        if (settled) return
        settled = true
        resolve(result)
      }
      const failWith = (error) => {
        if (settled) return
        settled = true
        reject(
          new DatabaseError(`文件操作失败（${context.action || 'unknown'}）：${describeError(error)}`, {
            code: ERROR_CODES.FILE_OPERATION_FAILED,
            cause: error,
            details: { ...context }
          })
        )
      }

      try {
        executor(succeed, failWith)
      } catch (error) {
        failWith(error)
      }
    })
  }

  /**
   * 取 plus.io 命名空间。
   * @returns {object} plus.io
   * @throws {DatabaseOpenError} 当前环境缺少 plus.io
   */
  _pa() {
    const runtime = this._runtime()
    if (!runtime.io) {
      throw new DatabaseOpenError('当前运行环境缺少 plus.io，无法进行数据库文件操作', {
        code: ERROR_CODES.UNSUPPORTED_ENV
      })
    }
    return runtime.io
  }
}

/**
 * 创建 plus.sqlite 驱动。
 * @param {object} [options]
 * @returns {PlusSqliteDriver}
 */
export function createPlusSqliteDriver(options = {}) {
  return new PlusSqliteDriver(options)
}

export default PlusSqliteDriver
