/**
 * 本地通知发送器。
 *
 * 只做一件事：把一条提醒变成系统通知栏里的一条本地通知。
 * 没有 plus 环境（H5 / 小程序 / 单测）时返回 false，由调用方决定是否算失败。
 */

/**
 * 当前环境能否发本地通知。
 * @returns {boolean}
 */
export function isNotificationSupported() {
  return typeof plus !== 'undefined' && !!plus.push && typeof plus.push.createMessage === 'function'
}

/**
 * 发送一条本地通知。
 *
 * @param {object} reminder 提醒对象（用 title / body / key）
 * @returns {boolean} 是否已交给系统
 */
export function sendLocalNotification(reminder) {
  if (!reminder || !isNotificationSupported()) {
    return false
  }
  const title = reminder.title || '跑迹提醒'
  const body = reminder.body || title
  try {
    plus.push.createMessage(body, JSON.stringify({ key: reminder.key, rule: reminder.rule }), {
      title,
      cover: false
    })
    return true
  } catch (error) {
    // 通知失败不应影响 App 启动，把错误吞掉交给调用方统计
    return false
  }
}
