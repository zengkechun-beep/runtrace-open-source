/**
 * AlbumRepository：赛事相册。
 *
 * 删除相册的顺序（任务书要求）：
 * 1. 先取出相册关联照片的文件路径；
 * 2. 在事务中删除相册记录（photos 由外键 ON DELETE CASCADE 级联删除）；
 * 3. 事务提交成功后，才清理物理文件；
 * 4. 文件删除失败必须逐条记录，不能假装成功，也不能在事务提交前提前删除文件。
 */

import { DatabaseValidationError, ERROR_CODES } from '../utils/errors.js'
import { BaseRepository } from './base-repository.js'

export class AlbumRepository extends BaseRepository {
  /**
   * @param {object} options
   * @param {import('../database.js').Database} options.db 数据库实例
   * @param {import('../services/file-manager.js').FileManager} [options.fileManager] 文件管理服务
   */
  constructor({ db, fileManager = null }) {
    super({ db, table: 'albums' })
    this.fileManager = fileManager
  }

  /**
   * 创建相册（可关联赛事、或关联个人完赛记录）。
   * @param {object} data 相册字段（name 必填）
   * @returns {Promise<object>} 创建后的相册
   */
  async createAlbum(data) {
    return this.insert(data)
  }

  /**
   * 按赛事查询相册。
   * @param {string} eventId 赛事 ID
   * @returns {Promise<Array<object>>} 相册列表
   */
  async findByEvent(eventId) {
    return this.findAll({ where: { event_id: eventId }, orderBy: [['created_at', 'ASC']] })
  }

  /**
   * 按完赛记录查询相册。
   * @param {string} recordId 成绩 ID
   * @returns {Promise<Array<object>>} 相册列表
   */
  async findByRecord(recordId) {
    return this.findAll({
      where: { race_record_id: recordId },
      orderBy: [['created_at', 'ASC']]
    })
  }

  /**
   * 修改相册名称。
   * @param {string} id 相册 ID
   * @param {string} name 新名称
   * @returns {Promise<object>} 更新后的相册
   */
  async updateName(id, name) {
    return this.update(id, { name })
  }

  /**
   * 设置相册封面。照片必须属于该相册且未被软删除。
   * @param {string} albumId 相册 ID
   * @param {string|null} photoId 照片 ID（null 表示清空封面）
   * @returns {Promise<object>} 更新后的相册
   */
  async setCover(albumId, photoId) {
    return this.db.transaction(async () => {
      await this.findByIdOrFail(albumId)
      if (photoId === null) {
        return this.update(albumId, { cover_photo_id: null })
      }
      const photo = await this.db.get(
        'SELECT "id", "album_id", "deleted_at" FROM "photos" WHERE "id" = ? LIMIT 1',
        [photoId]
      )
      if (!photo) {
        throw new DatabaseValidationError(`照片不存在：${photoId}`, {
          field: 'cover_photo_id',
          code: ERROR_CODES.FOREIGN_KEY_CONSTRAINT
        })
      }
      if (photo.album_id !== albumId) {
        throw new DatabaseValidationError('照片不属于该相册，不能设为封面', {
          field: 'cover_photo_id',
          code: ERROR_CODES.FOREIGN_KEY_CONSTRAINT
        })
      }
      if (photo.deleted_at !== null && photo.deleted_at !== undefined) {
        throw new DatabaseValidationError('照片已软删除，不能设为封面', {
          field: 'cover_photo_id',
          code: ERROR_CODES.INVALID_ARGUMENT
        })
      }
      return this.update(albumId, { cover_photo_id: photoId })
    })
  }

  /**
   * 统计相册中未被软删除的照片数量。
   * @param {string} albumId 相册 ID
   * @returns {Promise<number>} 照片数量
   */
  async countPhotos(albumId) {
    const row = await this._selectOne(
      `SELECT COUNT(*) AS total FROM "photos"
        WHERE "album_id" = ? AND "deleted_at" IS NULL`,
      [albumId]
    )
    return row ? Number(row.total) : 0
  }

  /**
   * 删除相册：先提交数据库，再清理物理文件。
   * @param {string} id 相册 ID
   * @returns {Promise<{album: object, photoCount: number, cleanup: {deleted: Array<string>, failed: Array<object>}}>} 删除结果
   */
  async deleteAlbum(id) {
    const fileManager = this._requireFileManager('删除相册')
    const album = await this.findByIdOrFail(id)

    const photos = await this._selectAll(
      'SELECT "id", "file_path", "thumbnail_path" FROM "photos" WHERE "album_id" = ?',
      [id]
    )

    // 事务只负责数据库：删除相册记录，photos 由外键级联删除
    await this.db.transaction(async () => {
      await this.db.run('DELETE FROM "albums" WHERE "id" = ?', [id])
    })

    // 数据库提交成功后才删除文件
    const paths = photos.flatMap((photo) => [photo.file_path, photo.thumbnail_path])
    const cleanup = await fileManager.deleteMany(paths)

    return { album, photoCount: photos.length, cleanup }
  }

  /**
   * 取文件管理服务，未注入时给出明确错误。
   * @param {string} action 操作描述
   * @returns {object} FileManager
   */
  _requireFileManager(action) {
    if (!this.fileManager) {
      throw new DatabaseValidationError(`${action}需要注入 FileManager（文件清理）`, {
        field: 'fileManager',
        code: ERROR_CODES.INVALID_ARGUMENT
      })
    }
    return this.fileManager
  }
}

export default AlbumRepository
