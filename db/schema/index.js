/**
 * Schema 统一出口。
 *
 * 只负责“给出建表 / 建索引的 SQL 语句数组”，不打开数据库、不执行语句、
 * 不引用 plus.sqlite。执行时机由第四阶段的初始化与迁移模块决定。
 *
 * 关键约束（第三阶段任务书）：
 * - 每条 CREATE TABLE / CREATE INDEX 都是独立语句，绝不拼成一个字符串；
 * - 语句按外键依赖顺序返回（父表先于子表）；
 * - 语句不带结尾分号，避免 Android 端把多语句当成一条执行。
 */

import { TABLE_DEFINITIONS, TABLE_NAMES } from './tables.js'
import { INDEX_DEFINITIONS, INDEX_NAMES, assertNoDuplicateIndexes } from './indexes.js'
import { ENUMS } from './constraints.js'

/** 第一阶段（V1.0）应有的表数量 */
export const EXPECTED_TABLE_COUNT = 12

function assertSingleStatement(sql, label) {
  if (typeof sql !== 'string' || sql.trim() === '') {
    throw new Error(`${label} 的 SQL 不能为空`)
  }
  if (sql.includes(';')) {
    throw new Error(`${label} 的 SQL 含分号，可能存在多语句拼接：${sql}`)
  }
}

/**
 * 返回建表语句（12 条，独立语句，父表在前）。
 * @returns {string[]}
 */
export function getTableStatements() {
  const statements = TABLE_DEFINITIONS.map((table) => {
    assertSingleStatement(table.sql, `表 ${table.name}`)
    return table.sql
  })
  if (statements.length !== EXPECTED_TABLE_COUNT) {
    throw new Error(`建表语句数量应为 ${EXPECTED_TABLE_COUNT}，实际 ${statements.length}`)
  }
  return statements
}

/**
 * 返回建索引语句（独立语句）。
 * @returns {string[]}
 */
export function getIndexStatements() {
  assertNoDuplicateIndexes()
  return INDEX_DEFINITIONS.map((index) => {
    assertSingleStatement(index.sql, `索引 ${index.name}`)
    return index.sql
  })
}

/**
 * 返回完整 Schema 语句：先建表，再建索引。
 * @returns {string[]}
 */
export function getSchemaStatements() {
  return [...getTableStatements(), ...getIndexStatements()]
}

/** Schema 概览，便于测试与诊断日志使用 */
export const SCHEMA_SUMMARY = Object.freeze({
  tableCount: TABLE_DEFINITIONS.length,
  indexCount: INDEX_DEFINITIONS.length,
  uniqueIndexCount: INDEX_DEFINITIONS.filter((index) => index.unique).length,
  tableNames: TABLE_NAMES,
  indexNames: INDEX_NAMES,
  enums: ENUMS
})

export { TABLE_DEFINITIONS, TABLE_NAMES, INDEX_DEFINITIONS, INDEX_NAMES, ENUMS }
export default SCHEMA_SUMMARY
