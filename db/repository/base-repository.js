/**
 * BaseRepository：12 个 Repository 的公共基类。
 *
 * 统一处理：
 * - SQL 生成（列名、表名只来自 table-fields.js 白名单，绝不拼接用户数据）
 * - 参数校验与类型转换
 * - UUID 主键与 created_at / updated_at 的自动维护
 * - 软删除 / 恢复
 * - 数据库错误分类（约束错误保留原始错误码，不吞错误）
 *
 * 约定：
 * - 所有方法都是 async，返回普通对象或对象数组。
 * - 布尔字段以 0 / 1 存储与返回（与数据库存储保持一致）。
 * - JSON 字段以 TEXT 存储与返回（历史记录 Repository 另行提供解析方法）。
 * - findById 会返回被软删除的记录（恢复场景需要）；普通查询默认排除软删除记录。
 */

import {
  DatabaseError,
  DatabaseValidationError,
  ERROR_CODES,
  classifySqliteError,
  toDatabaseError
} from '../utils/errors.js'
import { generateUuid, assertUuid } from '../utils/uuid.js'
import { isDateOnly, isIsoDateTime, nowIso } from '../utils/time.js'
import { parseJson, stringifyJson } from '../utils/json.js'
import { getTableFields } from './table-fields.js'

const TABLE_NAME_PATTERN = /^[a-z][a-z0-9_]*$/
const ORDER_DIRECTIONS = new Set(['ASC', 'DESC'])

/**
 * 引用 SQL 标识符（表名、列名）。只接受白名单里的名字。
 * @param {string} identifier 标识符
 * @returns {string} 加双引号的标识符
 */
function quoteIdentifier(identifier) {
  if (typeof identifier !== 'string' || !TABLE_NAME_PATTERN.test(identifier)) {
    throw new DatabaseValidationError(`非法 SQL 标识符：${String(identifier)}`, {
      code: ERROR_CODES.INVALID_ARGUMENT
    })
  }
  return `"${identifier}"`
}

/**
 * 判断值是否为普通对象（非 null、非数组）。
 * @param {*} value 值
 * @returns {boolean} 是否普通对象
 */
function isPlainObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/**
 * Repository 基类。
 */
export class BaseRepository {
  /**
   * @param {object} options
   * @param {import('../database.js').Database} options.db 数据库实例
   * @param {string} options.table 表名
   * @param {object} [options.fields] 字段定义，默认从 TABLE_FIELDS 读取
   */
  constructor({ db, table, fields } = {}) {
    if (!db || typeof db.run !== 'function') {
      throw new DatabaseValidationError('Repository 需要一个可用的数据库实例', { field: 'db' })
    }
    let definition
    try {
      definition = fields || getTableFields(table)
    } catch (error) {
      throw new DatabaseValidationError(`未知的数据库表：${String(table)}`, {
        field: 'table',
        cause: error
      })
    }
    if (!definition || definition.table !== table) {
      throw new DatabaseValidationError(`字段定义与表名不匹配：${String(table)}`, { field: 'table' })
    }

    this.db = db
    this.table = table
    this.fields = definition
    this.primaryKey = definition.primaryKey
    this.supportsSoftDelete = Boolean(definition.softDelete)
  }

  /**
   * 表的 SQL 标识符。
   * @returns {string} 加引号的表名
   */
  get quotedTable() {
    return quoteIdentifier(this.table)
  }

  /**
   * 按主键查询（包含已软删除的记录）。
   * @param {string} id 主键
   * @returns {Promise<object|null>} 记录或 null
   */
  async findById(id) {
    const key = this._validatePrimaryKey(id)
    const sql = `SELECT * FROM ${this.quotedTable} WHERE ${quoteIdentifier(this.primaryKey)} = ? LIMIT 1`
    const row = await this._selectOne(sql, [key])
    return row
  }

  /**
   * 按主键查询，找不到时抛出 DB_NOT_FOUND。
   * @param {string} id 主键
   * @returns {Promise<object>} 记录
   */
  async findByIdOrFail(id) {
    const row = await this.findById(id)
    if (!row) {
      throw new DatabaseError(`${this.table} 中不存在主键为 ${String(id)} 的记录`, {
        code: ERROR_CODES.NOT_FOUND,
        details: { table: this.table, id }
      })
    }
    return row
  }

  /**
   * 按主键查询未删除的记录（仅软删除表有意义）。
   * @param {string} id 主键
   * @returns {Promise<object|null>} 记录或 null
   */
  async findActiveById(id) {
    const row = await this.findById(id)
    if (!row) {
      return null
    }
    if (this.supportsSoftDelete && row.deleted_at !== null && row.deleted_at !== undefined) {
      return null
    }
    return row
  }

  /**
   * 查询单条记录。
   * @param {object} [where] 条件
   * @param {object} [options]
   * @param {boolean} [options.includeDeleted] 是否包含软删除记录
   * @param {Array<[string, ('ASC'|'DESC')]>} [options.orderBy] 排序
   * @returns {Promise<object|null>} 记录或 null
   */
  async findOne(where = {}, { includeDeleted = false, orderBy = [] } = {}) {
    const { sql: whereSql, params } = this._buildWhere(where, { includeDeleted })
    const orderSql = this._buildOrderBy(orderBy)
    const sql = `SELECT * FROM ${this.quotedTable}${whereSql}${orderSql} LIMIT 1`
    return this._selectOne(sql, params)
  }

  /**
   * 查询多条记录。
   * @param {object} [options]
   * @param {object} [options.where] 条件
   * @param {Array<[string, ('ASC'|'DESC')]>} [options.orderBy] 排序
   * @param {number} [options.limit] 限制条数
   * @param {number} [options.offset] 跳过条数
   * @param {boolean} [options.includeDeleted] 是否包含软删除记录
   * @returns {Promise<Array<object>>} 记录数组
   */
  async findAll({ where = {}, orderBy = [], limit, offset, includeDeleted = false } = {}) {
    const { sql: whereSql, params } = this._buildWhere(where, { includeDeleted })
    const orderSql = this._buildOrderBy(orderBy)
    let paginationSql = ''
    if (limit !== undefined || offset !== undefined) {
      const safeLimit = this._validatePagination(limit, 'limit', 1000)
      const safeOffset = this._validatePagination(offset, 'offset', Number.MAX_SAFE_INTEGER)
      paginationSql = ` LIMIT ${safeLimit === undefined ? -1 : safeLimit} OFFSET ${safeOffset || 0}`
    }
    const sql = `SELECT * FROM ${this.quotedTable}${whereSql}${orderSql}${paginationSql}`
    return this._selectAll(sql, params)
  }

  /**
   * 统计满足条件的记录数。
   * @param {object} [where] 条件
   * @param {object} [options]
   * @param {boolean} [options.includeDeleted] 是否包含软删除记录
   * @returns {Promise<number>} 数量
   */
  async count(where = {}, { includeDeleted = false } = {}) {
    const { sql: whereSql, params } = this._buildWhere(where, { includeDeleted })
    const sql = `SELECT COUNT(*) AS total FROM ${this.quotedTable}${whereSql}`
    const row = await this._selectOne(sql, params)
    return row ? Number(row.total) : 0
  }

  /**
   * 判断是否存在满足条件的记录。
   * @param {object} [where] 条件
   * @param {object} [options]
   * @param {boolean} [options.includeDeleted] 是否包含软删除记录
   * @returns {Promise<boolean>} 是否存在
   */
  async exists(where = {}, { includeDeleted = false } = {}) {
    const { sql: whereSql, params } = this._buildWhere(where, { includeDeleted })
    const sql = `SELECT 1 AS found FROM ${this.quotedTable}${whereSql} LIMIT 1`
    const row = await this._selectOne(sql, params)
    return Boolean(row)
  }

  /**
   * 插入一条记录。
   * @param {object} data 字段数据
   * @returns {Promise<object>} 插入后的完整记录
   */
  async insert(data) {
    const values = this._prepareInsert(data)
    const columns = Object.keys(values)
    const sql = `INSERT INTO ${this.quotedTable} (${columns
      .map((column) => quoteIdentifier(column))
      .join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`
    await this._write(sql, columns.map((column) => values[column]))
    return this.findById(values[this.primaryKey])
  }

  /**
   * 批量插入（同一个事务内，任一条失败整体回滚）。
   * @param {Array<object>} rows 记录数组
   * @returns {Promise<Array<object>>} 插入后的记录
   */
  async insertMany(rows) {
    if (!Array.isArray(rows) || rows.length === 0) {
      throw new DatabaseValidationError('批量插入需要非空数组', { field: 'rows' })
    }
    const prepared = rows.map((row) => this._prepareInsert(row))
    return this.db.transaction(async () => {
      const created = []
      for (const values of prepared) {
        const columns = Object.keys(values)
        const sql = `INSERT INTO ${this.quotedTable} (${columns
          .map((column) => quoteIdentifier(column))
          .join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`
        await this.db.run(sql, columns.map((column) => values[column]))
        created.push(await this.findById(values[this.primaryKey]))
      }
      return created
    })
  }

  /**
   * 按主键更新记录。
   * @param {string} id 主键
   * @param {object} changes 需要修改的字段
   * @returns {Promise<object>} 更新后的完整记录
   */
  async update(id, changes) {
    const key = this._validatePrimaryKey(id)
    const values = this._prepareUpdate(changes)
    const columns = Object.keys(values)
    if (columns.length === 0) {
      throw new DatabaseValidationError('没有可更新的字段', { field: 'changes' })
    }
    const assignments = columns.map((column) => `${quoteIdentifier(column)} = ?`).join(', ')
    const sql = `UPDATE ${this.quotedTable} SET ${assignments} WHERE ${quoteIdentifier(this.primaryKey)} = ?`
    const result = await this._write(sql, [...columns.map((column) => values[column]), key])
    if (result.changes === 0) {
      throw new DatabaseError(`${this.table} 中不存在主键为 ${String(id)} 的记录`, {
        code: ERROR_CODES.NOT_FOUND,
        details: { table: this.table, id }
      })
    }
    return this.findById(key)
  }

  /**
   * 按主键物理删除记录。
   * @param {string} id 主键
   * @returns {Promise<{deleted: boolean}>} 删除结果
   */
  async delete(id) {
    if (this.supportsSoftDelete) {
      throw new DatabaseValidationError(`${this.table} 使用软删除，请调用 softDelete()`, {
        field: 'id',
        code: ERROR_CODES.INVALID_ARGUMENT
      })
    }
    const key = this._validatePrimaryKey(id)
    const sql = `DELETE FROM ${this.quotedTable} WHERE ${quoteIdentifier(this.primaryKey)} = ?`
    const result = await this._write(sql, [key])
    if (result.changes === 0) {
      throw new DatabaseError(`${this.table} 中不存在主键为 ${String(id)} 的记录`, {
        code: ERROR_CODES.NOT_FOUND,
        details: { table: this.table, id }
      })
    }
    return { deleted: true }
  }

  /**
   * 软删除记录（写入 deleted_at）。
   * @param {string} id 主键
   * @returns {Promise<object>} 删除后的记录
   */
  async softDelete(id) {
    if (!this.supportsSoftDelete) {
      throw new DatabaseValidationError(`${this.table} 不支持软删除`, {
        field: 'id',
        code: ERROR_CODES.INVALID_ARGUMENT
      })
    }
    const key = this._validatePrimaryKey(id)
    const timestamp = nowIso()
    const sql = `UPDATE ${this.quotedTable} SET "deleted_at" = ?, "updated_at" = ? WHERE ${quoteIdentifier(
      this.primaryKey
    )} = ? AND "deleted_at" IS NULL`
    const result = await this._write(sql, [timestamp, timestamp, key])
    if (result.changes === 0) {
      throw new DatabaseError(`${this.table} 中不存在未删除的记录：${String(id)}`, {
        code: ERROR_CODES.NOT_FOUND,
        details: { table: this.table, id }
      })
    }
    return this.findById(key)
  }

  /**
   * 恢复被软删除的记录。
   * @param {string} id 主键
   * @returns {Promise<object>} 恢复后的记录
   */
  async restore(id) {
    if (!this.supportsSoftDelete) {
      throw new DatabaseValidationError(`${this.table} 不支持软删除恢复`, {
        field: 'id',
        code: ERROR_CODES.INVALID_ARGUMENT
      })
    }
    const key = this._validatePrimaryKey(id)
    const sql = `UPDATE ${this.quotedTable} SET "deleted_at" = NULL, "updated_at" = ? WHERE ${quoteIdentifier(
      this.primaryKey
    )} = ? AND "deleted_at" IS NOT NULL`
    const result = await this._write(sql, [nowIso(), key])
    if (result.changes === 0) {
      throw new DatabaseError(`${this.table} 中不存在已删除的记录：${String(id)}`, {
        code: ERROR_CODES.NOT_FOUND,
        details: { table: this.table, id }
      })
    }
    return this.findById(key)
  }

  /**
   * 查询已软删除的记录（按删除时间倒序）。
   * @param {object} [options]
   * @param {number} [options.limit] 限制条数
   * @param {number} [options.offset] 跳过条数
   * @returns {Promise<Array<object>>} 已删除记录
   */
  async findDeleted({ limit, offset } = {}) {
    if (!this.supportsSoftDelete) {
      throw new DatabaseValidationError(`${this.table} 不支持软删除`, {
        field: 'table',
        code: ERROR_CODES.INVALID_ARGUMENT
      })
    }
    return this.findAll({
      where: { deleted_at: { op: 'isNotNull' } },
      orderBy: [['deleted_at', 'DESC']],
      limit,
      offset,
      includeDeleted: true
    })
  }

  /**
   * 校验主键。
   * @param {*} id 主键值
   * @returns {string} 合法主键
   */
  _validatePrimaryKey(id) {
    const definition = this.fields.columns[this.primaryKey]
    if (definition.type === 'uuid') {
      assertUuid(id, this.primaryKey)
    } else if (typeof id !== 'string' || id.trim().length === 0) {
      throw new DatabaseValidationError(`${this.table}.${this.primaryKey} 必须是非空字符串`, {
        field: this.primaryKey
      })
    }
    return definition.type === 'uuid' ? id : id.trim()
  }

  /**
   * 校验并整理插入数据。
   * @param {object} data 用户数据
   * @returns {object} 待写入的列值
   */
  _prepareInsert(data) {
    if (!isPlainObject(data)) {
      throw new DatabaseValidationError('插入数据必须是普通对象', { field: 'data' })
    }
    const values = {}

    for (const [column, value] of Object.entries(data)) {
      const definition = this.fields.columns[column]
      if (!definition) {
        throw new DatabaseValidationError(`${this.table} 不存在字段 ${column}`, { field: column })
      }
      if (definition.auto) {
        throw new DatabaseValidationError(`${column} 由系统自动维护，不允许手动写入`, {
          field: column
        })
      }
      if (definition.managedBy) {
        throw new DatabaseValidationError(`${column} 只能通过 softDelete / restore 维护`, {
          field: column
        })
      }
      values[column] = this._convertValue(column, definition, value)
    }

    // 主键：未提供时生成 UUID；提供时校验格式
    const primary = this.fields.columns[this.primaryKey]
    if (values[this.primaryKey] === undefined) {
      if (primary.generated) {
        values[this.primaryKey] = generateUuid()
      }
    }

    // 默认值
    for (const [column, definition] of Object.entries(this.fields.columns)) {
      if (values[column] === undefined && definition.default !== undefined) {
        values[column] = definition.default
      }
    }

    // 必填校验
    for (const [column, definition] of Object.entries(this.fields.columns)) {
      if (definition.auto || definition.managedBy) {
        continue
      }
      if (definition.required && (values[column] === undefined || values[column] === null)) {
        throw new DatabaseValidationError(`缺少必填字段 ${this.table}.${column}`, { field: column })
      }
    }

    // 时间戳
    const timestamp = nowIso()
    for (const [column, definition] of Object.entries(this.fields.columns)) {
      if (definition.auto === 'createdAt') {
        values[column] = timestamp
      }
      if (definition.auto === 'updatedAt') {
        values[column] = timestamp
      }
    }

    return values
  }

  /**
   * 校验并整理更新数据。
   * @param {object} changes 用户数据
   * @returns {object} 待写入的列值
   */
  _prepareUpdate(changes) {
    if (!isPlainObject(changes)) {
      throw new DatabaseValidationError('更新数据必须是普通对象', { field: 'changes' })
    }
    const values = {}

    for (const [column, value] of Object.entries(changes)) {
      const definition = this.fields.columns[column]
      if (!definition) {
        throw new DatabaseValidationError(`${this.table} 不存在字段 ${column}`, { field: column })
      }
      if (column === this.primaryKey) {
        throw new DatabaseValidationError('不允许修改主键', { field: column })
      }
      if (definition.auto === 'createdAt') {
        throw new DatabaseValidationError(`${column} 不允许修改`, { field: column })
      }
      if (definition.auto === 'updatedAt') {
        throw new DatabaseValidationError(`${column} 由系统自动维护，不允许手动写入`, {
          field: column
        })
      }
      if (definition.managedBy) {
        throw new DatabaseValidationError(`${column} 只能通过 softDelete / restore 维护`, {
          field: column
        })
      }
      if (definition.required && value === null) {
        throw new DatabaseValidationError(`${column} 不能为 null`, { field: column })
      }
      values[column] = this._convertValue(column, definition, value)
    }

    if (Object.keys(values).length > 0) {
      const updatedColumn = Object.entries(this.fields.columns).find(
        ([, definition]) => definition.auto === 'updatedAt'
      )
      if (updatedColumn) {
        values[updatedColumn[0]] = nowIso()
      }
    }

    return values
  }

  /**
   * 按类型转换并校验单个值。
   * @param {string} column 列名
   * @param {object} definition 字段定义
   * @param {*} value 原始值
   * @returns {*} 可写入 SQLite 的值
   */
  _convertValue(column, definition, value) {
    const field = `${this.table}.${column}`

    if (value === undefined) {
      throw new DatabaseValidationError(`${field} 不允许为 undefined（如需清空请传 null）`, {
        field: column
      })
    }
    if (value === null) {
      if (definition.required) {
        throw new DatabaseValidationError(`${field} 不能为 null`, { field: column })
      }
      return null
    }

    switch (definition.type) {
      case 'uuid':
        assertUuid(value, column)
        return value

      case 'string': {
        if (typeof value !== 'string') {
          throw new DatabaseValidationError(`${field} 必须是字符串`, { field: column })
        }
        const trimmed = value.trim()
        if (trimmed.length === 0) {
          if (definition.required) {
            throw new DatabaseValidationError(`${field} 不能是空字符串`, { field: column })
          }
          return null
        }
        const maxLength = definition.maxLength || 512
        if (trimmed.length > maxLength) {
          throw new DatabaseValidationError(`${field} 长度不能超过 ${maxLength} 个字符`, {
            field: column
          })
        }
        return trimmed
      }

      case 'text': {
        if (typeof value !== 'string') {
          throw new DatabaseValidationError(`${field} 必须是字符串`, { field: column })
        }
        if (value.includes('\u0000')) {
          throw new DatabaseValidationError(`${field} 不能包含 NUL 字符`, { field: column })
        }
        return value
      }

      case 'integer':
      case 'real': {
        if (typeof value !== 'number' || !Number.isFinite(value)) {
          throw new DatabaseValidationError(`${field} 必须是有限数字`, { field: column })
        }
        if (definition.type === 'integer' && !Number.isInteger(value)) {
          throw new DatabaseValidationError(`${field} 必须是整数`, { field: column })
        }
        if (definition.min !== undefined && value < definition.min) {
          throw new DatabaseValidationError(`${field} 不能小于 ${definition.min}`, {
            field: column
          })
        }
        if (definition.max !== undefined && value > definition.max) {
          throw new DatabaseValidationError(`${field} 不能大于 ${definition.max}`, {
            field: column
          })
        }
        return value
      }

      case 'boolean': {
        if (value === true) {
          return 1
        }
        if (value === false) {
          return 0
        }
        if (value === 0 || value === 1) {
          return value
        }
        throw new DatabaseValidationError(`${field} 只能是 true / false / 0 / 1`, {
          field: column
        })
      }

      case 'date': {
        if (typeof value !== 'string' || !isDateOnly(value)) {
          throw new DatabaseValidationError(`${field} 必须是 YYYY-MM-DD 格式的日期`, {
            field: column
          })
        }
        return value
      }

      case 'iso': {
        if (typeof value !== 'string' || !isIsoDateTime(value)) {
          throw new DatabaseValidationError(`${field} 必须是 ISO 8601 UTC 时间（以 Z 结尾）`, {
            field: column
          })
        }
        return value
      }

      case 'json': {
        if (typeof value === 'string') {
          parseJson(value, { field: column })
          return value
        }
        return stringifyJson(value, { field: column })
      }

      case 'enum': {
        if (typeof value !== 'string' || !definition.allowed.includes(value)) {
          throw new DatabaseValidationError(
            `${field} 取值不合法，只能是 ${definition.allowed.join(' / ')}`,
            { field: column }
          )
        }
        return value
      }

      default:
        throw new DatabaseValidationError(`${field} 的字段类型 ${definition.type} 未实现`, {
          field: column
        })
    }
  }

  /**
   * 构造 WHERE 子句。
   *
   * 支持的形式：
   * - 普通值：`col = ?`（null 生成 `col IS NULL`）
   * - 数组：`col IN (?, ?)`
   * - 对象：`{ op: 'like' | 'gte' | 'lte' | 'gt' | 'lt' | 'between' | 'isNull' | 'isNotNull', value }`
   *   （`between` 的 value 为 `[下界, 上界]`，两端都包含）
   *
   * @param {object} where 条件
   * @param {object} [options]
   * @param {boolean} [options.includeDeleted] 是否包含软删除记录
   * @returns {{sql: string, params: Array}} WHERE 子句与参数
   */
  _buildWhere(where, { includeDeleted = false } = {}) {
    if (!isPlainObject(where)) {
      throw new DatabaseValidationError('查询条件必须是普通对象', { field: 'where' })
    }

    const clauses = []
    const params = []

    for (const [column, value] of Object.entries(where)) {
      if (column === 'deleted_at' && value && value.op === 'isNotNull') {
        clauses.push(`${quoteIdentifier(column)} IS NOT NULL`)
        continue
      }
      const definition = this.fields.columns[column]
      if (!definition) {
        throw new DatabaseValidationError(`${this.table} 不存在字段 ${column}`, { field: column })
      }

      if (Array.isArray(value)) {
        if (value.length === 0) {
          clauses.push('0 = 1')
          continue
        }
        clauses.push(
          `${quoteIdentifier(column)} IN (${value.map(() => '?').join(', ')})`
        )
        params.push(...value.map((item) => this._convertValue(column, definition, item)))
        continue
      }

      if (isPlainObject(value) && typeof value.op === 'string') {
        const op = value.op
        if (op === 'isNull') {
          clauses.push(`${quoteIdentifier(column)} IS NULL`)
          continue
        }
        if (op === 'isNotNull') {
          clauses.push(`${quoteIdentifier(column)} IS NOT NULL`)
          continue
        }
        if (op === 'between') {
          const range = value.value
          if (!Array.isArray(range) || range.length !== 2) {
            throw new DatabaseValidationError(`条件 ${column} 的 between 需要 [下界, 上界]`, {
              field: column
            })
          }
          const lower = this._convertValue(column, definition, range[0])
          const upper = this._convertValue(column, definition, range[1])
          if (lower > upper) {
            throw new DatabaseValidationError(`条件 ${column} 的下界不能大于上界`, {
              field: column
            })
          }
          clauses.push(`${quoteIdentifier(column)} BETWEEN ? AND ?`)
          params.push(lower, upper)
          continue
        }

        const operator = { like: 'LIKE', gte: '>=', lte: '<=', gt: '>', lt: '<' }[op]
        if (!operator) {
          throw new DatabaseValidationError(`不支持的查询操作符：${op}`, { field: column })
        }
        if (value.value === undefined) {
          throw new DatabaseValidationError(`条件 ${column} 缺少 value`, { field: column })
        }
        clauses.push(`${quoteIdentifier(column)} ${operator} ?`)
        params.push(this._convertValue(column, definition, value.value))
        continue
      }

      if (value === null) {
        clauses.push(`${quoteIdentifier(column)} IS NULL`)
        continue
      }

      clauses.push(`${quoteIdentifier(column)} = ?`)
      params.push(this._convertValue(column, definition, value))
    }

    if (this.supportsSoftDelete && !includeDeleted) {
      clauses.push('"deleted_at" IS NULL')
    }

    return {
      sql: clauses.length > 0 ? ` WHERE ${clauses.join(' AND ')}` : '',
      params
    }
  }

  /**
   * 构造 ORDER BY 子句。
   * @param {Array<[string, ('ASC'|'DESC')]>} orderBy 排序定义
   * @returns {string} SQL 片段
   */
  _buildOrderBy(orderBy = []) {
    if (!Array.isArray(orderBy)) {
      throw new DatabaseValidationError('orderBy 必须是数组', { field: 'orderBy' })
    }
    if (orderBy.length === 0) {
      return ''
    }
    const parts = orderBy.map((item) => {
      if (!Array.isArray(item) || item.length !== 2) {
        throw new DatabaseValidationError('orderBy 每项必须是 [列名, 方向]', { field: 'orderBy' })
      }
      const [column, direction] = item
      if (!this.fields.columns[column]) {
        throw new DatabaseValidationError(`${this.table} 不存在字段 ${column}`, { field: 'orderBy' })
      }
      const normalized = String(direction).toUpperCase()
      if (!ORDER_DIRECTIONS.has(normalized)) {
        throw new DatabaseValidationError('排序方向只能是 ASC 或 DESC', { field: 'orderBy' })
      }
      return `${quoteIdentifier(column)} ${normalized}`
    })
    return ` ORDER BY ${parts.join(', ')}`
  }

  /**
   * 校验分页参数。
   * @param {*} value 参数值
   * @param {string} field 字段名
   * @param {number} max 最大值
   * @returns {number|undefined} 合法值
   */
  _validatePagination(value, field, max) {
    if (value === undefined) {
      return undefined
    }
    if (typeof value !== 'number' || !Number.isInteger(value) || value < 0 || value > max) {
      throw new DatabaseValidationError(`${field} 必须是 0 到 ${max} 之间的整数`, { field })
    }
    return value
  }

  /**
   * 执行查询并返回单行。
   * @param {string} sql SQL
   * @param {Array} params 参数
   * @returns {Promise<object|null>} 结果
   */
  async _selectOne(sql, params = []) {
    const rows = await this._selectAll(sql, params)
    return rows.length > 0 ? rows[0] : null
  }

  /**
   * 执行查询并返回多行。
   * @param {string} sql SQL
   * @param {Array} params 参数
   * @returns {Promise<Array<object>>} 结果
   */
  async _selectAll(sql, params = []) {
    try {
      return await this.db.all(sql, params)
    } catch (error) {
      throw this._translateError(error, sql)
    }
  }

  /**
   * 执行写语句。
   * @param {string} sql SQL
   * @param {Array} params 参数
   * @returns {Promise<{changes: number}>} 结果
   */
  async _write(sql, params = []) {
    try {
      return await this.db.run(sql, params)
    } catch (error) {
      throw this._translateError(error, sql)
    }
  }

  /**
   * 把底层错误转成带上下文的 DatabaseError。
   * @param {*} error 原始错误
   * @param {string} sql SQL
   * @returns {Error} 转换后的错误
   */
  _translateError(error, sql) {
    const constraintCode = classifySqliteError(error)
    const translated = toDatabaseError(error, {
      sql,
      code: constraintCode || ERROR_CODES.EXECUTE_FAILED,
      prefix: `${this.table} 操作失败`
    })
    return translated
  }
}

export default BaseRepository
