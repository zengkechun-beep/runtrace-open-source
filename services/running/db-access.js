/**
 * 页面访问数据库的统一入口。
 *
 * 页面不创建连接、不直接调用驱动：启动器就绪后通过这里拿 Repository 集合。
 */

import { getRepositories, getBootstrapState, subscribeBootstrapState } from '../../db/index.js'

/**
 * 等待数据库就绪并返回 Repository 集合。
 * @param {object} [options]
 * @param {number} [options.timeoutMs] 等待超时（毫秒）
 * @returns {Promise<object>} Repository 集合
 */
export async function ensureRepositories({ timeoutMs = 8000 } = {}) {
  const state = getBootstrapState()
  if (state.status === 'ready') {
    return getRepositories()
  }
  if (state.status === 'failed' && state.error) {
    throw state.error
  }

  return new Promise((resolve, reject) => {
    let settled = false

    const finish = (handler, value) => {
      if (settled) {
        return
      }
      settled = true
      clearTimeout(timer)
      if (typeof unsubscribe === 'function') {
        unsubscribe()
      }
      handler(value)
    }

    const timer = setTimeout(() => {
      finish(reject, new Error('本地数据库尚未就绪，请返回首页稍后重试'))
    }, timeoutMs)

    const unsubscribe = subscribeBootstrapState((next) => {
      if (next.status === 'ready') {
        Promise.resolve(getRepositories()).then(
          (repositories) => finish(resolve, repositories),
          (error) => finish(reject, error)
        )
        return
      }
      if (next.status === 'failed') {
        finish(reject, next.error || new Error('本地数据库启动失败'))
      }
    })
  })
}

/**
 * 把错误转换为可展示的文本。
 * @param {*} error 错误
 * @param {string} [fallback] 兜底文案
 * @returns {string} 文本
 */
export function describePageError(error, fallback = '操作失败，请稍后重试') {
  if (!error) {
    return fallback
  }
  if (typeof error === 'string') {
    return error
  }
  if (error.message) {
    return String(error.message)
  }
  return fallback
}
