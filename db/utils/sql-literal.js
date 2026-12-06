/**
 * SQL 字面量与占位符安全处理。
 *
 * 背景：uni-app App 端的 `plus.sqlite` 不提供标准参数绑定，
 * 只能把参数安全地转义成 SQL 字面量后执行。因此本模块必须：
 *
 * 1. 严格按类型转义：
 *    - 字符串：单引号包裹，内部单引号翻倍（SQLite 标准转义），内容原样保留；
 *    - 数字：只接受有限数值，拒绝 NaN / Infinity / 数字字符串；
 *    - 布尔：true → 1，false → 0；
 *    - null → NULL；
 *    - undefined、BigInt、对象、数组、函数、Symbol 等一律拒绝，绝不自动转字符串。
 * 2. 正确识别真正的 `?` 占位符，跳过：
 *    - 单引号字符串字面量
 *    - 双引号标识符
 *    - 反引号标识符
 *    - 方括号标识符
 *    - `--` 单行注释
 *    - 斜杠星号多行注释
 *    禁止使用简单的 `sql.replace(/\?/g, ...)`。
 * 3. 占位符与参数数量必须严格一致，否则抛出明确错误。
 * 4. 无法安全识别的 SQL 结构（未闭合字符串/注释等）必须报错，不能猜测替换。
 */

import { DatabaseValidationError } from './errors.js'

const SINGLE_QUOTE = "'"
const DOUBLE_QUOTE = '"'
const BACKTICK = '`'
const OPEN_BRACKET = '['
const CLOSE_BRACKET = ']'
const PLACEHOLDER = '?'

function isDigit(character) {
  return character >= '0' && character <= '9'
}

/**
 * 把字符串转义为 SQLite 字符串字面量。
 * SQLite 中单引号通过重复一次转义；反斜杠不是转义符，必须原样保留。
 */
function quoteString(value) {
  if (value.includes('\u0000')) {
    throw new DatabaseValidationError(
      'SQL 字符串参数不能包含 NUL 字符（\\u0000），请先清洗数据',
      { field: 'params' }
    )
  }
  return `${SINGLE_QUOTE}${value.replace(/'/g, "''")}${SINGLE_QUOTE}`
}

/**
 * 把单个参数转换为 SQL 字面量。
 *
 * @param {*} value
 * @returns {string}
 * @throws {DatabaseValidationError} 类型不受支持或数值非法
 */
export function toSqlLiteral(value) {
  if (value === null) return 'NULL'

  const type = typeof value

  if (type === 'string') return quoteString(value)

  if (type === 'boolean') return value ? '1' : '0'

  if (type === 'number') {
    if (!Number.isFinite(value)) {
      throw new DatabaseValidationError(
        `SQL 参数不接受非有限数值：${String(value)}（NaN / Infinity 必须先处理）`,
        { field: 'params' }
      )
    }
    if (Object.is(value, -0)) return '0'
    return String(value)
  }

  if (type === 'undefined') {
    throw new DatabaseValidationError('SQL 参数不接受 undefined，请使用 null 表示空值', {
      field: 'params'
    })
  }

  if (type === 'bigint') {
    throw new DatabaseValidationError(
      'SQL 参数不接受 BigInt，请转换为字符串或安全范围内的数字',
      { field: 'params' }
    )
  }

  if (type === 'object') {
    throw new DatabaseValidationError(
      'SQL 参数不接受对象/数组/Date，请先转换为字符串（JSON 字段请使用 stringifyJson）',
      { field: 'params' }
    )
  }

  throw new DatabaseValidationError(`SQL 参数类型不受支持：${type}`, { field: 'params' })
}

/**
 * 复制一段引号包裹的内容（含转义后的结束引号），返回下一个待处理位置。
 * SQLite 中 ``''``/`""`/````` 表示引号本身，不结束该段。
 */
function copyQuoted(sql, start, quote, chunks, label) {
  let index = start + 1
  chunks.push(sql[start])

  while (index < sql.length) {
    const character = sql[index]
    chunks.push(character)

    if (character === quote) {
      if (sql[index + 1] === quote) {
        chunks.push(sql[index + 1])
        index += 2
        continue
      }
      return index + 1
    }
    index += 1
  }

  throw new DatabaseValidationError(`${label}未闭合，无法安全解析 SQL`, { field: 'sql' })
}

/** 复制方括号标识符（SQLite 方括号内不支持转义，遇到 ] 即结束） */
function copyBracket(sql, start, chunks) {
  const end = sql.indexOf(CLOSE_BRACKET, start + 1)
  if (end === -1) {
    throw new DatabaseValidationError('方括号标识符未闭合，无法安全解析 SQL', { field: 'sql' })
  }
  chunks.push(sql.slice(start, end + 1))
  return end + 1
}

/** 复制单行注释（到行尾，包含换行符） */
function copyLineComment(sql, start, chunks) {
  const end = sql.indexOf('\n', start + 2)
  if (end === -1) {
    chunks.push(sql.slice(start))
    return sql.length
  }
  chunks.push(sql.slice(start, end + 1))
  return end + 1
}

/** 复制多行注释（遇到注释结束标记即停止） */
function copyBlockComment(sql, start, chunks) {
  const end = sql.indexOf('*/', start + 2)
  if (end === -1) {
    throw new DatabaseValidationError('多行注释未闭合，无法安全解析 SQL', { field: 'sql' })
  }
  chunks.push(sql.slice(start, end + 2))
  return end + 2
}

/**
 * 用参数替换 SQL 中真正的 `?` 占位符，返回可直接执行的 SQL 字符串。
 *
 * @param {string} sql 含 `?` 占位符的 SQL
 * @param {Array<*>} [params] 与占位符一一对应的参数
 * @returns {string} 已安全转义的 SQL
 * @throws {DatabaseValidationError} SQL 非法、结构无法识别、占位符与参数数量不匹配、参数类型不支持
 */
export function bindSql(sql, params = []) {
  if (typeof sql !== 'string') {
    throw new DatabaseValidationError('SQL 语句必须是字符串', { field: 'sql' })
  }
  if (sql.trim() === '') {
    throw new DatabaseValidationError('SQL 语句不能为空', { field: 'sql' })
  }
  if (!Array.isArray(params)) {
    throw new DatabaseValidationError('SQL 参数必须是数组', { field: 'params' })
  }

  const chunks = []
  let index = 0
  let used = 0

  while (index < sql.length) {
    const character = sql[index]

    if (character === SINGLE_QUOTE) {
      index = copyQuoted(sql, index, SINGLE_QUOTE, chunks, '单引号字符串')
      continue
    }

    if (character === DOUBLE_QUOTE) {
      index = copyQuoted(sql, index, DOUBLE_QUOTE, chunks, '双引号标识符')
      continue
    }

    if (character === BACKTICK) {
      index = copyQuoted(sql, index, BACKTICK, chunks, '反引号标识符')
      continue
    }

    if (character === OPEN_BRACKET) {
      index = copyBracket(sql, index, chunks)
      continue
    }

    if (character === '-' && sql[index + 1] === '-') {
      index = copyLineComment(sql, index, chunks)
      continue
    }

    if (character === '/' && sql[index + 1] === '*') {
      index = copyBlockComment(sql, index, chunks)
      continue
    }

    if (character === PLACEHOLDER) {
      if (isDigit(sql[index + 1])) {
        throw new DatabaseValidationError(
          '不支持 ?NNN 形式的带编号占位符，请统一使用纯 ? 占位符',
          { field: 'sql' }
        )
      }
      if (used >= params.length) {
        throw new DatabaseValidationError(
          `SQL 占位符数量（${used + 1}）多于参数数量（${params.length}），第 ${
            used + 1
          } 个占位符没有对应参数`,
          { field: 'params' }
        )
      }
      chunks.push(toSqlLiteral(params[used]))
      used += 1
      index += 1
      continue
    }

    chunks.push(character)
    index += 1
  }

  if (used !== params.length) {
    throw new DatabaseValidationError(
      `SQL 参数数量（${params.length}）多于占位符数量（${used}），多余参数会掩盖 SQL 错误`,
      { field: 'params' }
    )
  }

  return chunks.join('')
}
