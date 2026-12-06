/**
 * 恢复过程持久化状态。
 *
 * 为什么需要它：恢复要同时改「数据库文件」和「若干媒体文件」，一旦中途被强杀
 * （用户清理后台、系统回收、崩溃），进程里没有任何东西记得改到哪一步。
 * 因此每一步之前都把计划写到磁盘，App 下次启动时先读它，
 * 要么回滚到恢复前的完整状态，要么确认已完成再清理。
 *
 * 状态文件放在应用私有目录的备份目录下：`_doc/backup/restore-state.json`。
 * 只记录恢复所需的元信息（阶段、临时目录、旧数据保护位置、目标版本），不记录个人数据内容。
 */

import { utf8Decode, utf8Encode } from '../../db/utils/binary.js'
import { joinPath } from '../../db/utils/paths.js'
import { nowIso } from '../../db/utils/time.js'
import { describeError } from '../../db/utils/errors.js'

/** 恢复阶段（写入磁盘的值，顺序即执行顺序）。 */
export const RESTORE_PHASES = Object.freeze({
  STAGING: 'staging',
  PROTECTING: 'protecting',
  APPLYING: 'applying',
  VERIFYING: 'verifying',
  COMPLETED: 'completed'
})

/** 状态文件所在目录名（相对私有根）。 */
export const RESTORE_WORK_DIR_NAME = 'backup'

/** 状态文件名。 */
export const RESTORE_STATE_FILE_NAME = 'restore-state.json'

/**
 * 状态文件路径。
 * @param {object} fileManager FileManager
 * @returns {string} `_doc/backup/restore-state.json`
 */
export function restoreStatePath(fileManager) {
  return joinPath(fileManager.privateRoot, RESTORE_WORK_DIR_NAME, RESTORE_STATE_FILE_NAME)
}

/**
 * 读取恢复状态；不存在或内容损坏时返回 null（损坏时顺带清理）。
 *
 * @param {object} fileManager FileManager
 * @param {object} [logger] 日志
 * @returns {Promise<object|null>} 状态对象
 */
export async function readRestoreState(fileManager, logger) {
  const path = restoreStatePath(fileManager)
  if (!(await fileManager.exists(path))) {
    return null
  }
  try {
    const bytes = await fileManager.readFile(path)
    const parsed = JSON.parse(utf8Decode(bytes))
    if (!parsed || typeof parsed !== 'object' || !parsed.phase) {
      throw new Error('恢复状态缺少 phase 字段')
    }
    return parsed
  } catch (error) {
    logger?.warn?.(`[RunTrace] 恢复状态文件无法解析，按未完成恢复处理：${describeError(error)}`)
    return { phase: 'unknown', corrupt: true }
  }
}

/**
 * 写入恢复状态（覆盖写）。
 *
 * @param {object} fileManager FileManager
 * @param {object} state 状态对象
 * @returns {Promise<object>} 写入后的状态（带 updated_at）
 */
export async function writeRestoreState(fileManager, state) {
  const path = restoreStatePath(fileManager)
  await fileManager.ensureDirectory(joinPath(fileManager.privateRoot, RESTORE_WORK_DIR_NAME))
  const payload = {
    started_at: state.started_at || nowIso(),
    updated_at: nowIso(),
    ...state
  }
  await fileManager.writeFile(path, utf8Encode(JSON.stringify(payload)))
  return payload
}

/**
 * 清除恢复状态（恢复完成或回滚完成后调用）。
 *
 * @param {object} fileManager FileManager
 * @returns {Promise<void>}
 */
export async function clearRestoreState(fileManager) {
  await fileManager.deleteFile(restoreStatePath(fileManager)).catch(() => {})
}

export default {
  RESTORE_PHASES,
  RESTORE_WORK_DIR_NAME,
  RESTORE_STATE_FILE_NAME,
  restoreStatePath,
  readRestoreState,
  writeRestoreState,
  clearRestoreState
}
