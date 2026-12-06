/**
 * CertificateRepository：完赛证书（一条成绩可以关联多个证书文件）。
 *
 * 规则：
 * - 文件保存在 App 私有目录，SQLite 只存路径与元数据；
 * - 删除证书 = 先提交数据库删除，再清理物理文件；
 * - 证书是用户自己上传或保存的文件，不能描述成平台已核验的官方证书。
 */

import { DatabaseValidationError, ERROR_CODES } from '../utils/errors.js'
import { nowIso } from '../utils/time.js'
import { BaseRepository } from './base-repository.js'

export class CertificateRepository extends BaseRepository {
  /**
   * @param {object} options
   * @param {import('../database.js').Database} options.db 数据库实例
   * @param {import('../services/file-manager.js').FileManager} [options.fileManager] 文件管理服务
   */
  constructor({ db, fileManager = null }) {
    super({ db, table: 'certificates' })
    this.fileManager = fileManager
  }

  /**
   * 添加证书记录。
   * @param {object} data 证书字段（record_id、file_path 必填）
   * @returns {Promise<object>} 创建后的证书
   */
  async addCertificate(data) {
    return this.insert(data)
  }

  /**
   * 按成绩查询证书。
   * @param {string} recordId 成绩 ID
   * @returns {Promise<Array<object>>} 证书列表（按创建时间升序）
   */
  async findByRecord(recordId) {
    return this.findAll({
      where: { record_id: recordId },
      orderBy: [['created_at', 'ASC']]
    })
  }

  /**
   * 查询证书文件路径。
   * @param {string} id 证书 ID
   * @returns {Promise<string>} 文件路径
   */
  async getFilePath(id) {
    const row = await this.findByIdOrFail(id)
    return row.file_path
  }

  /**
   * 检查证书文件是否仍然存在。
   * @param {string} id 证书 ID
   * @returns {Promise<{exists: boolean, size: number, path: string}>} 文件状态
   */
  async checkFile(id) {
    if (!this.fileManager) {
      throw new DatabaseValidationError('检查证书文件需要注入 FileManager', {
        field: 'fileManager',
        code: ERROR_CODES.INVALID_ARGUMENT
      })
    }
    const path = await this.getFilePath(id)
    const info = await this.fileManager.stat(path)
    return { exists: info.exists, size: info.size, path }
  }

  /**
   * 删除证书：先提交数据库，再清理物理文件。
   * @param {string} id 证书 ID
   * @returns {Promise<{certificate: object, cleanup: {deleted: Array<string>, failed: Array<object>}}>} 删除结果
   */
  async deleteCertificate(id) {
    const certificate = await this.findByIdOrFail(id)

    await this.db.transaction(async () => {
      await this.db.run('DELETE FROM "certificates" WHERE "id" = ?', [id])
    })

    if (!this.fileManager) {
      return { certificate, cleanup: { deleted: [], failed: [] } }
    }
    const cleanup = await this.fileManager.deleteMany([certificate.file_path])
    return { certificate, cleanup }
  }

  /**
   * 把一条已存在过的证书行原样写回（文件删除失败后的恢复动作）。
   * @param {object} certificate 原证书行
   * @returns {Promise<object>} 写回后的证书
   */
  async reinstate(certificate) {
    const now = nowIso()
    const sql = [
      'INSERT INTO "certificates" ("id", "record_id", "file_path", "file_name", "file_size",',
      '"mime_type", "certificate_type", "created_at", "updated_at")',
      'VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
    ].join(' ')
    await this.db.run(sql, [
      certificate.id,
      certificate.record_id,
      certificate.file_path,
      certificate.file_name || null,
      certificate.file_size === undefined ? null : certificate.file_size,
      certificate.mime_type || null,
      certificate.certificate_type || null,
      certificate.created_at || now,
      now
    ])
    return this.findById(certificate.id)
  }
  /**
   * 统计某条成绩的证书数量。
   * @param {string} recordId 成绩 ID
   * @returns {Promise<number>} 数量
   */
  async countByRecord(recordId) {
    return this.count({ record_id: recordId })
  }
}

export default CertificateRepository
