/**
 * 统一数据库错误体系。
 *
 * 设计原则：
 * 1. 所有对外抛出的错误都是 DatabaseError 的子类，调用方可按类型区分。
 * 2. 底层 SQLite 原始错误一律通过 cause 保留，禁止吞掉。
 * 3. 错误码（code）用于细分同类错误（例如唯一约束、外键约束），
 *    便于页面层做不同提示，而不必解析错误文本。
 */

/** 错误码常量 */
export const ERROR_CODES = Object.freeze({
  /** 运行环境不支持（如 H5 端不存在 plus.sqlite） */
  UNSUPPORTED_ENV: 'DB_UNSUPPORTED_ENV',
  /** 打开数据库失败 */
  OPEN_FAILED: 'DB_OPEN_FAILED',
  /** 关闭数据库失败 */
  CLOSE_FAILED: 'DB_CLOSE_FAILED',
  /** 数据库未打开 */
  NOT_OPEN: 'DB_NOT_OPEN',
  /** SQL 执行失败 */
  EXECUTE_FAILED: 'DB_EXECUTE_FAILED',
  /** 查询失败 */
  QUERY_FAILED: 'DB_QUERY_FAILED',
  /** 事务操作失败 */
  TRANSACTION_FAILED: 'DB_TRANSACTION_FAILED',
  /** 事务状态不合法（重复开始、未开始就提交等） */
  TRANSACTION_STATE: 'DB_TRANSACTION_STATE',
  /** 参数校验失败 */
  VALIDATION_FAILED: 'DB_VALIDATION_FAILED',
  /** 迁移失败 */
  MIGRATION_FAILED: 'DB_MIGRATION_FAILED',
  /** 唯一约束冲突 */
  UNIQUE_CONSTRAINT: 'DB_UNIQUE_CONSTRAINT',
  /** 外键约束冲突 */
  FOREIGN_KEY_CONSTRAINT: 'DB_FOREIGN_KEY_CONSTRAINT',
  /** NOT NULL 约束冲突 */
  NOT_NULL_CONSTRAINT: 'DB_NOT_NULL_CONSTRAINT',
  /** CHECK 约束冲突 */
  CHECK_CONSTRAINT: 'DB_CHECK_CONSTRAINT',
  /** 其他约束冲突 */
  CONSTRAINT_FAILED: 'DB_CONSTRAINT_FAILED',
  /** 外键约束未能确认开启 */
  FOREIGN_KEYS_UNVERIFIED: 'DB_FOREIGN_KEYS_UNVERIFIED',
  /** 缺少安全随机数能力 */
  RANDOM_UNAVAILABLE: 'DB_SECURE_RANDOM_UNAVAILABLE',
  /** 非法参数 */
  INVALID_ARGUMENT: 'DB_INVALID_ARGUMENT',
  /** 数据库文件操作失败（复制、删除、列目录等） */
  FILE_OPERATION_FAILED: 'DB_FILE_OPERATION_FAILED',
  /** 升级前备份失败 */
  BACKUP_FAILED: 'DB_BACKUP_FAILED',
  /** 备份恢复失败 */
  RESTORE_FAILED: 'DB_RESTORE_FAILED',
  /** Schema 不完整（缺表、缺索引） */
  SCHEMA_INCOMPLETE: 'DB_SCHEMA_INCOMPLETE',
  /** Schema 与预期不一致（外键映射、版本等） */
  SCHEMA_MISMATCH: 'DB_SCHEMA_MISMATCH',
  /** 数据库版本高于当前 App 支持的版本 */
  VERSION_UNSUPPORTED: 'DB_VERSION_UNSUPPORTED',
  /** 记录不存在 */
  NOT_FOUND: 'DB_NOT_FOUND'
})

/**
 * 数据库基础错误。
 */
export class DatabaseError extends Error {
  /**
   * @param {string} message 面向开发者的清晰错误信息
   * @param {object} [options]
   * @param {string} [options.code] 错误码，见 ERROR_CODES
   * @param {*} [options.cause] 底层原始错误
   * @param {string|null} [options.sql] 出错的 SQL（如适用）
   * @param {object|null} [options.details] 附加诊断信息
   */
  constructor(message, { code = ERROR_CODES.EXECUTE_FAILED, cause = null, sql = null, details = null } = {}) {
    super(message)
    this.name = 'DatabaseError'
    this.code = code
    this.sql = sql
    this.details = details
    if (cause !== null && cause !== undefined) {
      this.cause = cause
    }
  }
}

/** 打开数据库失败（环境不支持、文件不可写、初始化 PRAGMA 失败等） */
export class DatabaseOpenError extends DatabaseError {
  constructor(message, options = {}) {
    super(message, { code: ERROR_CODES.OPEN_FAILED, ...options })
    this.name = 'DatabaseOpenError'
  }
}

/** SQL 执行失败（含约束冲突，具体类型见 cause 与 code） */
export class DatabaseExecuteError extends DatabaseError {
  constructor(message, options = {}) {
    super(message, { code: ERROR_CODES.EXECUTE_FAILED, ...options })
    this.name = 'DatabaseExecuteError'
  }
}

/** 事务操作失败或事务状态不合法 */
export class DatabaseTransactionError extends DatabaseError {
  constructor(message, options = {}) {
    super(message, { code: ERROR_CODES.TRANSACTION_STATE, ...options })
    this.name = 'DatabaseTransactionError'
  }
}

/** 入参校验失败（不会静默转换或补默认值） */
export class DatabaseValidationError extends DatabaseError {
  constructor(message, { field = null, ...options } = {}) {
    super(message, { code: ERROR_CODES.VALIDATION_FAILED, ...options })
    this.name = 'DatabaseValidationError'
    this.field = field
  }
}

/** 数据库迁移失败 */
export class DatabaseMigrationError extends DatabaseError {
  constructor(message, options = {}) {
    super(message, { code: ERROR_CODES.MIGRATION_FAILED, ...options })
    this.name = 'DatabaseMigrationError'
  }
}

/**
 * 将底层 SQLite 错误文本归类到具体约束错误码。
 * node:sqlite 与 plus.sqlite 的报错文本均包含 SQLite 标准约束描述。
 *
 * @param {*} error
 * @returns {string|null} 命中的错误码，未命中返回 null
 */
export function classifySqliteError(error) {
  const message = String(
    (error && (error.message || error.errstr || error.msg)) || error || ''
  ).toLowerCase()

  if (message.includes('unique constraint failed')) return ERROR_CODES.UNIQUE_CONSTRAINT
  if (message.includes('foreign key constraint failed')) return ERROR_CODES.FOREIGN_KEY_CONSTRAINT
  if (message.includes('not null constraint failed')) return ERROR_CODES.NOT_NULL_CONSTRAINT
  if (message.includes('check constraint failed')) return ERROR_CODES.CHECK_CONSTRAINT
  if (message.includes('constraint failed')) return ERROR_CODES.CONSTRAINT_FAILED
  return null
}

/**
 * 判断错误是否为约束冲突。
 * @param {*} error
 * @returns {boolean}
 */
export function isConstraintError(error) {
  return classifySqliteError(error) !== null
}

/**
 * 从任意底层错误提取可读文本。
 * @param {*} error
 * @returns {string}
 */
export function describeError(error) {
  if (!error) return '未知错误'
  if (typeof error === 'string') return error
  const parts = []
  if (typeof error.code !== 'undefined' && error.code !== null && typeof error.code !== 'number') {
    parts.push(`code=${error.code}`)
  }
  const message = error.message || error.errstr || error.msg
  if (message) parts.push(String(message))
  return parts.length > 0 ? parts.join(' ') : String(error)
}

/**
 * 将任意底层错误转换为统一的数据库错误。
 * 已经是 DatabaseError 的直接返回，避免重复包装丢失类型。
 *
 * @param {*} error 底层错误
 * @param {object} [options]
 * @param {string} [options.sql] 相关 SQL
 * @param {string} [options.code] 默认错误码
 * @param {Function} [options.ErrorClass] 需要使用的错误类型，默认 DatabaseExecuteError
 * @param {string} [options.prefix] 错误信息前缀
 * @returns {DatabaseError}
 */
export function toDatabaseError(
  error,
  { sql = null, code = null, ErrorClass = DatabaseExecuteError, prefix = '' } = {}
) {
  if (error instanceof DatabaseError) return error

  const constraintCode = classifySqliteError(error)
  const message = `${prefix}${describeError(error)}`
  return new ErrorClass(message, {
    code: code || constraintCode || ERROR_CODES.EXECUTE_FAILED,
    cause: error,
    sql
  })
}
