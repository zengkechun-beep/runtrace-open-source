/**
 * 赛事数据同步服务：把服务端公共赛事资料写入本地 SQLite。
 *
 * 安全边界（必须保持）：
 * - 只写 `events` 与 `race_categories`；
 * - 绝不触碰 `user_events` / `race_records` / `albums` / `photos` / `certificates` /
 *   `medals` / `user_profile`；
 * - 服务端删除赛事 → 本地软删除该赛事（deleted_at），用户收藏 / 参赛状态 / 成绩记录仍保留；
 * - 服务端删除项目 → 被用户数据引用时软删除项目（V2 的 deleted_at），
 *   否则才物理删除；用户数据永远不会因同步失去项目关联；
 * - **整批同步是一个 SQLite 事务**：先取完全部分页数据，再在同一个事务里写入
 *   赛事 / 项目 / 删除通知 / 同步游标，任何一步失败都整体回滚，
 *   不会出现「数据已写入但游标没推进」或「只同步了一半」的状态。
 *
 * 全量校准（full）：
 * 增量同步只拉「游标之后」的行，一旦本地游标超前于本地真实拥有的数据
 * （恢复备份、换库、换手机、同步中途失败后清库），落在游标之前的历史行
 * 就再也拉不下来，而且服务端无从发现。`full: true` 会把起点退回 0 重新拉
 * 一遍全量（upsert 幂等，不会产生重复），用少量流量换取数据完整性。
 */

import { nowIso } from '../../db/utils/time.js'
import { mapSyncPage } from './sync-mapper.js'
import { loadSyncState, saveLastSyncedAt, saveSyncCursor } from './sync-state.js'

export const DEFAULT_SYNC_PAGE_SIZE = 50
export const DEFAULT_MAX_PAGES = 40

export class SyncServiceError extends Error {
  constructor(message, { code = 'SYNC_FAILED', cause = null, summary = null } = {}) {
    super(message)
    this.name = 'SyncServiceError'
    this.code = code
    this.cause = cause
    this.summary = summary
  }
}

export function emptySummary() {
  return {
    pages: 0,
    fetched: 0,
    createdEvents: 0,
    updatedEvents: 0,
    deletedEvents: 0,
    createdCategories: 0,
    updatedCategories: 0,
    restoredCategories: 0,
    removedCategories: 0,
    softDeletedCategories: 0
  }
}

/**
 * 把服务端返回的游标数字规整成"有效整数或 NaN"。
 *
 * 注意 `Number(null) === 0`：服务端在没有新数据时返回 `next_updated_since: null`，
 * 如果不先判空就会把游标写回 0，下一次同步退化成全量重拉（虽然幂等，但白跑一遍网络与写入）。
 */
function cursorVersion(value) {
  if (value === null || value === undefined || value === '') return Number.NaN
  const version = Number(value)
  return Number.isFinite(version) && version >= 0 ? Math.trunc(version) : Number.NaN
}

async function findEventByServerId(repositories, eventId) {
  const byId = await repositories.events.findById(eventId)
  if (byId) return byId
  const matched = await repositories.events.findAll({
    where: { server_id: eventId },
    orderBy: [['created_at', 'ASC']],
    limit: 1,
    includeDeleted: true
  })
  return matched.length ? matched[0] : null
}

export async function upsertEvent(repositories, row, deleted, summary) {
  const existing = await findEventByServerId(repositories, row.id)
  if (deleted) {
    if (!existing) return
    if (!existing.deleted_at) {
      await repositories.events.softDeleteEvent(existing.id)
      summary.deletedEvents += 1
    }
    return
  }
  if (!existing) {
    await repositories.events.createEvent(row)
    summary.createdEvents += 1
    return
  }
  const changes = { ...row }
  // id / server_id 是幂等键，不参与更新
  delete changes.id
  delete changes.server_id
  await repositories.events.updateEvent(existing.id, changes)
  summary.updatedEvents += 1
}

/**
 * 同步一场赛事的项目列表。
 *
 * - 服务端返回的项目：不存在则新建，已存在则更新；本地被软删除过的项目先恢复再更新。
 * - 本地多余的项目：走 `removeOrSoftDeleteCategory()`，
 *   被 user_events / race_records 引用时只软删除，绝不物理删除用户仍在使用的项目。
 */
export async function syncCategories(repositories, eventId, rows, summary) {
  // 必须包含已软删除的项目：否则服务端把项目重新加回来时会撞主键冲突
  const existing = await repositories.raceCategories.findAll({
    where: { event_id: eventId },
    includeDeleted: true,
    limit: 200
  })
  const existingById = new Map(existing.map((item) => [item.id, item]))
  const keepIds = new Set()

  for (const row of rows) {
    keepIds.add(row.id)
    const current = existingById.get(row.id)
    const changes = { ...row }
    delete changes.id
    delete changes.event_id

    if (!current) {
      await repositories.raceCategories.createCategory(row)
      summary.createdCategories += 1
      continue
    }
    if (current.deleted_at) {
      await repositories.raceCategories.restoreCategory(current.id)
      await repositories.raceCategories.updateCategory(current.id, changes)
      summary.restoredCategories += 1
      summary.updatedCategories += 1
      continue
    }
    await repositories.raceCategories.updateCategory(current.id, changes)
    summary.updatedCategories += 1
  }

  for (const item of existing) {
    if (keepIds.has(item.id)) continue
    if (item.deleted_at) continue
    const result = await repositories.raceCategories.removeOrSoftDeleteCategory(item.id)
    summary.removedCategories += 1
    if (result.action === 'soft_deleted') summary.softDeletedCategories += 1
  }
}

/**
 * 拉取全部待同步分页（只做网络请求，不写数据库）。
 *
 * @returns {Promise<{ entries: Array<object>, pages: number, fetched: number, updatedSince: number, updatedAfterId: string|null }>}
 */
async function fetchAllPages({ api, pageSize, maxPages, onProgress, startUpdatedSince = 0, startUpdatedAfterId = null }) {
  const entries = []
  let pages = 0
  let hasMore = true
  let updatedSince = Number.isFinite(startUpdatedSince) ? Math.trunc(startUpdatedSince) : 0
  let updatedAfterId = startUpdatedAfterId || null

  while (hasMore) {
    if (pages >= maxPages) {
      throw new SyncServiceError(`单次同步最多 ${maxPages} 页，请稍后重试`, {
        code: 'SYNC_TOO_MANY_PAGES'
      })
    }
    const payload = await api.fetchEventPage({ updatedSince, updatedAfterId, pageSize })
    pages += 1
    const mapped = mapSyncPage(payload, { syncedAt: nowIso() })
    entries.push(...mapped)

    hasMore = Boolean(payload.has_more)
    const nextSince = cursorVersion(payload.next_updated_since)
    const nextAfterId = payload.next_updated_after_id || null
    if (hasMore) {
      if (!Number.isFinite(nextSince) || (nextSince === updatedSince && !nextAfterId)) {
        throw new SyncServiceError('同步游标非法，已停止以免重复拉取', { code: 'SYNC_INVALID_CURSOR' })
      }
      updatedSince = nextSince
      updatedAfterId = nextAfterId
      if (onProgress) onProgress({ page: pages, fetched: entries.length })
    } else if (Number.isFinite(nextSince)) {
      updatedSince = nextSince
      updatedAfterId = nextAfterId
    }
  }

  return { entries, pages, fetched: entries.length, updatedSince, updatedAfterId }
}

/**
 * 执行一次同步（默认增量；`full: true` 时从游标 0 全量重拉）。
 *
 * @param {{
 *   repositories: object,
 *   api: object,
 *   pageSize?: number,
 *   maxPages?: number,
 *   onProgress?: (info: { page: number, fetched: number }) => void,
 *   full?: boolean
 * }} options
 * @returns {Promise<object>} 同步摘要
 */
export async function syncEvents({
  repositories,
  api,
  pageSize = DEFAULT_SYNC_PAGE_SIZE,
  maxPages = DEFAULT_MAX_PAGES,
  onProgress = null,
  full = false
}) {
  const startedAt = nowIso()
  const summary = emptySummary()
  const state = await loadSyncState(repositories)
  const startUpdatedSince = full ? 0 : state.updatedSince
  const startUpdatedAfterId = full ? null : state.updatedAfterId

  try {
    // 1) 先取完全部分页数据：网络失败时数据库一个字节都没动
    const collected = await fetchAllPages({
      api,
      pageSize,
      maxPages,
      onProgress,
      startUpdatedSince,
      startUpdatedAfterId
    })

    summary.pages = collected.pages
    summary.fetched = collected.fetched

    // 2) 整批写入放在同一个事务里：赛事 / 项目 / 删除通知 / 游标 / 最后同步时间
    await repositories.events.db.transaction(async () => {
      for (const entry of collected.entries) {
        await upsertEvent(repositories, entry.event, entry.deleted, summary)
        if (!entry.deleted) {
          await syncCategories(repositories, entry.event.id, entry.categories, summary)
        }
      }
      await saveSyncCursor(repositories, {
        updatedSince: collected.updatedSince,
        updatedAfterId: collected.updatedAfterId
      })
      await saveLastSyncedAt(repositories, startedAt)
    })

    return {
      ...summary,
      startedAt,
      lastSyncedAt: startedAt,
      full,
      updatedSince: collected.updatedSince,
      updatedAfterId: collected.updatedAfterId,
      previousUpdatedSince: state.updatedSince
    }
  } catch (error) {
    throw new SyncServiceError(error && error.message ? error.message : '同步失败，请稍后重试', {
      code: (error && error.code) || 'SYNC_FAILED',
      cause: error,
      summary
    })
  }
}
