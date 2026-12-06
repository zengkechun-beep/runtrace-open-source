/**
 * 完整恢复：从备份 ZIP 还原数据库与全部个人图片，并保证中断可恢复。
 *
 * 安全策略（本文件最重要的部分）：
 * 1. **先校验、后动手**：包结构、清单、逐文件 SHA-256 全部通过才进入恢复；
 * 2. **先解包到独立临时目录**：数据库与媒体都先落到 `_doc/backup/restore-<stamp>/`，
 *    落盘时逐字节比对长度，确认解包完整；
 * 3. **先保护旧数据**：把当前数据库与被覆盖的媒体文件复制到 `_doc/backup/protect-<stamp>/`，
 *    并把计划写进 `restore-state.json`，此后任何一步崩溃都可以据此回滚；
 * 4. **媒体先切换、数据库后替换**：图片从临时目录拷到目标路径，最后才替换数据库，
 *    不会出现“数据库已经是新的、图片还是旧的”；
 * 5. **替换后复核**：foreign_key_check + quick_check + 逐条校验数据库引用的媒体文件存在；
 * 6. **验证通过才清理旧数据**：只有 finalize 阶段才删除 protect 目录与临时目录；
 * 7. 任何一步失败都回滚数据库与媒体，并说明当前数据处于什么状态。
 */

import { BACKUP_DATABASE_ENTRY, BACKUP_DIRECTORIES } from './backup-config.js'
import {
  inspectArchive,
  backupDirectory,
  requireFileManager,
  parseArchiveFileName
} from './backup-service.js'
import { toPrivatePath } from './manifest.js'
import { restoreDatabase, validateBackupFile } from '../../db/backup.js'
import { nowIso } from '../../db/utils/time.js'
import { joinPath, isInsideDirectory, baseName } from '../../db/utils/paths.js'
import {
  DatabaseError,
  DatabaseValidationError,
  ERROR_CODES,
  describeError
} from '../../db/utils/errors.js'
import {
  RESTORE_PHASES,
  RESTORE_WORK_DIR_NAME,
  clearRestoreState,
  readRestoreState,
  restoreStatePath,
  writeRestoreState
} from './restore-state.js'

/** 恢复前的问题摘要最多展示几条，避免提示栏被刷屏。 */
const PROBLEM_SUMMARY_LIMIT = 3

/**
 * 把问题列表压成一句人话。
 * @param {string[]} problems 问题列表
 * @returns {string} 摘要
 */
function summarizeProblems(problems) {
  const list = (problems || []).slice(0, PROBLEM_SUMMARY_LIMIT)
  const rest = (problems || []).length - list.length
  return rest > 0 ? `${list.join('；')}（另有 ${rest} 项问题）` : list.join('；')
}

/**
 * 检查数据库里引用的个人文件是否都存在。
 *
 * @param {object} db 已打开的数据库实例
 * @param {object} fileManager FileManager
 * @returns {Promise<{ checked: number, missing: string[] }>}
 */
async function verifyDatabaseMedia(db, fileManager) {
  const missing = []
  let checked = 0

  const medalRows = await db.all(
    'SELECT "real_medal_photo_path" AS path FROM "medals" WHERE "real_medal_photo_path" IS NOT NULL'
  )
  const photoRows = await db.all(
    'SELECT "file_path" AS path FROM "photos" WHERE "deleted_at" IS NULL AND "file_path" IS NOT NULL'
  )
  const certificateRows = await db.all(
    'SELECT "file_path" AS path FROM "certificates" WHERE "file_path" IS NOT NULL'
  )

  for (const row of [...medalRows, ...photoRows, ...certificateRows]) {
    const path = row && row.path
    if (!path) {
      continue
    }
    checked += 1
    if (!(await fileManager.exists(path))) {
      missing.push(path)
    }
  }

  return { checked, missing }
}

/**
 * 生成一次恢复的工作目录与初始状态。
 *
 * @returns {{ stamp: string, workDir: string, stagingDir: string, protectDir: string }}
 */
function buildWorkDirs(fileManager) {
  const stamp = nowIso().replace(/[-:.]/g, '')
  const workDir = backupDirectory(fileManager)
  return {
    stamp,
    workDir,
    stagingDir: joinPath(workDir, `restore-${stamp}`),
    protectDir: joinPath(workDir, `protect-${stamp}`)
  }
}

/**
 * 阶段 1：把备份包里的数据库与媒体解到独立临时目录，并逐条校验长度。
 *
 * @param {object} options
 * @returns {Promise<object>} 恢复上下文
 */
export async function stageRestore({ fileManager, inspection, archivePath, logger }) {
  const { stamp, workDir, stagingDir, protectDir } = buildWorkDirs(fileManager)
  if (!isInsideDirectory(stagingDir, workDir) || !isInsideDirectory(protectDir, workDir)) {
    throw new DatabaseError('恢复临时目录越界，已中止', {
      code: ERROR_CODES.RESTORE_FAILED,
      details: { stagingDir, protectDir }
    })
  }

  const state = await writeRestoreState(fileManager, {
    phase: RESTORE_PHASES.STAGING,
    archive_path: archivePath,
    archive_name: baseName(archivePath),
    staging_dir: stagingDir,
    protect_dir: protectDir,
    database_version: inspection.manifest.database_version,
    staged_database: joinPath(stagingDir, 'runtrace.db'),
    media: []
  })

  await fileManager.ensureDirectory(stagingDir)

  const databaseBytes = inspection.entries.get(BACKUP_DATABASE_ENTRY)
  if (!databaseBytes) {
    throw new DatabaseValidationError('备份包中缺少数据库文件，已中止恢复', {
      code: ERROR_CODES.RESTORE_FAILED
    })
  }
  await fileManager.writeFile(state.staged_database, databaseBytes)

  const media = []
  for (const file of inspection.manifest.files) {
    if (file.category === BACKUP_DIRECTORIES.database) {
      continue
    }
    const target = toPrivatePath(file.path)
    if (!target) {
      throw new DatabaseValidationError(`备份中的文件路径不合法：${file.path}`, {
        code: ERROR_CODES.RESTORE_FAILED
      })
    }
    const payload = inspection.entries.get(file.path)
    if (!payload) {
      throw new DatabaseValidationError(`备份中缺少文件内容：${file.path}`, {
        code: ERROR_CODES.RESTORE_FAILED
      })
    }
    const stagedPath = joinPath(stagingDir, 'media', target.category, target.name)
    await fileManager.writeFile(stagedPath, payload)
    const size = await fileManager.fileSize(stagedPath)
    if (size !== payload.length) {
      throw new DatabaseValidationError(
        `恢复临时文件写入不完整：${file.path}（期望 ${payload.length} 字节，实际 ${size}）`,
        { code: ERROR_CODES.RESTORE_FAILED }
      )
    }
    media.push({
      category: target.category,
      name: target.name,
      target: joinPath(fileManager.privateRoot, target.category, target.name),
      staged_path: stagedPath,
      sha256: file.sha256,
      size: payload.length
    })
  }

  const staged = await writeRestoreState(fileManager, {
    ...state,
    phase: RESTORE_PHASES.STAGING,
    media
  })
  logger?.info?.(
    `[RunTrace] 恢复包已解出：数据库 + ${media.length} 个媒体文件（临时目录 ${stagingDir}）`
  )
  return { state: staged, stagingDir, protectDir, media }
}

/**
 * 阶段 2：把当前数据库与将被覆盖的媒体复制到保护目录。
 *
 * @param {object} options
 * @returns {Promise<object>} 更新后的恢复上下文
 */
export async function protectRestore({ fileManager, config, state, media }) {
  const protectDir = state.protect_dir
  await fileManager.ensureDirectory(protectDir)

  const currentDatabase = joinPath(protectDir, 'runtrace.db')
  await fileManager.copyFile(config.path, currentDatabase)
  const currentSize = await fileManager.fileSize(currentDatabase)
  if (currentSize <= 0) {
    throw new DatabaseError('保护当前数据库失败（副本为空），已中止恢复', {
      code: ERROR_CODES.RESTORE_FAILED
    })
  }

  const protectedMedia = []
  const createdMedia = []
  for (const item of media) {
    if (await fileManager.exists(item.target)) {
      const protectPath = joinPath(protectDir, 'media', item.category, item.name)
      await fileManager.copyFile(item.target, protectPath)
      protectedMedia.push({ ...item, protect_path: protectPath })
    } else {
      // 目标原来不存在：回滚时直接删除即可
      createdMedia.push(item.target)
    }
  }

  const next = await writeRestoreState(fileManager, {
    ...state,
    phase: RESTORE_PHASES.PROTECTING,
    protected_database: currentDatabase,
    protected_media: protectedMedia.map((item) => ({
      category: item.category,
      name: item.name,
      target: item.target,
      protect_path: item.protect_path
    })),
    created_media: createdMedia
  })
  return { state: next, protectedMedia, createdMedia }
}

/**
 * 阶段 3：把临时目录里的媒体与数据库正式切换到目标位置。
 *
 * @param {object} options
 * @returns {Promise<object>} `{ state, restored }`
 */
export async function applyRestore({
  fileManager,
  db,
  config,
  driverFactory,
  logger,
  state,
  media
}) {
  const applying = await writeRestoreState(fileManager, {
    ...state,
    phase: RESTORE_PHASES.APPLYING
  })

  for (const item of media) {
    await fileManager.copyFile(item.staged_path, item.target)
    const size = await fileManager.fileSize(item.target)
    if (size !== item.size) {
      throw new DatabaseValidationError(
        `媒体文件切换后大小不一致：${item.name}（期望 ${item.size}，实际 ${size}）`,
        { code: ERROR_CODES.RESTORE_FAILED }
      )
    }
  }

  if (db && typeof db.isOpen === 'function' && db.isOpen()) {
    await db.close()
  }
  const factory = driverFactory || (db && db.driverFactory) || null
  const restored = await restoreDatabase(applying.staged_database, {
    config,
    driverFactory: factory,
    logger
  })
  return { state: applying, restored }
}

/**
 * 阶段 4：复核数据库与媒体的一致性。
 *
 * @param {object} options
 * @returns {Promise<object>} 复核结果
 */
export async function verifyRestore({ fileManager, state, restored }) {
  const verifying = await writeRestoreState(fileManager, {
    ...state,
    phase: RESTORE_PHASES.VERIFYING
  })

  const violations = await restored.foreignKeyCheck()
  if (violations.length > 0) {
    throw new DatabaseValidationError(
      `恢复后的数据库存在 ${violations.length} 条外键违规，请换一个备份再试`,
      { code: ERROR_CODES.RESTORE_FAILED }
    )
  }
  const integrity = await restored.quickCheck()
  if (integrity !== 'ok') {
    throw new DatabaseValidationError(`恢复后的数据库完整性检查未通过（${integrity}）`, {
      code: ERROR_CODES.RESTORE_FAILED
    })
  }
  const media = await verifyDatabaseMedia(restored, fileManager)
  if (media.missing.length > 0) {
    throw new DatabaseValidationError(
      `恢复后仍有 ${media.missing.length} 个图片文件缺失（例如 ${media.missing[0]}）`,
      { code: ERROR_CODES.RESTORE_FAILED, details: { missing: media.missing.slice(0, 10) } }
    )
  }
  return { state: verifying, checked: media.checked }
}

/**
 * 阶段 5：确认完成，清理临时目录与旧数据保护副本。
 *
 * @param {object} options
 * @returns {Promise<void>}
 */
export async function finalizeRestore({ fileManager, state }) {
  await writeRestoreState(fileManager, { ...state, phase: RESTORE_PHASES.COMPLETED })
  await deleteTree(fileManager, state.staging_dir)
  await deleteTree(fileManager, state.protect_dir)
  await clearRestoreState(fileManager)
}

/**
 * 尽力删除一个目录树（FileManager 只能按条目删除，这里递归删文件后删空目录）。
 *
 * @param {object} fileManager FileManager
 * @param {string} directory 目录
 * @returns {Promise<void>}
 */
async function deleteTree(fileManager, directory) {
  if (!directory) {
    return
  }
  try {
    if (!(await fileManager.exists(directory))) {
      return
    }
    const entries = await fileManager.listFiles(directory)
    for (const entry of entries) {
      const child = joinPath(directory, entry.name)
      if (entry.isDirectory) {
        await deleteTree(fileManager, child)
      } else {
        await fileManager.deleteFile(child).catch(() => {})
      }
    }
    // 子项清干净后再删目录本身，否则 plus.io 的 Entry.remove 会拒绝非空目录
    await fileManager.removeDirectory(directory).catch(() => {})
  } catch {
    // 清理失败不影响恢复结果，下次启动的恢复检查会再尝试
  }
}

/**
 * 递归列出目录下的所有文件（相对路径）。
 *
 * @param {object} fileManager FileManager
 * @param {string} directory 目录
 * @param {string} [prefix] 相对前缀
 * @returns {Promise<Array<{ name: string, path: string }>>}
 */
async function listAllFiles(fileManager, directory, prefix = '') {
  const files = []
  if (!directory) {
    return files
  }
  let entries = []
  try {
    if (!(await fileManager.exists(directory))) {
      return files
    }
    entries = await fileManager.listFiles(directory)
  } catch {
    return files
  }
  for (const entry of entries) {
    const relative = prefix ? `${prefix}/${entry.name}` : entry.name
    const child = joinPath(directory, entry.name)
    if (entry.isDirectory) {
      files.push(...(await listAllFiles(fileManager, child, relative)))
    } else {
      files.push({ name: relative, path: child })
    }
  }
  return files
}

/**
 * 状态文件不可读时，按 `_doc/backup` 下的临时目录重建恢复状态。
 *
 * 恢复流程把「恢复什么、原来是什么」都落到了临时目录里：
 *   restore-<stamp>/runtrace.db + restore-<stamp>/media/<分类>/<文件>
 *   protect-<stamp>/runtrace.db + protect-<stamp>/media/<分类>/<文件>
 * 因此只靠目录列表就足以把数据回滚回去，不依赖 JSON 是否可读。
 *
 * @param {object} options
 * @param {object} options.fileManager FileManager
 * @param {object} [options.logger] 日志
 * @returns {Promise<object|null>} 重建出的状态，没有可回滚目录时返回 null
 */
async function reconstructStateFromDisk({ fileManager, logger }) {
  const workDir = joinPath(fileManager.privateRoot, RESTORE_WORK_DIR_NAME)
  let entries = []
  try {
    entries = await fileManager.listFiles(workDir)
  } catch {
    return null
  }

  const directories = entries.filter((entry) => entry.isDirectory)
  const pickLatest = (prefix) =>
    directories
      .filter((entry) => entry.name.startsWith(prefix))
      .map((entry) => joinPath(workDir, entry.name))
      .sort()
      .pop() || null

  const stagingDir = pickLatest('restore-')
  const protectDir = pickLatest('protect-')
  if (!stagingDir && !protectDir) {
    return null
  }

  const media = []
  if (stagingDir) {
    for (const file of await listAllFiles(fileManager, joinPath(stagingDir, 'media'))) {
      const [category, name] = file.name.split('/')
      if (!category || !name) {
        continue
      }
      media.push({
        category,
        name,
        target: joinPath(fileManager.privateRoot, category, name),
        staged_path: file.path
      })
    }
  }

  const protectedMedia = []
  if (protectDir) {
    for (const file of await listAllFiles(fileManager, joinPath(protectDir, 'media'))) {
      const [category, name] = file.name.split('/')
      if (!category || !name) {
        continue
      }
      protectedMedia.push({
        category,
        name,
        target: joinPath(fileManager.privateRoot, category, name),
        protect_path: file.path
      })
    }
  }

  const protectedDatabase = protectDir ? joinPath(protectDir, 'runtrace.db') : null
  const hasProtectedDatabase = protectedDatabase
    ? await fileManager.exists(protectedDatabase).catch(() => false)
    : false

  logger?.warn?.(
    `[RunTrace] 按目录重建恢复状态：staging=${stagingDir || '无'} protect=${protectDir || '无'}`
  )

  return {
    phase: RESTORE_PHASES.APPLYING,
    staging_dir: stagingDir,
    protect_dir: protectDir,
    protected_database: hasProtectedDatabase ? protectedDatabase : null,
    media,
    protected_media: protectedMedia,
    created_media: [],
    rebuilt: true
  }
}

/**
 * 回滚一次未完成的恢复（也用于恢复失败的即时回滚）。
 *
 * - 有保护副本：先把数据库与媒体恢复回去，再清理；
 * - 没有保护副本（解包阶段就中断）：数据库没动，只需清理临时文件。
 *
 * @param {object} options
 * @returns {Promise<{ rolledBack: boolean, reason: string }>}
 */
export async function rollbackRestore({
  fileManager,
  config,
  driverFactory,
  logger,
  state
}) {
  if (!state) {
    return { rolledBack: false, reason: 'no-state' }
  }

  const restoredMedia = []
  for (const item of state.protected_media || []) {
    try {
      await fileManager.copyFile(item.protect_path, item.target)
      restoredMedia.push(item.target)
    } catch (error) {
      logger?.warn?.(`[RunTrace] 回滚媒体文件失败：${item.name}（${describeError(error)}）`)
    }
  }
  for (const target of state.created_media || []) {
    await fileManager.deleteFile(target).catch(() => {})
  }

  let rolledBack = false
  if (state.protected_database && (await fileManager.exists(state.protected_database))) {
    try {
      // 复制保护副本前先清掉 -journal / -wal / -shm：
      // 残留的日志文件会让 SQLite 把刚换上的库当成「有热日志」而打不开。
      for (const suffix of ['-journal', '-wal', '-shm']) {
        const sidecar = `${config.path}${suffix}`
        if (await fileManager.exists(sidecar).catch(() => false)) {
          await fileManager.deleteFile(sidecar).catch(() => {})
        }
      }
      await fileManager.copyFile(state.protected_database, config.path)
      await validateBackupFile(config.path, { config, driverFactory, logger })
      rolledBack = true
    } catch (error) {
      logger?.warn?.(`[RunTrace] 回滚数据库失败：${describeError(error)}`)
      throw new DatabaseError(
        `恢复中断后回滚数据库失败：${describeError(error)}；旧库副本保留在 ${state.protected_database}`,
        { code: ERROR_CODES.RESTORE_FAILED, cause: error }
      )
    }
  }

  await deleteTree(fileManager, state.staging_dir)
  // 回滚已经完成（数据被换回），保护副本不再需要；留着只会变成无法处理的垃圾目录
  await deleteTree(fileManager, state.protect_dir)
  await clearRestoreState(fileManager)
  return { rolledBack, reason: restoredMedia.length > 0 ? 'restored-media' : 'cleaned-staging' }
}

/**
 * App 启动时的恢复中断检查。
 *
 * 返回 `{ recovered }`：true 表示上次恢复没走完、已回滚到恢复前状态，
 * 调用方应记录日志后按正常流程重新初始化数据库。
 *
 * @param {object} options
 * @param {object} options.fileManager FileManager
 * @param {object} options.config 数据库配置
 * @param {Function} [options.driverFactory] 驱动工厂
 * @param {object} [options.logger] 日志
 * @returns {Promise<{ recovered: boolean, phase?: string, reason?: string }>}
 */
export async function recoverInterruptedRestore({
  fileManager,
  config,
  driverFactory,
  logger
}) {
  const storedState = await readRestoreState(fileManager, logger)
  let state = storedState
  if (!state) {
    return { recovered: false }
  }

  // 状态文件读取失败（例如平台限制读取该文件）时，退化成按目录结构重建状态：
  // 恢复过程本身把「要恢复什么」都写进了临时目录，只要能列目录就能安全回滚。
  if (state.corrupt || !state.phase || state.phase === 'unknown') {
    const rebuilt = await reconstructStateFromDisk({ fileManager, logger })
    if (!rebuilt) {
      await clearRestoreState(fileManager)
      logger?.warn?.('[RunTrace] 恢复状态文件不可读，且没有可回滚的临时目录，已清理状态')
      return { recovered: false, phase: 'unknown', reason: 'nothing-to-recover' }
    }
    logger?.warn?.('[RunTrace] 恢复状态文件不可读，已按临时目录重建恢复状态')
    state = rebuilt
  }

  if (state.phase === RESTORE_PHASES.COMPLETED) {
    await deleteTree(fileManager, state.staging_dir)
    await deleteTree(fileManager, state.protect_dir)
    await clearRestoreState(fileManager)
    logger?.info?.('[RunTrace] 上次恢复已完成，已清理遗留临时文件')
    return { recovered: false, phase: state.phase, reason: 'cleanup-only' }
  }

  logger?.warn?.(
    `[RunTrace] 检测到未完成的恢复（阶段 ${state.phase}），正在回滚到恢复前状态：${restoreStatePath(
      fileManager
    )}`
  )
  const result = await rollbackRestore({ fileManager, config, driverFactory, logger, state })
  logger?.info?.(`[RunTrace] 未完成恢复已回滚：${result.reason}`)
  return { recovered: true, phase: state.phase, reason: result.reason }
}

/**
 * 从备份包完整恢复个人数据。
 *
 * @param {object} options
 * @param {object} options.repositories 仓库集合
 * @param {object} options.db 当前数据库实例
 * @param {object} options.config 数据库配置
 * @param {Function} [options.driverFactory] 驱动工厂
 * @param {object} [options.logger] 日志
 * @param {string} options.archivePath 备份包路径
 * @returns {Promise<{ manifest: object, verifiedFiles: number, databaseVersion: number, db: object }>}
 */
export async function restoreFullBackup({
  repositories,
  db,
  config,
  driverFactory,
  logger,
  archivePath
}) {
  const fileManager = requireFileManager(repositories)

  // 1. 校验备份包（只读，不动任何现有数据）
  const inspection = await inspectArchive({ fileManager, path: archivePath })
  if (!inspection.ok || !inspection.manifest) {
    throw new DatabaseValidationError(
      `备份文件校验未通过，已中止恢复：${summarizeProblems(inspection.problems)}`,
      { code: ERROR_CODES.RESTORE_FAILED, details: { archivePath } }
    )
  }

  let context = null
  let restored = null
  try {
    // 2. 解包到独立临时目录
    context = await stageRestore({ fileManager, inspection, archivePath, logger })
    // 3. 保护当前数据库与媒体
    const protection = await protectRestore({
      fileManager,
      config,
      state: context.state,
      media: context.media
    })
    context = { ...context, ...protection }
    // 4. 正式切换
    const applied = await applyRestore({
      fileManager,
      db,
      config,
      driverFactory,
      logger,
      state: context.state,
      media: context.media
    })
    context = { ...context, state: applied.state }
    restored = applied.restored
    // 5. 复核
    const verified = await verifyRestore({
      fileManager,
      state: context.state,
      restored
    })
    context = { ...context, state: verified.state }
  } catch (error) {
    // 任意阶段失败：回滚到恢复前状态
    const rollback = context ? await rollbackRestore({
      fileManager,
      config,
      driverFactory,
      logger,
      state: context.state
    }).catch((rollbackError) => {
      logger?.warn?.(`[RunTrace] 恢复失败后的回滚也失败了：${describeError(rollbackError)}`)
      return null
    }) : null
    if (restored) {
      await restored.close().catch(() => {})
    }
    const rolledBack = rollback ? rollback.rolledBack : false
    throw error instanceof DatabaseError
      ? error
      : new DatabaseError(
          `恢复失败：${describeError(error)}${rolledBack ? '（已回滚到恢复前状态）' : ''}`,
          { code: ERROR_CODES.RESTORE_FAILED, cause: error }
        )
  }

  // 6. 全部验证通过才清理旧数据与临时文件
  await finalizeRestore({ fileManager, state: context.state })

  if (logger && typeof logger.info === 'function') {
    logger.info(
      `[RunTrace] 完整恢复完成：${context.media.length} 个图片文件，数据库版本 V${inspection.manifest.database_version}`
    )
  }

  return {
    manifest: inspection.manifest,
    verifiedFiles: context.media.length,
    databaseVersion: inspection.manifest.database_version,
    // 恢复后旧的 Database 实例已关闭，调用方必须用这个新实例重建 Repository
    db: restored
  }
}

/**
 * 列出备份目录下的备份包（按时间倒序）。
 *
 * @param {object} options
 * @param {object} options.fileManager FileManager
 * @returns {Promise<Array<{ name: string, path: string, size: number }>>}
 */
export async function listBackupArchives({ fileManager }) {
  const directory = backupDirectory(fileManager)
  if (!(await fileManager.exists(directory))) {
    return []
  }
  const entries = await fileManager.listFiles(directory)
  return entries
    .filter((entry) => !entry.isDirectory && /\.zip$/i.test(entry.name))
    .map((entry) => ({
      name: entry.name,
      fileName: entry.name,
      path: joinPath(directory, entry.name),
      size: entry.size || 0,
      createdAt: parseArchiveFileName(entry.name) || null
    }))
    .sort((left, right) => (left.name < right.name ? 1 : -1))
}

export default {
  restoreFullBackup,
  listBackupArchives,
  recoverInterruptedRestore,
  rollbackRestore,
  stageRestore,
  protectRestore,
  applyRestore,
  verifyRestore,
  finalizeRestore
}
