/**
 * 赛事相册服务：自动建相册、导入照片、列表与详情、删除照片。
 *
 * 设计要点：
 * - 一场赛事对应一个相册（按 `albums.event_id` 唯一化，由本层保证，数据库不新增唯一约束）；
 * - 手动添加、没有关联赛事库的完赛记录，按 `albums.race_record_id` 各建一个相册；
 * - 照片文件通过 FileManager 复制到 `_doc/albums/`，数据库只保存路径与元数据；
 * - 删除照片 = 先提交数据库、再清理文件；文件清理失败时把照片行写回，保证可重试；
 * - 相册本身不在这里删除：相册由完赛记录的生命周期驱动，避免误删用户照片。
 */

import { DatabaseError, DatabaseValidationError, ERROR_CODES } from '../../db/utils/errors.js'
import { baseName, joinPath } from '../../db/utils/paths.js'
import { nowIso } from '../../db/utils/time.js'

/** 相册照片的正式目录名（位于 App 私有目录下） */
export const ALBUM_PHOTO_DIR_NAME = 'albums'

/** 相册选图后的暂存目录名 */
export const ALBUM_UPLOAD_DIR_NAME = 'album-upload'

/** 自动生成的相册名最大长度 */
export const ALBUM_NAME_MAX = 40

/** 相册列表默认上限 */
export const ALBUM_LIST_LIMIT = 200

const IMAGE_EXTENSIONS = ['.png', '.jpg', '.jpeg', '.webp', '.heic']

/**
 * 相册照片目录（相对私有根目录的绝对路径）。
 * @param {object} fileManager FileManager 实例
 * @returns {string} 目录路径
 */
export function albumPhotoDirectory(fileManager) {
  const root = fileManager && fileManager.privateRoot ? fileManager.privateRoot : '_doc'
  return joinPath(root, ALBUM_PHOTO_DIR_NAME)
}

/**
 * 相册选图的暂存目录。
 * @param {object} fileManager FileManager 实例
 * @returns {string} 目录路径
 */
export function albumUploadDirectory(fileManager) {
  const root = fileManager && fileManager.privateRoot ? fileManager.privateRoot : '_doc'
  return joinPath(root, ALBUM_UPLOAD_DIR_NAME)
}

/**
 * 计算一条完赛记录归属的相册键。
 * @param {object} record 完赛记录
 * @returns {{eventId: string|null, recordId: string|null, key: string}} 归属信息
 */
export function describeAlbumOwner(record) {
  const eventId = typeof record.event_id === 'string' && record.event_id !== '' ? record.event_id : null
  if (eventId) {
    return { eventId, recordId: null, key: `event:${eventId}` }
  }
  const recordId = typeof record.id === 'string' && record.id !== '' ? record.id : null
  return { eventId: null, recordId, key: `record:${recordId}` }
}

/**
 * 把赛事名裁剪成相册名。
 * @param {string} value 原始名称
 * @returns {string} 相册名
 */
export function buildAlbumName(value) {
  const text = typeof value === 'string' ? value.trim() : ''
  if (text === '') {
    return '赛事相册'
  }
  return text.length > ALBUM_NAME_MAX ? `${text.slice(0, ALBUM_NAME_MAX)}…` : text
}

/**
 * 保证一条完赛记录有对应相册，返回相册。
 *
 * 已存在时复用：
 * - 关联赛事的记录 → 复用该赛事最早的相册；
 * - 手动记录 → 复用该记录最早的相册。
 *
 * @param {object} repositories Repository 集合
 * @param {object} record 完赛记录
 * @returns {Promise<object>} 相册
 */
export async function ensureAlbumForRecord(repositories, record) {
  const { album } = await ensureAlbumForRecordWithFlag(repositories, record)
  return album
}

/**
 * 保证相册存在，并告诉调用方这次是不是新建的。
 * @param {object} repositories Repository 集合
 * @param {object} record 完赛记录
 * @returns {Promise<{album: object, created: boolean}>} 结果
 */
async function ensureAlbumForRecordWithFlag(repositories, record) {
  assertRepositories(repositories)
  if (!record || typeof record !== 'object') {
    throw new DatabaseValidationError('生成相册需要完赛记录', { field: 'record' })
  }
  const owner = describeAlbumOwner(record)
  if (!owner.eventId && !owner.recordId) {
    throw new DatabaseValidationError('完赛记录缺少 ID，无法生成相册', { field: 'record' })
  }

  const existing = owner.eventId
    ? await repositories.albums.findByEvent(owner.eventId)
    : await repositories.albums.findByRecord(owner.recordId)

  if (Array.isArray(existing) && existing.length > 0) {
    return { album: existing[0], created: false }
  }

  const album = await repositories.albums.createAlbum({
    event_id: owner.eventId,
    race_record_id: owner.recordId,
    name: buildAlbumName(record.event_name)
  })
  return { album, created: true }
}

/**
 * 为一批完赛记录补齐相册（幂等）。
 * @param {object} repositories Repository 集合
 * @param {Array<object>} records 完赛记录
 * @returns {Promise<{albumsByKey: Map<string, object>, created: Array<object>}>} 补齐结果
 */
export async function ensureAlbumCoverage(repositories, records) {
  assertRepositories(repositories)
  const list = Array.isArray(records) ? records.filter((item) => item && item.id) : []
  const albumsByKey = new Map()
  const created = []
  for (const record of list) {
    const owner = describeAlbumOwner(record)
    const result = await ensureAlbumForRecordWithFlag(repositories, record)
    albumsByKey.set(owner.key, result.album)
    if (result.created) {
      created.push(result.album)
    }
  }
  return { albumsByKey, created }
}

/**
 * 读取相册列表（按最近更新倒序，带封面、日期、照片数）。
 * @param {object} repositories Repository 集合
 * @param {object} [options]
 * @param {number} [options.limit] 上限
 * @returns {Promise<object>} 相册列表视图
 */
export async function loadAlbumList(repositories, { limit = ALBUM_LIST_LIMIT } = {}) {
  assertRepositories(repositories)

  const records = await repositories.raceRecords.listRecords({ limit: 500 })
  await ensureAlbumCoverage(repositories, records)

  const albums = await repositories.albums.findAll({
    orderBy: [
      ['updated_at', 'DESC'],
      ['created_at', 'DESC']
    ],
    limit
  })

  const cards = []
  let totalPhotos = 0
  for (const album of albums) {
    const card = await buildAlbumCard(repositories, album)
    totalPhotos += card.photoCount
    cards.push(card)
  }

  return {
    albums: cards,
    total: cards.length,
    totalPhotos,
    hasAlbums: cards.length > 0,
    withPhotos: cards.filter((card) => card.photoCount > 0).length
  }
}

/**
 * 读取单个相册详情（照片按 sort_order 升序）。
 * @param {object} repositories Repository 集合
 * @param {string} albumId 相册 ID
 * @returns {Promise<object>} 相册详情
 */
export async function loadAlbumDetail(repositories, albumId) {
  assertRepositories(repositories)
  if (typeof albumId !== 'string' || albumId.trim() === '') {
    throw new DatabaseValidationError('缺少相册 ID', { field: 'albumId' })
  }

  const album = await repositories.albums.findActiveById(albumId)
  if (!album) {
    throw new DatabaseValidationError('相册不存在或已被删除', {
      field: 'albumId',
      code: ERROR_CODES.NOT_FOUND
    })
  }

  const photos = await repositories.photos.findByAlbum(albumId)
  const card = await buildAlbumCard(repositories, album, photos)

  return {
    album,
    card,
    photos: photos.map((photo) => toPhotoView(photo)),
    photoCount: photos.length,
    coverPath: photos.length > 0 ? photos[0].file_path : '',
    empty: photos.length === 0
  }
}

/**
 * 把相册记录组装成列表卡片。
 * @param {object} repositories Repository 集合
 * @param {object} album 相册行
 * @param {Array<object>} [photos] 已知照片列表
 * @returns {Promise<object>} 相册卡片
 */
async function buildAlbumCard(repositories, album, photos = null) {
  const list = Array.isArray(photos) ? photos : await repositories.photos.findByAlbum(album.id)
  const cover = await resolveCover(repositories, album, list)
  const meta = await resolveAlbumMeta(repositories, album)

  return {
    id: album.id,
    name: album.name,
    eventId: album.event_id || '',
    recordId: album.race_record_id || '',
    photoCount: list.length,
    coverPath: cover,
    dateText: meta.dateText,
    cityText: meta.cityText,
    updatedAt: album.updated_at,
    recordPath: album.race_record_id
      ? `/pages/running/record-detail?id=${album.race_record_id}`
      : meta.recordId
        ? `/pages/running/record-detail?id=${meta.recordId}`
        : ''
  }
}

/**
 * 优先使用相册封面字段，其次第一张照片。
 * @param {object} repositories Repository 集合
 * @param {object} album 相册行
 * @param {Array<object>} photos 照片列表
 * @returns {Promise<string>} 封面路径（无照片时为空串）
 */
async function resolveCover(repositories, album, photos) {
  if (album.cover_photo_id) {
    const cover = photos.find((photo) => photo.id === album.cover_photo_id)
    if (cover) {
      return cover.file_path
    }
    const stored = await repositories.photos.findActiveById(album.cover_photo_id)
    if (stored) {
      return stored.file_path
    }
  }
  return photos.length > 0 ? photos[0].file_path : ''
}

/**
 * 解析相册的赛事日期、城市与关联记录。
 * @param {object} repositories Repository 集合
 * @param {object} album 相册行
 * @returns {Promise<{dateText: string, cityText: string, recordId: string}>} 元信息
 */
async function resolveAlbumMeta(repositories, album) {
  let dateText = ''
  let cityText = ''
  let recordId = album.race_record_id || ''

  if (album.event_id) {
    const event = await repositories.events.findById(album.event_id)
    if (event && !event.deleted_at) {
      dateText = typeof event.start_date === 'string' ? event.start_date : ''
      cityText = event.city || ''
    }
    if (!recordId) {
      const records = await repositories.raceRecords.findAll({
        where: { event_id: album.event_id },
        orderBy: [['race_date', 'ASC']],
        limit: 1
      })
      if (records.length > 0) {
        recordId = records[0].id
      }
    }
  }

  if (recordId) {
    const record = await repositories.raceRecords.findById(recordId)
    if (record) {
      if (!dateText) {
        dateText = record.race_date || ''
      }
      if (!cityText) {
        cityText = record.city || ''
      }
    }
  }

  return { dateText, cityText, recordId }
}

/**
 * 把照片行转成页面视图。
 * @param {object} photo 照片行
 * @returns {object} 照片视图
 */
export function toPhotoView(photo) {
  return {
    id: photo.id,
    path: photo.file_path,
    fileName: photo.file_name || baseName(photo.file_path || ''),
    sizeText: formatFileSize(photo.file_size),
    createdText: String(photo.created_at || '').replace('T', ' ').replace('Z', ''),
    description: photo.description || ''
  }
}

/**
 * 文件大小展示。
 * @param {number} size 字节数
 * @returns {string} 展示文本
 */
export function formatFileSize(size) {
  const value = Number(size)
  if (!Number.isFinite(value) || value <= 0) {
    return ''
  }
  if (value < 1024) {
    return `${Math.round(value)} B`
  }
  if (value < 1024 * 1024) {
    return `${(value / 1024).toFixed(0)} KB`
  }
  return `${(value / 1024 / 1024).toFixed(1)} MB`
}

/**
 * 导入一张照片到相册。
 *
 * 顺序：复制文件 → 写数据库 → 设为封面（首张）→ 清理暂存文件。
 * 数据库写入失败时删除已复制的文件，避免留下孤儿文件。
 *
 * @param {object} repositories Repository 集合
 * @param {object} options
 * @param {string} options.albumId 相册 ID
 * @param {string} options.sourcePath 私有目录内的源文件路径
 * @param {string} [options.preferredName] 期望文件名
 * @param {boolean} [options.deleteSource] 是否在成功后删除暂存源文件
 * @param {string} [options.description] 照片描述
 * @returns {Promise<{photo: object, photoView: object, cleanup: object, album: object}>} 导入结果
 */
export async function saveAlbumPhoto(
  repositories,
  { albumId, sourcePath, preferredName, deleteSource = false, description = '' } = {}
) {
  assertRepositories(repositories)
  const fileManager = requireFileManager(repositories, '保存相册照片')
  if (typeof sourcePath !== 'string' || sourcePath.trim() === '') {
    throw new DatabaseValidationError('请选择一张照片', { field: 'sourcePath' })
  }

  const album = await repositories.albums.findActiveById(albumId)
  if (!album) {
    throw new DatabaseValidationError('相册不存在或已被删除', {
      field: 'albumId',
      code: ERROR_CODES.NOT_FOUND
    })
  }

  const fileName = buildPhotoName(album, sourcePath, preferredName)
  const imported = await fileManager.importFile(sourcePath, albumPhotoDirectory(fileManager), {
    preferredName: fileName
  })

  let photo
  try {
    const nextSort = await nextSortOrder(repositories, album.id)
    photo = await repositories.photos.addPhoto({
      album_id: album.id,
      file_path: imported.path,
      file_name: baseName(imported.path),
      file_size: imported.size,
      mime_type: guessMimeType(imported.path),
      description: typeof description === 'string' ? description : '',
      sort_order: nextSort
    })
    if (!album.cover_photo_id) {
      await repositories.albums.setCover(album.id, photo.id)
    }
  } catch (error) {
    await fileManager.deleteMany([imported.path])
    throw error
  }

  let cleanup = { deleted: [], failed: [] }
  if (deleteSource) {
    cleanup = await fileManager.deleteMany([sourcePath])
  }

  return {
    photo,
    photoView: toPhotoView(photo),
    cleanup,
    album: await repositories.albums.findActiveById(album.id)
  }
}

/**
 * 删除相册照片（数据库与文件一起处理，失败可恢复）。
 *
 * 文件删除失败时把照片行写回并抛出错误，用户可重试，不会出现「记录没了文件还在」的静默状态。
 *
 * @param {object} repositories Repository 集合
 * @param {object} options
 * @param {string} options.photoId 照片 ID
 * @returns {Promise<{photo: object, cleanup: object, albumId: string}>} 删除结果
 */
export async function removeAlbumPhoto(repositories, { photoId } = {}) {
  assertRepositories(repositories)
  if (typeof photoId !== 'string' || photoId.trim() === '') {
    throw new DatabaseValidationError('缺少照片 ID', { field: 'photoId' })
  }

  const result = await repositories.photos.permanentDelete(photoId)
  const failed = result.cleanup && Array.isArray(result.cleanup.failed) ? result.cleanup.failed : []

  if (failed.length > 0) {
    await restorePhotoRow(repositories, result.photo)
    throw new DatabaseError(
      `照片文件删除失败：${failed[0].message || '未知错误'}，可稍后重试`,
      {
        code: ERROR_CODES.FILE_OPERATION_FAILED,
        details: { photoId, failed }
      }
    )
  }

  return { photo: result.photo, cleanup: result.cleanup, albumId: result.photo.album_id }
}

/**
 * 修改照片所属相册。
 * @param {object} repositories Repository 集合
 * @param {object} options
 * @param {string} options.photoId 照片 ID
 * @param {string} options.albumId 目标相册 ID
 * @returns {Promise<object>} 更新后的照片
 */
export async function moveAlbumPhoto(repositories, { photoId, albumId } = {}) {
  assertRepositories(repositories)
  const photo = await repositories.photos.findActiveById(photoId)
  if (!photo) {
    throw new DatabaseValidationError('照片不存在或已被删除', {
      field: 'photoId',
      code: ERROR_CODES.NOT_FOUND
    })
  }
  const target = await repositories.albums.findActiveById(albumId)
  if (!target) {
    throw new DatabaseValidationError('目标相册不存在或已被删除', {
      field: 'albumId',
      code: ERROR_CODES.NOT_FOUND
    })
  }
  if (photo.album_id === target.id) {
    return photo
  }
  const updated = await repositories.photos.update(photo.id, { album_id: target.id })
  if (target.cover_photo_id === null || target.cover_photo_id === undefined) {
    await repositories.albums.setCover(target.id, photo.id)
  }
  return updated
}

/**
 * 把照片行写回（文件删除失败后的恢复动作）。
 * @param {object} repositories Repository 集合
 * @param {object} photo 原照片行
 * @returns {Promise<void>} 完成
 */
async function restorePhotoRow(repositories, photo) {
  await repositories.photos.reinstate(photo)
}

/**
 * 计算下一张照片的排序值。
 * @param {object} repositories Repository 集合
 * @param {string} albumId 相册 ID
 * @returns {Promise<number>} 排序值
 */
async function nextSortOrder(repositories, albumId) {
  const rows = await repositories.photos.findByAlbum(albumId, { includeDeleted: true })
  const max = rows.reduce((value, row) => Math.max(value, Number(row.sort_order) || 0), 0)
  return max + 1
}

/**
 * 生成照片文件名。
 * @param {object} album 相册
 * @param {string} sourcePath 源路径
 * @param {string} [preferredName] 期望文件名
 * @returns {string} 文件名
 */
function buildPhotoName(album, sourcePath, preferredName) {
  if (typeof preferredName === 'string' && preferredName.trim() !== '') {
    return preferredName.trim()
  }
  const stamp = nowIso().replace(/[^0-9]/g, '').slice(0, 14)
  const extension = pickImageExtension(sourcePath)
  const prefix = (album.name || 'album').replace(/[\\/:*?"<>|\s]/g, '').slice(0, 12)
  return `${prefix}-${stamp}${extension}`
}

/**
 * 取图片扩展名。
 * @param {string} path 文件路径
 * @returns {string} 扩展名
 */
function pickImageExtension(path) {
  const name = String(path).replace(/\\/g, '/').split('?')[0]
  const dot = name.lastIndexOf('.')
  if (dot <= 0) {
    return '.jpg'
  }
  const extension = name.slice(dot).toLowerCase()
  return IMAGE_EXTENSIONS.indexOf(extension) >= 0 ? extension : '.jpg'
}

/**
 * 猜测 MIME 类型（只用于展示，不做内容校验）。
 * @param {string} path 文件路径
 * @returns {string} MIME
 */
function guessMimeType(path) {
  const extension = pickImageExtension(path)
  if (extension === '.png') {
    return 'image/png'
  }
  if (extension === '.webp') {
    return 'image/webp'
  }
  if (extension === '.heic') {
    return 'image/heic'
  }
  return 'image/jpeg'
}

/**
 * 校验 Repository 集合。
 * @param {object} repositories Repository 集合
 * @returns {void}
 */
function assertRepositories(repositories) {
  if (!repositories || !repositories.albums || !repositories.photos) {
    throw new DatabaseValidationError('相册服务需要 repositories（albums/photos）', {
      field: 'repositories'
    })
  }
}

/**
 * 取 FileManager。
 * @param {object} repositories Repository 集合
 * @param {string} action 操作名
 * @returns {object} FileManager
 */
function requireFileManager(repositories, action) {
  const fileManager = repositories.photos ? repositories.photos.fileManager : null
  if (!fileManager) {
    throw new DatabaseValidationError(`当前环境不支持本地文件操作，无法${action}`, {
      field: 'fileManager'
    })
  }
  return fileManager
}
