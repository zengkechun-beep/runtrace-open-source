/**
 * 测试专用驱动：Node.js 内置 `node:sqlite`（真实 SQLite，非 mock）。
 *
 * 仅用于 Node.js 侧测试，生产代码不得引用本文件。
 * 与 db/driver/plus-sqlite-driver.js 实现同一套接口（见 db/driver/driver-contract.js），
 * 区别在于本驱动可以使用 SQLite 原生参数绑定。
 */

import fs from 'node:fs'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'

import {
  DatabaseError,
  DatabaseExecuteError,
  DatabaseOpenError,
  DatabaseTransactionError,
  DatabaseValidationError,
  ERROR_CODES,
  describeError,
  toDatabaseError
} from '../../db/utils/errors.js'
import { assertDriverInterface } from '../../db/driver/driver-contract.js'

/**
 * 校验并归一化参数。
 * 布尔值转 0/1 以与 plus 驱动的 bindSql 行为保持一致。
 */
function normalizeParams(params) {
  if (!Array.isArray(params)) {
    throw new DatabaseValidationError('SQL 参数必须是数组', { field: 'params' })
  }

  return params.map((value, index) => {
    if (value === null) return null

    const type = typeof value

    if (type === 'string') return value
    if (type === 'boolean') return value ? 1 : 0
    if (type === 'number') {
      if (!Number.isFinite(value)) {
        throw new DatabaseValidationError(
          `第 ${index + 1} 个参数不是有限数值：${String(value)}`,
          { field: 'params' }
        )
      }
      return value
    }
    if (type === 'bigint') return value
    if (value instanceof Uint8Array) return value

    if (type === 'undefined') {
      throw new DatabaseValidationError(
        `第 ${index + 1} 个参数是 undefined，请使用 null 表示空值`,
        { field: 'params' }
      )
    }

    throw new DatabaseValidationError(`第 ${index + 1} 个参数类型不受支持：${type}`, {
      field: 'params'
    })
  })
}

export class NodeSqliteDriver {
  /**
   * @param {object} options
   * @param {string} options.path 数据库文件路径（测试使用临时文件）
   */
  constructor({ path: filePath, enableForeignKeys = true } = {}) {
    if (typeof filePath !== 'string' || filePath.trim() === '') {
      throw new DatabaseOpenError('NodeSqliteDriver 需要提供数据库文件路径', {
        code: ERROR_CODES.INVALID_ARGUMENT
      })
    }

    this.path = filePath
    this._enableForeignKeys = enableForeignKeys
    this._db = null
    this._transactionActive = false

    assertDriverInterface(this, 'NodeSqliteDriver')
  }

  _ensureOpen() {
    if (!this._db) {
      throw new DatabaseOpenError('数据库未打开，请先调用 open()', {
        code: ERROR_CODES.NOT_OPEN
      })
    }
  }

  _assertSql(sql) {
    if (typeof sql !== 'string' || sql.trim() === '') {
      throw new DatabaseValidationError('SQL 语句必须是非空字符串', { field: 'sql' })
    }
  }

  async open() {
    if (this._db) return

    fs.mkdirSync(path.dirname(this.path), { recursive: true })

    let database
    try {
      database = new DatabaseSync(this.path)
    } catch (error) {
      throw new DatabaseOpenError(`打开数据库失败（${this.path}）：${describeError(error)}`, {
        cause: error
      })
    }

    if (this._enableForeignKeys) {
      try {
        database.exec('PRAGMA foreign_keys = ON')
        const row = database.prepare('PRAGMA foreign_keys').get()
        const enabled = row ? Number(Object.values(row)[0]) : NaN
        if (enabled !== 1) {
          throw new DatabaseOpenError('SQLite 外键约束未能开启', {
            code: ERROR_CODES.FOREIGN_KEYS_UNVERIFIED
          })
        }
      } catch (error) {
        try {
          database.close()
        } catch (closeError) {
          // 忽略关闭失败，保留原始错误
        }
        throw error instanceof DatabaseError
          ? error
          : new DatabaseOpenError(`初始化外键约束失败：${describeError(error)}`, { cause: error })
      }
    }

    this._db = database
  }

  async close() {
    if (!this._db) return

    if (this._transactionActive) {
      try {
        await this.rollback()
      } catch (error) {
        // 关闭前回滚失败不阻止关闭，但保留告警
        console.warn(`[RunTrace-test] 关闭前回滚失败：${describeError(error)}`)
      }
    }

    try {
      this._db.close()
    } catch (error) {
      throw new DatabaseError(`关闭数据库失败：${describeError(error)}`, {
        code: ERROR_CODES.CLOSE_FAILED,
        cause: error
      })
    } finally {
      this._db = null
      this._transactionActive = false
    }
  }

  async isOpen() {
    return this._db !== null
  }

  async execute(sql, params = []) {
    this._ensureOpen()
    this._assertSql(sql)
    const values = normalizeParams(params)

    try {
      const statement = this._db.prepare(sql)
      const result = statement.run(...values)
      return { changes: Number(result.changes) }
    } catch (error) {
      throw toDatabaseError(error, {
        sql,
        ErrorClass: DatabaseExecuteError,
        prefix: 'SQL 执行失败：'
      })
    }
  }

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

  async select(sql, params = []) {
    this._ensureOpen()
    this._assertSql(sql)
    const values = normalizeParams(params)

    try {
      const statement = this._db.prepare(sql)
      const rows = statement.all(...values)
      return rows.map((row) => ({ ...row }))
    } catch (error) {
      throw toDatabaseError(error, {
        sql,
        code: ERROR_CODES.QUERY_FAILED,
        ErrorClass: DatabaseExecuteError,
        prefix: 'SQL 查询失败：'
      })
    }
  }

  async beginTransaction() {
    this._ensureOpen()
    if (this._transactionActive) {
      throw new DatabaseTransactionError('事务已开启，不支持嵌套事务', {
        code: ERROR_CODES.TRANSACTION_STATE
      })
    }

    try {
      this._db.exec('BEGIN IMMEDIATE')
    } catch (error) {
      throw toDatabaseError(error, {
        code: ERROR_CODES.TRANSACTION_FAILED,
        ErrorClass: DatabaseTransactionError,
        prefix: '开启事务失败：'
      })
    }

    this._transactionActive = true
  }

  async commit() {
    this._ensureOpen()
    if (!this._transactionActive) {
      throw new DatabaseTransactionError('没有进行中的事务，无法提交', {
        code: ERROR_CODES.TRANSACTION_STATE
      })
    }

    try {
      this._db.exec('COMMIT')
      this._transactionActive = false
    } catch (error) {
      this._transactionActive = false
      try {
        this._db.exec('ROLLBACK')
      } catch (rollbackError) {
        console.error(`[RunTrace-test] 提交失败后回滚也失败：${describeError(rollbackError)}`)
      }
      throw toDatabaseError(error, {
        code: ERROR_CODES.TRANSACTION_FAILED,
        ErrorClass: DatabaseTransactionError,
        prefix: '提交事务失败（已尝试回滚）：'
      })
    }
  }

  async rollback() {
    this._ensureOpen()
    if (!this._transactionActive) {
      throw new DatabaseTransactionError('没有进行中的事务，无法回滚', {
        code: ERROR_CODES.TRANSACTION_STATE
      })
    }

    try {
      this._db.exec('ROLLBACK')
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

  // ── 文件操作（备份与恢复用，与 plus 驱动保持同一语义） ──────────────────────

  async ensureDir(directory) {
    if (typeof directory !== 'string' || directory.trim() === '') {
      throw new DatabaseValidationError('目录路径必须是非空字符串', { field: 'directory' })
    }
    try {
      fs.mkdirSync(directory, { recursive: true })
    } catch (error) {
      throw new DatabaseError(`创建目录失败：${directory}`, {
        code: ERROR_CODES.FILE_OPERATION_FAILED,
        cause: error,
        details: { directory }
      })
    }
  }

  async fileExists(filePath) {
    if (typeof filePath !== 'string' || filePath.trim() === '') {
      return false
    }
    return fs.existsSync(filePath)
  }

  async fileStat(filePath) {
    try {
      const stat = fs.statSync(filePath)
      return { exists: true, size: stat.size, isDirectory: stat.isDirectory() }
    } catch {
      return { exists: false, size: 0, isDirectory: false }
    }
  }

  async copyFile(source, target) {
    this._assertFilePath(source, 'source')
    this._assertFilePath(target, 'target')
    try {
      const parent = path.dirname(target)
      if (parent && parent !== '.') {
        fs.mkdirSync(parent, { recursive: true })
      }
      fs.copyFileSync(source, target)
    } catch (error) {
      throw new DatabaseError(`复制文件失败：${source} → ${target}`, {
        code: ERROR_CODES.FILE_OPERATION_FAILED,
        cause: error,
        details: { source, target }
      })
    }
  }

  async deleteFile(filePath) {
    this._assertFilePath(filePath, 'path')
    try {
      fs.rmSync(filePath, { force: true })
    } catch (error) {
      throw new DatabaseError(`删除文件失败：${filePath}`, {
        code: ERROR_CODES.FILE_OPERATION_FAILED,
        cause: error,
        details: { path: filePath }
      })
    }
  }

  async removeDirectory(directory) {
    this._assertFilePath(directory, 'directory')
    try {
      fs.rmSync(directory, { recursive: false, force: true })
    } catch (error) {
      throw new DatabaseError(`删除目录失败：${directory}`, {
        code: ERROR_CODES.FILE_OPERATION_FAILED,
        cause: error,
        details: { directory }
      })
    }
  }

  async listDir(directory) {
    this._assertFilePath(directory, 'directory')
    try {
      const entries = fs.readdirSync(directory, { withFileTypes: true })
      return entries
        .map((entry) => {
          const entryPath = path.join(directory, entry.name)
          let size = 0
          if (entry.isFile()) {
            try {
              size = fs.statSync(entryPath).size
            } catch {
              size = 0
            }
          }
          return {
            name: entry.name,
            path: entryPath,
            size,
            isDirectory: entry.isDirectory()
          }
        })
        .sort((left, right) => left.name.localeCompare(right.name))
    } catch (error) {
      if (error && (error.code === 'ENOENT' || error.code === 'ENOTDIR')) {
        return []
      }
      throw new DatabaseError(`列出目录失败：${directory}`, {
        code: ERROR_CODES.FILE_OPERATION_FAILED,
        cause: error,
        details: { directory }
      })
    }
  }

  /**
   * 测试驱动的路径本来就是文件系统绝对路径，直接返回。
   * @param {string} filePath 路径
   * @returns {string} 绝对路径
   */
  absolutePath(filePath) {
    return filePath
  }

  async readFile(filePath) {
    this._assertFilePath(filePath, 'path')
    try {
      const buffer = fs.readFileSync(filePath)
      return new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength)
    } catch (error) {
      throw new DatabaseError(`读取文件失败：${filePath}`, {
        code: ERROR_CODES.FILE_OPERATION_FAILED,
        cause: error,
        details: { path: filePath }
      })
    }
  }

  async writeFile(filePath, content) {
    this._assertFilePath(filePath, 'path')
    const bytes = content instanceof Uint8Array ? content : Uint8Array.from(content || [])
    try {
      const parent = path.dirname(filePath)
      if (parent && parent !== '.') {
        fs.mkdirSync(parent, { recursive: true })
      }
      fs.writeFileSync(filePath, Buffer.from(bytes))
    } catch (error) {
      throw new DatabaseError(`写入文件失败：${filePath}`, {
        code: ERROR_CODES.FILE_OPERATION_FAILED,
        cause: error,
        details: { path: filePath, size: bytes.length }
      })
    }
  }

  _assertFilePath(value, field) {
    if (typeof value !== 'string' || value.trim() === '') {
      throw new DatabaseValidationError('文件路径必须是非空字符串', { field })
    }
  }
}

export default NodeSqliteDriver
