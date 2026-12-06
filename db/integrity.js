/**
 * Schema 完整性检查。
 *
 * 初始化完成、备份文件校验、数据库恢复之后都必须调用本模块，
 * 用真实 PRAGMA 结果确认“结构确实存在且正确”，而不是只相信创建语句执行过。
 *
 * 检查项：
 * 1. 12 张表全部存在（含列名与类型）。
 * 2. 18 个索引全部存在（含唯一性、列顺序与部分索引条件）。
 * 3. 12 条外键映射正确（含 ON DELETE 规则，其中两条必须是 RESTRICT）。
 * 4. PRAGMA foreign_keys = 1。
 * 5. PRAGMA foreign_key_check 无违规记录。
 * 6. PRAGMA user_version 与预期一致。
 * 7. 可选：PRAGMA quick_check 未报告结构损坏。
 *
 * 说明：检查只要求“期望的表 / 索引 / 列存在”，允许未来迁移新增表、列或索引，
 * 因此 V2 的 ALTER TABLE ADD COLUMN 不会让本检查失败。
 */

import { TABLE_DEFINITIONS, TABLE_NAMES } from './schema/tables.js'
import { INDEX_DEFINITIONS } from './schema/indexes.js'
import { DatabaseError, ERROR_CODES } from './utils/errors.js'

/** 列定义中允许出现在列名后面的类型 */
const COLUMN_TYPE_PATTERN = /^([A-Za-z_][A-Za-z0-9_]*)\s+([A-Za-z]+)(\([^)]*\))?/

/** 行内 REFERENCES 子句 */
const REFERENCES_PATTERN =
  /REFERENCES\s+([A-Za-z_][A-Za-z0-9_]*)\s*\(\s*([A-Za-z_][A-Za-z0-9_]*)\s*\)\s*ON\s+DELETE\s+(CASCADE|RESTRICT|SET\s+NULL|SET\s+DEFAULT|NO\s+ACTION)/i

/** 表级约束（非列定义）的开头关键字 */
const TABLE_CONSTRAINT_KEYWORDS = ['PRIMARY KEY', 'FOREIGN KEY', 'UNIQUE', 'CHECK', 'CONSTRAINT']

/**
 * 按顶层逗号切分 CREATE TABLE 的列定义体。
 * @param {string} body 括号内的内容
 * @returns {string[]} 列定义片段
 */
function splitTopLevel(body) {
  const parts = []
  let depth = 0
  let current = ''
  let quote = null

  for (const char of body) {
    if (quote) {
      current += char
      if (char === quote) {
        quote = null
      }
      continue
    }
    if (char === "'" || char === '"') {
      quote = char
      current += char
      continue
    }
    if (char === '(') {
      depth += 1
      current += char
      continue
    }
    if (char === ')') {
      depth -= 1
      current += char
      continue
    }
    if (char === ',' && depth === 0) {
      parts.push(current)
      current = ''
      continue
    }
    current += char
  }

  if (current.trim() !== '') {
    parts.push(current)
  }

  return parts.map((part) => part.trim()).filter((part) => part !== '')
}

/**
 * 从 CREATE TABLE 语句解析列信息与外键。
 * @param {{ name: string, sql: string }} table 表定义
 * @returns {{ columns: Array<{ name: string, type: string }>, foreignKeys: Array<{ table: string, column: string, refTable: string, refColumn: string, onDelete: string }> }}
 */
export function parseTableDefinition(table) {
  const openIndex = table.sql.indexOf('(')
  const closeIndex = table.sql.lastIndexOf(')')
  if (openIndex < 0 || closeIndex <= openIndex) {
    throw new DatabaseError(`无法解析表 ${table.name} 的定义`, {
      code: ERROR_CODES.SCHEMA_MISMATCH,
      details: { table: table.name }
    })
  }

  const body = table.sql.slice(openIndex + 1, closeIndex)
  const columns = []
  const foreignKeys = []

  for (const fragment of splitTopLevel(body)) {
    const upper = fragment.toUpperCase()
    if (TABLE_CONSTRAINT_KEYWORDS.some((keyword) => upper.startsWith(keyword))) {
      continue
    }

    const match = COLUMN_TYPE_PATTERN.exec(fragment)
    if (!match) {
      throw new DatabaseError(`无法解析表 ${table.name} 的列定义：${fragment}`, {
        code: ERROR_CODES.SCHEMA_MISMATCH,
        details: { table: table.name, fragment }
      })
    }

    const columnName = match[1]
    columns.push({ name: columnName, type: match[2].toUpperCase() })

    const reference = REFERENCES_PATTERN.exec(fragment)
    if (reference) {
      foreignKeys.push({
        table: table.name,
        column: columnName,
        refTable: reference[1],
        refColumn: reference[2],
        onDelete: reference[3].replace(/\s+/g, ' ').toUpperCase()
      })
    }
  }

  return { columns, foreignKeys }
}

/**
 * Android 平台 SQLiteDatabase 自动创建的内置表。
 * 它不属于应用结构，统计表与判断结构时必须排除。
 * @type {string}
 */
export const ANDROID_INTERNAL_TABLE = 'android_metadata'

/**
 * 期望的表结构（由第三阶段 Schema 定义推导，不另写一份 SQL）。
 * @type {ReadonlyArray<{ name: string, columns: ReadonlyArray<{ name: string, type: string }> }>}
 */
export const EXPECTED_TABLES = Object.freeze(
  TABLE_DEFINITIONS.map((table) => {
    const parsed = parseTableDefinition(table)
    return Object.freeze({
      name: table.name,
      columns: Object.freeze(parsed.columns.map((column) => Object.freeze(column)))
    })
  })
)

/**
 * 期望的外键映射（12 条）。
 * @type {ReadonlyArray<{ table: string, column: string, refTable: string, refColumn: string, onDelete: string }>}
 */
export const EXPECTED_FOREIGN_KEYS = Object.freeze(
  TABLE_DEFINITIONS.flatMap((table) => {
    const parsed = parseTableDefinition(table)
    return parsed.foreignKeys.map((foreignKey) => Object.freeze(foreignKey))
  })
)

/** 期望的索引（18 条） */
export const EXPECTED_INDEXES = Object.freeze(
  INDEX_DEFINITIONS.map((index) =>
    Object.freeze({
      name: index.name,
      table: index.table,
      columns: Object.freeze([...index.columns]),
      unique: !!index.unique,
      where: index.where || null
    })
  )
)

/**
 * 读取数据库当前的结构状态。
 * @param {import('./database.js').Database} db 数据库实例
 * @returns {Promise<object>} 结构状态
 */
export async function collectSchemaState(db) {
  const userVersion = await db.getUserVersion()
  const foreignKeys = await db.foreignKeysEnabled()

  const tableRows = await db.all(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name"
  )
  // android_metadata 是 Android 平台 SQLiteDatabase 自动创建的内置表，
  // 不属于应用结构；若不排除，全新数据库会被误判成「版本 0 但已有表」。
  const tables = tableRows
    .map((row) => row.name)
    .filter((name) => name !== ANDROID_INTERNAL_TABLE)

  /** 每张表的列（名称 + 类型） */
  const columnsByTable = {}
  for (const table of tables) {
    const rows = await db.all(`PRAGMA table_info(${quoteIdentifier(table)})`)
    columnsByTable[table] = rows
      .slice()
      .sort((left, right) => left.cid - right.cid)
      .map((row) => ({ name: row.name, type: String(row.type || '').toUpperCase() }))
  }

  /** 索引 SQL 原文（用于检查部分索引的 WHERE 条件） */
  const indexSqlRows = await db.all(
    "SELECT name, sql FROM sqlite_master WHERE type = 'index' AND sql IS NOT NULL"
  )
  const indexSqlByName = new Map(indexSqlRows.map((row) => [row.name, String(row.sql || '')]))

  /** @type {Array<{ name: string, table: string, unique: boolean, columns: string[] }>} */
  const indexes = []
  for (const table of tables) {
    const indexList = await db.all(`PRAGMA index_list(${quoteIdentifier(table)})`)
    for (const indexRow of indexList) {
      const indexName = indexRow.name
      if (typeof indexName === 'string' && indexName.startsWith('sqlite_autoindex_')) {
        continue
      }
      const indexInfo = await db.all(`PRAGMA index_info(${quoteIdentifier(indexName)})`)
      indexes.push({
        name: indexName,
        table,
        unique: Number(indexRow.unique) === 1,
        columns: indexInfo
          .slice()
          .sort((left, right) => left.seqno - right.seqno)
          .map((row) => row.name),
        sql: indexSqlByName.get(indexName) || ''
      })
    }
  }

  /** @type {Array<{ table: string, column: string, refTable: string, refColumn: string, onDelete: string }>} */
  const foreignKeyList = []
  for (const table of tables) {
    const rows = await db.all(`PRAGMA foreign_key_list(${quoteIdentifier(table)})`)
    for (const row of rows) {
      foreignKeyList.push({
        table,
        column: row.from,
        refTable: row.table,
        refColumn: row.to,
        onDelete: String(row.on_delete || 'NO ACTION').replace(/\s+/g, ' ').toUpperCase()
      })
    }
  }

  const violations = await db.foreignKeyCheck()

  return {
    userVersion,
    foreignKeys,
    tables,
    columnsByTable,
    indexes,
    foreignKeyList,
    foreignKeyViolations: violations
  }
}

/**
 * 对比当前结构与期望结构。
 *
 * @param {object} state collectSchemaState 的返回值
 * @param {object} [options]
 * @param {number} [options.expectedVersion] 期望的 user_version
 * @param {boolean} [options.checkForeignKeys] 是否检查外键开启与完整性，默认 true
 * @returns {{ ok: boolean, problems: Array<{ code: string, message: string }> }} 检查结果
 */
export function diffSchemaState(state, { expectedVersion = null, checkForeignKeys = true } = {}) {
  /** @type {Array<{ code: string, message: string }>} */
  const problems = []

  if (expectedVersion !== null && state.userVersion !== expectedVersion) {
    problems.push({
      code: 'VERSION_MISMATCH',
      message: `user_version 期望 ${expectedVersion}，实际 ${state.userVersion}`
    })
  }

  const tableMap = new Map(state.tables.map((name) => [name, true]))

  for (const expectedTable of EXPECTED_TABLES) {
    if (!tableMap.has(expectedTable.name)) {
      problems.push({
        code: 'MISSING_TABLE',
        message: `缺少数据表：${expectedTable.name}`
      })
      continue
    }

    const actualColumns = state.columnsByTable ? state.columnsByTable[expectedTable.name] : null
    if (actualColumns) {
      const actualByName = new Map(actualColumns.map((column) => [column.name, column]))
      for (const column of expectedTable.columns) {
        const actual = actualByName.get(column.name)
        if (!actual) {
          problems.push({
            code: 'MISSING_COLUMN',
            message: `表 ${expectedTable.name} 缺少列：${column.name}`
          })
          continue
        }
        if (String(actual.type).toUpperCase() !== column.type) {
          problems.push({
            code: 'COLUMN_TYPE_MISMATCH',
            message: `表 ${expectedTable.name}.${column.name} 类型期望 ${column.type}，实际 ${actual.type}`
          })
        }
      }
    }
  }

  const indexMap = new Map(state.indexes.map((index) => [index.name, index]))
  for (const expectedIndex of EXPECTED_INDEXES) {
    const actual = indexMap.get(expectedIndex.name)
    if (!actual) {
      problems.push({
        code: 'MISSING_INDEX',
        message: `缺少索引：${expectedIndex.name}`
      })
      continue
    }
    if (actual.table !== expectedIndex.table) {
      problems.push({
        code: 'INDEX_MISMATCH',
        message: `索引 ${expectedIndex.name} 所在表期望 ${expectedIndex.table}，实际 ${actual.table}`
      })
    }
    if (actual.unique !== expectedIndex.unique) {
      problems.push({
        code: 'INDEX_MISMATCH',
        message: `索引 ${expectedIndex.name} 唯一性不符（期望 ${expectedIndex.unique}，实际 ${actual.unique}）`
      })
    }
    if (actual.columns.join(',') !== expectedIndex.columns.join(',')) {
      problems.push({
        code: 'INDEX_MISMATCH',
        message: `索引 ${expectedIndex.name} 列期望 (${expectedIndex.columns.join(', ')})，实际 (${actual.columns.join(', ')})`
      })
    }
    if (expectedIndex.where) {
      const normalizedSql = String(actual.sql || '').replace(/\s+/g, ' ').toUpperCase()
      const normalizedWhere = expectedIndex.where.replace(/\s+/g, ' ').toUpperCase()
      if (!normalizedSql.includes(normalizedWhere)) {
        problems.push({
          code: 'INDEX_MISMATCH',
          message: `索引 ${expectedIndex.name} 缺少部分索引条件：${expectedIndex.where}`
        })
      }
    }
  }

  if (checkForeignKeys) {
    if (state.foreignKeys !== 1) {
      problems.push({
        code: 'FOREIGN_KEYS_DISABLED',
        message: `PRAGMA foreign_keys 期望 1，实际 ${state.foreignKeys}`
      })
    }

    for (const expectedForeignKey of EXPECTED_FOREIGN_KEYS) {
      const actual = state.foreignKeyList.find(
        (item) =>
          item.table === expectedForeignKey.table &&
          item.column === expectedForeignKey.column &&
          item.refTable === expectedForeignKey.refTable &&
          item.refColumn === expectedForeignKey.refColumn
      )
      if (!actual) {
        problems.push({
          code: 'FOREIGN_KEY_MISSING',
          message: `缺少外键：${expectedForeignKey.table}.${expectedForeignKey.column} → ${expectedForeignKey.refTable}.${expectedForeignKey.refColumn}`
        })
        continue
      }
      if (actual.onDelete !== expectedForeignKey.onDelete) {
        problems.push({
          code: 'FOREIGN_KEY_MISMATCH',
          message: `外键 ${expectedForeignKey.table}.${expectedForeignKey.column} 的 ON DELETE 期望 ${expectedForeignKey.onDelete}，实际 ${actual.onDelete}`
        })
      }
    }

    if (state.foreignKeyViolations.length > 0) {
      problems.push({
        code: 'FOREIGN_KEY_VIOLATION',
        message: `PRAGMA foreign_key_check 发现 ${state.foreignKeyViolations.length} 条违规记录`
      })
    }
  }

  return { ok: problems.length === 0, problems }
}

/**
 * 校验数据库结构；不通过时抛出错误。
 *
 * @param {import('./database.js').Database} db 数据库实例
 * @param {object} [options]
 * @param {number} [options.expectedVersion] 期望的 user_version
 * @param {boolean} [options.checkForeignKeys] 是否检查外键，默认 true
 * @param {boolean} [options.quickCheck] 是否执行 PRAGMA quick_check，默认 false
 * @returns {Promise<object>} 结构状态（collectSchemaState 的结果）
 * @throws {DatabaseError} code = DB_SCHEMA_INCOMPLETE 或 DB_SCHEMA_MISMATCH
 */
export async function assertSchemaIntegrity(
  db,
  { expectedVersion = null, checkForeignKeys = true, quickCheck = false } = {}
) {
  const state = await collectSchemaState(db)

  if (quickCheck) {
    const result = await db.quickCheck()
    if (result !== 'ok') {
      throw new DatabaseError(`数据库文件完整性检查未通过：${result}`, {
        code: ERROR_CODES.SCHEMA_MISMATCH,
        details: { quickCheck: result }
      })
    }
  }

  const { ok, problems } = diffSchemaState(state, { expectedVersion, checkForeignKeys })
  if (!ok) {
    const structural = problems.some(
      (problem) => problem.code === 'MISSING_TABLE' || problem.code === 'MISSING_INDEX' || problem.code === 'MISSING_COLUMN'
    )
    const summary = problems
      .slice(0, 6)
      .map((problem) => problem.message)
      .join('；')
    const suffix = problems.length > 6 ? `；等共 ${problems.length} 项问题` : ''

    throw new DatabaseError(`数据库结构校验未通过：${summary}${suffix}`, {
      code: structural ? ERROR_CODES.SCHEMA_INCOMPLETE : ERROR_CODES.SCHEMA_MISMATCH,
      details: { problems, userVersion: state.userVersion }
    })
  }

  return state
}

/**
 * 给 SQL 标识符加双引号（表名、索引名来自本模块自身，仍做保守校验）。
 * @param {string} identifier 标识符
 * @returns {string} 加引号后的标识符
 */
function quoteIdentifier(identifier) {
  if (typeof identifier !== 'string' || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(identifier)) {
    throw new DatabaseError(`非法标识符：${String(identifier)}`, {
      code: ERROR_CODES.INVALID_ARGUMENT
    })
  }
  return `"${identifier}"`
}

export { TABLE_NAMES }
