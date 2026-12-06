/**
 * 赛历导出：读取「我的报名/计划 + 收藏」，生成 .ics，并尽量交给系统日历打开。
 *
 * 平台差异都收在这里：App 端写文件后用系统打开，其他端退化为复制到剪贴板。
 */

import { buildCalendar } from './ics.js'
import { PROFILE_LIST_LIMIT } from '../profile/event-list-service.js'

/** 导出的文件名（落在 App 的 _doc 目录） */
export const CALENDAR_FILE_NAME = 'runtrace-calendar.ics'

/**
 * 取用户关心的赛事与项目。
 * @param {object} repositories
 * @param {number} [limit]
 * @returns {Promise<{events:Array<object>, categories:Array<object>}>}
 */
export async function collectCalendarData(repositories, limit = PROFILE_LIST_LIMIT) {
  const relations = [
    ...(await repositories.userEvents.listPlans({ limit })),
    ...(await repositories.userEvents.findByStatus('favorite', { limit }))
  ]
  const eventIds = [...new Set(relations.map((relation) => relation.event_id).filter(Boolean))]
  if (eventIds.length === 0) {
    return { events: [], categories: [] }
  }
  const [events, categories] = await Promise.all([
    repositories.events.findAll({ where: { id: eventIds }, limit: 1000 }),
    repositories.raceCategories.findByEvents(eventIds)
  ])
  return { events, categories }
}

/**
 * 生成用户赛历文本。
 * @param {object} params
 * @param {object} params.repositories
 * @param {Date} [params.now]
 * @returns {Promise<{text:string, eventCount:number}>}
 */
export async function buildUserCalendar({ repositories, now = new Date() } = {}) {
  const { events, categories } = await collectCalendarData(repositories)
  const text = buildCalendar({ events, categories, now })
  const eventCount = events.filter((event) => event && !event.deleted_at && event.start_date).length
  return { text, eventCount }
}

/** 是否有 App 端的文件能力 */
function hasPlusIo() {
  return typeof plus !== 'undefined' && !!plus.io && typeof plus.io.resolveLocalFileSystemURL === 'function'
}

/**
 * 把文本写入 `_doc/<fileName>`。
 * @param {string} text
 * @param {string} [fileName]
 * @returns {Promise<string>} 文件路径
 */
function writeToDocuments(text, fileName = CALENDAR_FILE_NAME) {
  return new Promise((resolve, reject) => {
    plus.io.resolveLocalFileSystemURL(
      '_doc/',
      (rootEntry) => {
        rootEntry.getFile(
          fileName,
          { create: true },
          (fileEntry) => {
            fileEntry.createWriter(
              (writer) => {
                writer.onwrite = () => resolve(fileEntry.fullPath || `_doc/${fileName}`)
                writer.onerror = (error) => reject(new Error(`写入日历失败：${error && error.message}`))
                writer.write(text)
              },
              (error) => reject(new Error(`打开日历文件失败：${error && error.message}`))
            )
          },
          (error) => reject(new Error(`创建日历文件失败：${error && error.message}`))
        )
      },
      (error) => reject(new Error(`定位文档目录失败：${error && error.message}`))
    )
  })
}

/**
 * 导出赛历：App 端写文件并交给系统，其他端复制到剪贴板。
 *
 * @param {object} params
 * @param {object} params.repositories
 * @param {Date} [params.now]
 * @returns {Promise<{mode:'file'|'clipboard', path?:string, copied?:boolean, eventCount:number}>}
 */
export async function exportCalendar({ repositories, now = new Date() } = {}) {
  const { text, eventCount } = await buildUserCalendar({ repositories, now })
  if (eventCount === 0) {
    return { mode: 'clipboard', copied: false, eventCount: 0 }
  }

  if (hasPlusIo()) {
    const path = await writeToDocuments(text)
    try {
      plus.runtime.openFile(path)
    } catch (error) {
      // 没有能打开 .ics 的应用时，文件已经写好，用户可手动从文件管理器导入
    }
    return { mode: 'file', path, eventCount }
  }

  await new Promise((resolve, reject) => {
    uni.setClipboardData({
      data: text,
      success: () => resolve(),
      fail: (error) => reject(new Error(`复制日历失败：${error && error.errMsg}`))
    })
  })
  return { mode: 'clipboard', copied: true, eventCount }
}
