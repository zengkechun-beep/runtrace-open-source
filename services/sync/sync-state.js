/**
 * 同步状态的持久化：游标（sync_version + id）与最近一次成功同步时间。
 *
 * 保存位置是 App 本地 `app_settings` 表，重启后仍在；不含任何用户隐私数据。
 */

export const SYNC_KEYS = {
  CURSOR: 'sync.events.cursor',
  LAST_SYNCED_AT: 'sync.events.last_synced_at'
}

export function emptySyncState() {
  return { updatedSince: 0, updatedAfterId: null, lastSyncedAt: null }
}

/** 读取本地同步状态；缺失或损坏时返回空状态（不抛错，避免阻塞页面）。 */
export async function loadSyncState(repositories) {
  const settings = repositories.appSettings
  const state = emptySyncState()

  const cursor = await settings.getJson(SYNC_KEYS.CURSOR, null)
  if (cursor && typeof cursor === 'object') {
    const version = Number(cursor.updated_since)
    if (Number.isFinite(version) && version >= 0) {
      state.updatedSince = Math.trunc(version)
    }
    if (typeof cursor.updated_after_id === 'string' && cursor.updated_after_id) {
      state.updatedAfterId = cursor.updated_after_id
    }
  }

  const lastSyncedAt = await settings.getValue(SYNC_KEYS.LAST_SYNCED_AT)
  if (lastSyncedAt) {
    state.lastSyncedAt = lastSyncedAt
  }
  return state
}

/** 保存游标（必须在数据写入成功之后调用）。 */
export async function saveSyncCursor(repositories, { updatedSince, updatedAfterId = null }) {
  const version = Number(updatedSince)
  if (!Number.isFinite(version) || version < 0) {
    throw new Error('同步游标必须是非负整数')
  }
  await repositories.appSettings.setJson(SYNC_KEYS.CURSOR, {
    updated_since: Math.trunc(version),
    updated_after_id: updatedAfterId || null
  })
}

/** 记录最近一次成功同步时间（UTC ISO 8601）。 */
export async function saveLastSyncedAt(repositories, isoText) {
  await repositories.appSettings.setValue(SYNC_KEYS.LAST_SYNCED_AT, String(isoText))
}

/** 清空同步状态（调试/重置用）。 */
export async function clearSyncState(repositories) {
  await repositories.appSettings.deleteSetting(SYNC_KEYS.CURSOR)
  await repositories.appSettings.deleteSetting(SYNC_KEYS.LAST_SYNCED_AT)
}

/** `2026-11-17T12:30:00.000Z` → `2026-11-17 20:30`（本地时区展示用）。 */
export function formatSyncTime(isoText) {
  if (!isoText) return ''
  const date = new Date(isoText)
  if (Number.isNaN(date.getTime())) return ''
  const pad = (value) => String(value).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}
