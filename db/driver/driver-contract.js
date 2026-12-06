/**
 * 数据库驱动统一接口契约。
 *
 * 生产驱动：db/driver/plus-sqlite-driver.js（uni-app App 端 plus.sqlite）
 * 测试驱动：tests/support/node-sqlite-driver.js（Node.js 内置 node:sqlite）
 *
 * 两个驱动必须实现完全相同的接口，Repository 层只依赖本契约，
 * 不得直接调用 plus.sqlite 或 node:sqlite。
 *
 * ── 接口定义 ────────────────────────────────────────────────────────────────
 * 所有方法均为 async（返回 Promise）。
 *
 * open(): Promise<void>
 *   打开数据库并完成连接级初始化（开启外键约束）。
 *   重复调用必须安全（已打开则直接返回）。
 *   失败：DatabaseOpenError。
 *
 * close(): Promise<void>
 *   关闭数据库。若存在未结束的事务，先回滚再关闭。重复调用必须安全。
 *   失败：DatabaseError（code = DB_CLOSE_FAILED）。
 *
 * isOpen(): Promise<boolean>
 *   返回连接是否处于打开状态。不抛错（内部异常按未打开处理）。
 *
 * execute(sql: string, params?: Array): Promise<{ changes: number }>
 *   执行单条写语句（INSERT / UPDATE / DELETE / DDL）。
 *   参数一律按 ? 占位符顺序绑定；plus 驱动内部使用 bindSql 安全转义。
 *   changes 表示受影响行数；DDL 与 PRAGMA 语句的 changes 无业务意义（可能为 0）。
 *   失败：DatabaseExecuteError（code 细分为唯一约束 / 外键 / NOT NULL / CHECK 等）。
 *
 * select(sql: string, params?: Array): Promise<Array<object>>
 *   执行查询，始终返回对象数组（无结果返回空数组）。
 *   失败：DatabaseExecuteError（code = DB_QUERY_FAILED）。
 *
 * beginTransaction(): Promise<void>
 *   开启事务。不支持嵌套；已有事务时失败。
 *   失败：DatabaseTransactionError（code = DB_TRANSACTION_STATE）。
 *
 * commit(): Promise<void>
 *   提交事务。没有进行中的事务时失败；提交失败时尝试回滚，绝不假装成功。
 *   失败：DatabaseTransactionError。
 *
 * rollback(): Promise<void>
 *   回滚事务。没有进行中的事务时失败。
 *   失败：DatabaseTransactionError。
 *
 * ── 扩展方法（便于上层实现批量执行与迁移） ──────────────────────────────────
 * executeMany(statements: Array<string|{sql: string, params?: Array}>): Promise<void>
 *   按顺序逐条执行。禁止把多条 SQL 用分号拼接后交给驱动（Android 端不支持）。
 *   失败：DatabaseExecuteError。
 *
 * ── 文件操作（备份与恢复使用，禁止在 init / backup 中绕过驱动直接操作 fs 或 plus.io） ──
 * ensureDir(path: string): Promise<void>
 *   递归创建目录；已存在时必须是 no-op。
 *
 * fileExists(path: string): Promise<boolean>
 *   判断文件或目录是否存在，不抛错。
 *
 * fileStat(path: string): Promise<{ exists: boolean, size: number, isDirectory: boolean }>
 *   读取文件状态；不存在时返回 { exists: false, size: 0, isDirectory: false }。
 *
 * copyFile(source: string, target: string): Promise<void>
 *   复制文件，目标已存在时覆盖；目标父目录不存在时应自动创建。
 *   失败：DatabaseError（code = DB_FILE_OPERATION_FAILED）。
 *
 * deleteFile(path: string): Promise<void>
 *   删除文件；文件不存在时必须是 no-op。
 *   失败：DatabaseError（code = DB_FILE_OPERATION_FAILED）。
 *
 * listDir(path: string): Promise<Array<{ name: string, path: string, size: number, isDirectory: boolean }>>
 *   列出目录内容；目录不存在时返回空数组。
 */

import { DatabaseValidationError } from '../utils/errors.js'

/** 驱动必须具备的方法名 */
export const DRIVER_INTERFACE = Object.freeze([
  'open',
  'close',
  'isOpen',
  'execute',
  'select',
  'beginTransaction',
  'commit',
  'rollback',
  'executeMany',
  'ensureDir',
  'fileExists',
  'fileStat',
  'copyFile',
  'deleteFile',
  'listDir'
])

/** 驱动必须具备的文件操作方法名（备份与恢复依赖） */
export const DRIVER_FILE_INTERFACE = Object.freeze([
  'ensureDir',
  'fileExists',
  'fileStat',
  'copyFile',
  'deleteFile',
  'listDir'
])

/**
 * 断言对象实现了完整的驱动接口。
 * @param {*} driver
 * @param {string} [driverName] 用于错误信息
 * @returns {object} 原对象
 * @throws {DatabaseValidationError} 缺少方法
 */
export function assertDriverInterface(driver, driverName = 'driver') {
  if (!driver || typeof driver !== 'object') {
    throw new DatabaseValidationError(`${driverName} 必须是驱动对象`, { field: 'driver' })
  }

  const missing = DRIVER_INTERFACE.filter((method) => typeof driver[method] !== 'function')
  if (missing.length > 0) {
    throw new DatabaseValidationError(
      `${driverName} 未实现驱动接口方法：${missing.join('、')}`,
      { field: 'driver' }
    )
  }
  return driver
}

/**
 * 判断对象是否实现了完整驱动接口（不抛错）。
 * @param {*} driver
 * @returns {boolean}
 */
export function isDriverInterface(driver) {
  return (
    !!driver &&
    typeof driver === 'object' &&
    DRIVER_INTERFACE.every((method) => typeof driver[method] === 'function')
  )
}
