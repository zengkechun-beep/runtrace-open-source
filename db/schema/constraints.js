/**
 * Schema 约束片段。
 *
 * 本文件只负责生成 CHECK 约束片段与维护枚举取值，不涉及任何数据库连接。
 * 状态枚举取值来源：《跑迹 RunTrace：SQLite 数据库字段设计 V1.0》第八章，
 * 与第三阶段任务书第六节一致，禁止在表定义中另行硬编码状态字符串。
 */

/** 状态字段允许值（唯一来源） */
export const ENUMS = Object.freeze({
  event_status: Object.freeze(['upcoming', 'ongoing', 'completed', 'postponed', 'cancelled']),
  verification_status: Object.freeze(['official_confirmed', 'pending', 'possibly_outdated']),
  registration_status: Object.freeze(['not_started', 'open', 'closed', 'draw_pending', 'completed']),
  user_status: Object.freeze(['favorite', 'registered', 'selected', 'not_selected', 'completed']),
  source_type: Object.freeze(['manual', 'imported']),
  update_type: Object.freeze(['registration', 'route', 'schedule', 'announcement', 'other'])
})

const ENUM_VALUE_PATTERN = /^[a-z][a-z0-9_]*$/

/**
 * 断言枚举取值合法，防止把任意字符串拼入 SQL。
 * @param {string} column
 * @param {ReadonlyArray<string>} allowed
 */
function assertEnumValues(column, allowed) {
  if (!Array.isArray(allowed) || allowed.length === 0) {
    throw new Error(`枚举字段 ${column} 的允许值不能为空`)
  }
  for (const value of allowed) {
    if (typeof value !== 'string' || !ENUM_VALUE_PATTERN.test(value)) {
      throw new Error(`枚举字段 ${column} 含有非法取值：${String(value)}`)
    }
  }
}

/**
 * 枚举 CHECK 片段。
 * @param {string} column 列名
 * @param {ReadonlyArray<string>} allowed 允许值
 * @param {{ allowNull?: boolean }} [options] allowNull=true 时 NULL 视为合法
 *   （SQLite 的 CHECK 只在表达式为 false 时拒绝，NULL 结果本身会放行，
 *     因此这里显式写出 IS NULL 分支，让 SQL 意图清晰可见）
 * @returns {string}
 */
export function enumCheck(column, allowed, { allowNull = false } = {}) {
  assertEnumValues(column, allowed)
  const inClause = `${column} IN (${allowed.map((value) => `'${value}'`).join(', ')})`
  return allowNull ? `(${column} IS NULL OR ${inClause})` : inClause
}

/**
 * 布尔字段 CHECK 片段：只能是 0 或 1。
 * @param {string} column
 * @returns {string}
 */
export function booleanCheck(column) {
  return `${column} IN (0, 1)`
}

/**
 * 非负数值 CHECK 片段。
 * @param {string} column
 * @param {{ allowNull?: boolean }} [options]
 * @returns {string}
 */
export function nonNegativeCheck(column, { allowNull = true } = {}) {
  return allowNull ? `(${column} IS NULL OR ${column} >= 0)` : `${column} >= 0`
}

/**
 * 正数 CHECK 片段（用于名次一类“存在即必须大于 0”的字段）。
 * @param {string} column
 * @returns {string}
 */
export function positiveCheck(column) {
  return `(${column} IS NULL OR ${column} > 0)`
}

/**
 * 区间 CHECK 片段（经纬度等）。
 * @param {string} column
 * @param {number} min
 * @param {number} max
 * @returns {string}
 */
export function rangeCheck(column, min, max) {
  return `(${column} IS NULL OR (${column} >= ${min} AND ${column} <= ${max}))`
}

/**
 * 非空文本 CHECK 片段（拒绝纯空白字符串）。
 * @param {string} column
 * @returns {string}
 */
export function nonEmptyCheck(column) {
  return `length(trim(${column})) > 0`
}

export default { ENUMS, enumCheck, booleanCheck, nonNegativeCheck, positiveCheck, rangeCheck, nonEmptyCheck }
