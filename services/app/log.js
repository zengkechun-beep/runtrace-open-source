/**
 * 发布日志分级（第十八阶段发布准备）。
 *
 * 背景：调试期用 console.log 打印启动、数据库初始化等过程信息，方便排查；
 * 这些信息不含个人数据，但不应出现在正式包的控制台里。
 *
 * 约定：
 * - debugLog 只在非 production 构建输出（HBuilderX 发行编译会注入
 *   process.env.NODE_ENV === 'production'）。
 * - warnLog / errorLog 始终输出：它们是异常路径的诊断信息，
 *   不含个人资料、成绩、照片路径等内容，保留便于用户反馈问题。
 */
function isProduction() {
  return typeof process !== 'undefined' && process.env && process.env.NODE_ENV === 'production'
}

export function debugLog(...args) {
  if (isProduction()) {
    return
  }
  console.log(...args)
}

export function warnLog(...args) {
  console.warn(...args)
}

export function errorLog(...args) {
  console.error(...args)
}
