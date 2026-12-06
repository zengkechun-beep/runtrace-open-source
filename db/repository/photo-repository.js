/**
 * PhotoRepository：赛事照片（文件保存在 App 私有目录，SQLite 只存路径与元数据）。
 *
 * 关键规则：
 * - 软删除保留文件，方便恢复；
 * - 永久删除 = 先提交数据库删除，再删除物理文件；
 * - 删除封面照片时，在同一个事务内清空封面并自动选择下一张有效照片；
 * - 文件删除失败逐条记录，不假装成功。
 */

import { DatabaseValidationError, ERROR_CODES } from '../utils/errors.js'
import { nowIso } from '../utils/time.js'
import { BaseRepository } from './base-repository.js'

const ACTIVE = '"deleted_at" IS NULL'

export class PhotoRepository extends BaseRepository {
  /**
   * @param {object} options
   * @param {import('../database.js').Database} options.db 数据库实例
   * @param {import('../services/file-manager.js').FileManager} [options.fileManager] 文件管理服务
   */
  constructor({ db, fileManager = null }) {
    super({ db, table: 'photos' })
    this.fileManager = fileManager
  }

  /**
   * 添加照片记录（只记录路径与元数据，不存图片二进制）。
   * @param {object} data 照片字段（album_id、file_path 必填）
   * @returns {Promise<object>} 创建后的照片
   */
  async addPhoto(data) {
    return this.insert(data)
  }

  /**
   * 查询相册下的照片（按 sort_order 升序）。
   * @param {string} albumId 相册 ID
   * @param {object} [options]
   * @param {boolean} [options.includeDeleted] 是否包含已软删除照片
   * @param {number} [options.limit] 限制条数
   * @param {number} [options.offset] 跳过条数
   * @returns {Promise<Array<object>>} 照片列表
   */
  async findByAlbum(albumId, { includeDeleted = false, limit, offset } = {}) {
    return this.findAll({
      where: { album_id: albumId },
      orderBy: [
        ['sort_order', 'ASC'],
        ['created_at', 'ASC']
      ],
      limit,
      offset,
      includeDeleted
    })
  }

  /**
   * 修改照片描述。
   * @param {string} id 照片 ID
   * @param {string|null} description 描述
   * @returns {Promise<object>} 更新后的照片
   */
  async updateDescription(id, description) {
    return this.update(id, { description })
  }

  /**
   * 调整相册内照片顺序（同一事务，任一条失败整体回滚）。
   * @param {string} albumId 相册 ID
   * @param {Array<string>} photoIds 按新顺序排列的照片 ID
   * @returns {Promise<Array<object>>} 调整后的照片列表
   */
  async reorder(albumId, photoIds) {
    if (!Array.isArray(photoIds) || photoIds.length === 0) {
      throw new DatabaseValidationError('重新排序需要非空照片 ID 数组', { field: 'photoIds' })
    }
    return this.db.transaction(async () => {
      for (let index = 0; index < photoIds.length; index += 1) {
        const photoId = photoIds[index]
        const photo = await this.db.get(
          'SELECT "id", "album_id" FROM "photos" WHERE "id" = ? LIMIT 1',
          [photoId]
        )
        if (!photo || photo.album_id !== albumId) {
          throw new DatabaseValidationError(`照片不属于该相册：${String(photoId)}`, {
            field: 'photoIds',
            code: ERROR_CODES.INVALID_ARGUMENT
          })
        }
        await this.update(photoId, { sort_order: index })
      }
      return this.findByAlbum(albumId)
    })
  }

  /**
   * 设置相册封面（照片必须属于该相册且未软删除）。
   * @param {string} albumId 相册 ID
   * @param {string|null} photoId 照片 ID，null 表示清空
   * @returns {Promise<object>} 更新后的相册
   */
  async setCover(albumId, photoId) {
    return this.db.transaction(async () => {
      const album = await this.db.get('SELECT "id" FROM "albums" WHERE "id" = ? LIMIT 1', [
        albumId
      ])
      if (!album) {
        throw new DatabaseValidationError(`相册不存在：${String(albumId)}`, {
          field: 'albumId',
          code: ERROR_CODES.NOT_FOUND
        })
      }
      if (photoId !== null) {
        const photo = await this.db.get(
          'SELECT "id", "album_id", "deleted_at" FROM "photos" WHERE "id" = ? LIMIT 1',
          [photoId]
        )
        if (!photo || photo.album_id !== albumId) {
          throw new DatabaseValidationError('照片不属于该相册，不能设为封面', {
            field: 'photoId',
            code: ERROR_CODES.INVALID_ARGUMENT
          })
        }
        if (photo.deleted_at !== null && photo.deleted_at !== undefined) {
          throw new DatabaseValidationError('照片已软删除，不能设为封面', {
            field: 'photoId',
            code: ERROR_CODES.INVALID_ARGUMENT
          })
        }
      }
      await this.db.run(
        'UPDATE "albums" SET "cover_photo_id" = ?, "updated_at" = ? WHERE "id" = ?',
        [photoId, nowIso(), albumId]
      )
      return this.db.get('SELECT * FROM "albums" WHERE "id" = ? LIMIT 1', [albumId])
    })
  }

  /**
   * 软删除照片（文件保留，支持恢复）。
   *
   * 若删除的是相册封面，则在同一个事务内把封面切换到下一张有效照片（没有则为 NULL）。
   *
   * @param {string} id 照片 ID
   * @returns {Promise<{photo: object, coverChanged: boolean, coverPhotoId: string|null}>} 删除结果
   */
  async softDeletePhoto(id) {
    return this.db.transaction(async () => {
      const photo = await this.findActiveById(id)
      if (!photo) {
        throw new DatabaseValidationError(`照片不存在或已删除：${String(id)}`, {
          field: 'id',
          code: ERROR_CODES.NOT_FOUND
        })
      }
      await this.softDelete(id)

      let coverChanged = false
      let coverPhotoId = null
      const album = await this.db.get(
        'SELECT "id", "cover_photo_id" FROM "albums" WHERE "id" = ? LIMIT 1',
        [photo.album_id]
      )
      if (album && album.cover_photo_id === id) {
        coverChanged = true
        coverPhotoId = await this._nextCoverCandidate(photo.album_id, id)
        await this.db.run(
          'UPDATE "albums" SET "cover_photo_id" = ?, "updated_at" = ? WHERE "id" = ?',
          [coverPhotoId, nowIso(), photo.album_id]
        )
      }
      return { photo, coverChanged, coverPhotoId }
    })
  }

  /**
   * 恢复软删除的照片。
   *
   * 若相册当前没有封面，则把这张照片设为封面。
   *
   * @param {string} id 照片 ID
   * @returns {Promise<object>} 恢复后的照片
   */
  async restorePhoto(id) {
    return this.db.transaction(async () => {
      const restored = await this.restore(id)
      const album = await this.db.get(
        'SELECT "id", "cover_photo_id" FROM "albums" WHERE "id" = ? LIMIT 1',
        [restored.album_id]
      )
      if (album && (album.cover_photo_id === null || album.cover_photo_id === undefined)) {
        await this.db.run(
          'UPDATE "albums" SET "cover_photo_id" = ?, "updated_at" = ? WHERE "id" = ?',
          [restored.id, nowIso(), album.id]
        )
      }
      return restored
    })
  }

  /**
   * 永久删除照片：先提交数据库，再删除物理文件。
   * @param {string} id 照片 ID
   * @returns {Promise<{photo: object, cleanup: {deleted: Array<string>, failed: Array<object>}}>} 删除结果
   */
  async permanentDelete(id) {
    if (!this.fileManager) {
      throw new DatabaseValidationError('永久删除照片需要注入 FileManager（文件清理）', {
        field: 'fileManager',
        code: ERROR_CODES.INVALID_ARGUMENT
      })
    }
    const photo = await this.findByIdOrFail(id)
    const paths = [photo.file_path, photo.thumbnail_path]

    await this.db.transaction(async () => {
      const album = await this.db.get(
        'SELECT "id", "cover_photo_id" FROM "albums" WHERE "id" = ? LIMIT 1',
        [photo.album_id]
      )
      if (album && album.cover_photo_id === id) {
        const nextCover = await this._nextCoverCandidate(photo.album_id, id)
        await this.db.run(
          'UPDATE "albums" SET "cover_photo_id" = ?, "updated_at" = ? WHERE "id" = ?',
          [nextCover, nowIso(), photo.album_id]
        )
      }
      await this.db.run('DELETE FROM "photos" WHERE "id" = ?', [id])
    })

    const cleanup = await this.fileManager.deleteMany(paths)
    return { photo, cleanup }
  }

  /**
   * 把一条已存在过的照片行原样写回（文件删除失败后的恢复动作）。
   *
   * 与 insert 不同：保留原始 id、created_at 与 sort_order，避免恢复后排序与创建时间漂移。
   *
   * @param {object} photo 原照片行
   * @returns {Promise<object>} 写回后的照片
   */
  async reinstate(photo) {
    const now = nowIso()
    const sql = [
      'INSERT INTO "photos" ("id", "album_id", "file_path", "thumbnail_path", "file_name",',
      '"file_size", "mime_type", "width", "height", "description", "taken_at",',
      '"sort_order", "created_at", "updated_at", "deleted_at")',
      'VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
    ].join(' ')
    await this.db.run(sql, [
      photo.id,
      photo.album_id,
      photo.file_path,
      photo.thumbnail_path || null,
      photo.file_name || null,
      photo.file_size === undefined ? null : photo.file_size,
      photo.mime_type || null,
      photo.width || null,
      photo.height || null,
      photo.description || null,
      photo.taken_at || null,
      photo.sort_order === undefined ? 0 : photo.sort_order,
      photo.created_at || now,
      now,
      photo.deleted_at || null
    ])
    return this.findById(photo.id)
  }
  /**
   * 统计相册照片数量。
   * @param {string} albumId 相册 ID
   * @param {object} [options]
   * @param {boolean} [options.includeDeleted] 是否包含已软删除照片
   * @returns {Promise<number>} 数量
   */
  async countByAlbum(albumId, { includeDeleted = false } = {}) {
    return this.count({ album_id: albumId }, { includeDeleted })
  }

  /**
   * 选择下一张封面候选照片（排除指定 ID，按 sort_order 升序）。
   * @param {string} albumId 相册 ID
   * @param {string} excludedId 需要排除的照片 ID
   * @returns {Promise<string|null>} 候选照片 ID
   */
  async _nextCoverCandidate(albumId, excludedId) {
    const row = await this._selectOne(
      `SELECT "id" FROM "photos"
        WHERE "album_id" = ? AND "id" <> ? AND ${ACTIVE}
        ORDER BY "sort_order" ASC, "created_at" ASC
        LIMIT 1`,
      [albumId, excludedId]
    )
    return row ? row.id : null
  }
}

export default PhotoRepository
