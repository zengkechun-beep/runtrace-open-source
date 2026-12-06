/**
 * 离线数据快照：电脑不在线时，用一份带版本号的全量快照更新本地赛事资料。
 *
 * 设计要点：
 * - 快照是「全量」而不是增量：包含全部赛事（含墓碑），因此可以整体校正本地数据；
 * - 版本号沿用 sync_version：快照版本比本地游标旧时直接拒绝，避免把新数据写回旧版本；
 * - 写入复用同步的 upsert / 项目同步逻辑，整批仍是一个 SQLite 事务；
 * - 快照里没有、本地却存在的服务端赛事（is_custom = 0）视为已删除，走软删除，
 *   用户收藏 / 参赛记录 / 成绩仍然保留。
 */

import { nowIso } from '../../db/utils/time.js'
import { mapSyncPage } from './sync-mapper.js'
import { loadSyncState, saveLastSyncedAt, saveSyncCursor } from './sync-state.js'
import { SyncServiceError, emptySummary, syncCategories, upsertEvent } from './sync-service.js'

/** app_settings 里保存快照地址的键（与 sync.api_base 并列）。 */
export const SNAPSHOT_URL_KEY = 'sync.snapshot_url'

export const SNAPSHOT_ERROR_CODES = {
  INVALID: 'SNAPSHOT_INVALID',
  STALE: 'SNAPSHOT_STALE',
  EMPTY: 'SNAPSHOT_EMPTY'
}

/**
 * 校验快照结构，返回规范化后的 { version, generatedAt, items }。
 */
export function parseSnapshot(payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new SyncServiceError('快照内容为空或格式不正确', { code: SNAPSHOT_ERROR_CODES.INVALID })
  }
  const version = Number(payload.version)
  if (!Number.isInteger(version) || version < 0) {
    throw new SyncServiceError('快照缺少有效的版本号', { code: SNAPSHOT_ERROR_CODES.INVALID })
  }
  if (!Array.isArray(payload.items)) {
    throw new SyncServiceError('快照格式不正确（缺少 items）', { code: SNAPSHOT_ERROR_CODES.INVALID })
  }
  if (payload.total !== undefined && payload.total !== null && Number(payload.total) !== payload.items.length) {
    throw new SyncServiceError(
      `快照条数与声明不一致（声明 ${payload.total}，实际 ${payload.items.length}，可能传输被截断）`,
      { code: SNAPSHOT_ERROR_CODES.INVALID }
    )
  }
  return {
    version,
    generatedAt: typeof payload.generated_at === 'string' ? payload.generated_at : null,
    items: payload.items
  }
}

/**
 * 找出本地有、快照里没有的服务端赛事，逐个软删除。
 *
 * 先整表收集再删除：边删边翻页会让 offset 跳过行。
 */
async function softDeleteMissingEvents(repositories, aliveServerIds) {
  const pageSize = 200
  const staleIds = []
  let offset = 0

  for (;;) {
    const rows = await repositories.events.findAll({
      where: { is_custom: 0 },
      orderBy: [['created_at', 'ASC']],
      limit: pageSize,
      offset
    })
    for (const row of rows) {
      if (!row.server_id) continue
      if (aliveServerIds.has(row.server_id)) continue
      staleIds.push(row.id)
    }
    if (rows.length < pageSize) break
    offset += pageSize
  }

  for (const id of staleIds) {
    await repositories.events.softDeleteEvent(id)
  }
  return staleIds.length
}

/**
 * 把快照写进本地库。
 *
 * @param {{
 *   repositories: object,
 *   snapshot: object,
 *   syncedAt?: string|null
 * }} options
 * @returns {Promise<object>} 摘要（结构同 syncEvents，额外带 version / total / removedEvents）
 */
export async function applySnapshot({ repositories, snapshot, syncedAt = null }) {
  const parsed = parseSnapshot(snapshot)
  const state = await loadSyncState(repositories)

  if (Number.isFinite(state.updatedSince) && state.updatedSince > parsed.version) {
    throw new SyncServiceError(
      `快照版本（${parsed.version}）比本地数据（${state.updatedSince}）旧，已跳过`,
      { code: SNAPSHOT_ERROR_CODES.STALE }
    )
  }

  const entries = mapSyncPage({ items: parsed.items }, { syncedAt: nowIso() })
  const summary = emptySummary()
  summary.pages = 1
  summary.fetched = entries.length

  const appliedAt = syncedAt || parsed.generatedAt || nowIso()
  const aliveServerIds = new Set()
  let removedEvents = 0

  try {
    await repositories.events.db.transaction(async () => {
      for (const entry of entries) {
        if (!entry.deleted) {
          aliveServerIds.add(entry.event.id)
        }
        await upsertEvent(repositories, entry.event, entry.deleted, summary)
        if (!entry.deleted) {
          await syncCategories(repositories, entry.event.id, entry.categories, summary)
        }
      }
      removedEvents = await softDeleteMissingEvents(repositories, aliveServerIds)
      await saveSyncCursor(repositories, { updatedSince: parsed.version, updatedAfterId: null })
      await saveLastSyncedAt(repositories, appliedAt)
    })
  } catch (error) {
    if (error instanceof SyncServiceError) throw error
    throw new SyncServiceError(error && error.message ? error.message : '快照写入失败', {
      code: (error && error.code) || 'SNAPSHOT_FAILED',
      cause: error,
      summary
    })
  }

  return {
    ...summary,
    removedEvents,
    version: parsed.version,
    total: entries.length,
    appliedAt,
    source: 'snapshot'
  }
}
