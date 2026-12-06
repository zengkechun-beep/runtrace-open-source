/**
 * FileManager：本地文件生命周期管理（照片、证书、奖牌、备份之外的业务文件）。
 *
 * 为什么需要它：
 * - SQLite 事务不能回滚文件系统操作，所以文件操作必须有统一的执行顺序与失败追踪；
 * - 12 个 Repository 不允许各自实现复制、删除逻辑；
 * - 生产代码不允许直接使用 Node fs，只能通过驱动层的文件接口。
 *
 * 安全边界：
 * - 只允许操作 App 私有目录（默认 `_doc`）之内的文件；
 * - 不允许仅凭文件名判断文件身份（路径必须落在私有目录内，且导入时生成唯一路径避免覆盖）。
 */

import { DatabaseError, DatabaseValidationError, ERROR_CODES } from '../utils/errors.js'
import { baseName, isInsideDirectory, joinPath, normalizePath, parentDirectory } from '../utils/paths.js'

/** App 私有目录（plus.io 的 _doc） */
export const PRIVATE_ROOT = '_doc'

/**
 * 生成本次失败记录。
 * @param {string} path 路径
 * @param {*} error 原始错误
 * @returns {{path: string, message: string, code: string}} 失败记录
 */
function toFailure(path, error) {
  return {
    path,
    message: error && error.message ? error.message : String(error),
    code: error && error.code ? error.code : ERROR_CODES.FILE_OPERATION_FAILED
  }
}

export class FileManager {
  /**
   * @param {object} options
   * @param {object} options.driver 已实现文件接口的驱动（Node 或 plus）
   * @param {string} [options.privateRoot] 允许操作的私有目录前缀
   * @param {object} [options.logger] 日志对象
   */
  constructor({ driver, privateRoot = PRIVATE_ROOT, logger = console } = {}) {
    if (!driver || typeof driver.copyFile !== 'function') {
      throw new DatabaseValidationError('FileManager 需要一个实现了文件接口的驱动', {
        field: 'driver'
      })
    }
    this.driver = driver
    this.privateRoot = normalizePath(privateRoot)
    this.logger = logger || console
  }

  /**
   * 归一化路径。
   * @param {string} path 路径
   * @returns {string} 归一化后的路径
   */
  normalize(path) {
    return normalizePath(path)
  }

  /**
   * 判断路径是否位于私有目录内。
   * @param {string} path 路径
   * @returns {boolean} 是否允许操作
   */
  isPrivatePath(path) {
    try {
      return isInsideDirectory(normalizePath(path), this.privateRoot)
    } catch (error) {
      return false
    }
  }

  /**
   * 校验路径位于私有目录内。
   * @param {string} path 路径
   * @param {string} [field] 出错时的字段名
   * @returns {string} 归一化后的路径
   */
  assertPrivatePath(path, field = 'path') {
    const normalized = normalizePath(path)
    if (!isInsideDirectory(normalized, this.privateRoot)) {
      throw new DatabaseValidationError(`不允许操作私有目录之外的文件：${normalized}`, {
        field,
        code: ERROR_CODES.FILE_OPERATION_FAILED
      })
    }
    return normalized
  }

  /**
   * 确保目录存在。
   * @param {string} directory 目录
   * @returns {Promise<string>} 目录路径
   */
  async ensureDirectory(directory) {
    const target = this.assertPrivatePath(directory, 'directory')
    await this._call('创建目录', 'ensureDir', async () => this.driver.ensureDir(target))
    return target
  }

  /**
   * 判断文件（或目录）是否存在。
   * @param {string} path 路径
   * @returns {Promise<boolean>} 是否存在
   */
  async exists(path) {
    const target = this.assertPrivatePath(path)
    return Boolean(await this.driver.fileExists(target))
  }

  /**
   * 读取文件状态。
   * @param {string} path 路径
   * @returns {Promise<{exists: boolean, size: number, isDirectory: boolean}>} 状态
   */
  async stat(path) {
    const target = this.assertPrivatePath(path)
    return this._call('读取文件信息', 'stat', async () => this.driver.fileStat(target))
  }

  /**
   * 文件大小（不存在时返回 0）。
   * @param {string} path 路径
   * @returns {Promise<number>} 字节数
   */
  async fileSize(path) {
    const info = await this.stat(path)
    return info.exists ? info.size : 0
  }

  /**
   * 复制文件（目标已存在时覆盖）。
   * @param {string} source 源路径
   * @param {string} destination 目标路径
   * @returns {Promise<{source: string, destination: string}>} 复制结果
   */
  async copyFile(source, destination) {
    const from = this.assertPrivatePath(source, 'source')
    const to = this.assertPrivatePath(destination, 'destination')
    await this.ensureDirectory(parentDirectory(to))
    await this._call(`复制文件 ${from} → ${to}`, 'copy', async () =>
      this.driver.copyFile(from, to)
    )
    return { source: from, destination: to }
  }

  /**
   * 移动文件（驱动没有 rename，用复制 + 删除实现）。
   * @param {string} source 源路径
   * @param {string} destination 目标路径
   * @returns {Promise<{source: string, destination: string}>} 移动结果
   */
  async moveFile(source, destination) {
    const result = await this.copyFile(source, destination)
    await this.deleteFile(result.source)
    return result
  }

  /**
   * 列出目录下的文件条目（目录不存在时返回空数组）。
   * @param {string} directory 目录路径
   * @returns {Promise<Array<{name: string, path: string, size: number, isDirectory: boolean}>>} 条目
   */
  async listFiles(directory) {
    const target = this.assertPrivatePath(directory)
    return this._call(`列出目录 ${target}`, 'listDir', async () => this.driver.listDir(target))
  }

  /**
   * 读取文件全部字节。
   *
   * 备份需要把数据库与图片读成二进制再打包，这里只做路径安全校验后委托驱动，
   * 不在 FileManager 里重复实现平台差异。
   *
   * @param {string} path 路径
   * @returns {Promise<Uint8Array>} 文件字节
   */
  async readFile(path) {
    const target = this.assertPrivatePath(path)
    if (typeof this.driver.readFile !== 'function') {
      throw new DatabaseError('当前数据库驱动不支持读取文件内容', {
        code: ERROR_CODES.UNSUPPORTED_ENV,
        details: { path: target }
      })
    }
    return this._call(`读取文件 ${target}`, 'readFile', async () => this.driver.readFile(target))
  }

  /**
   * 写入文件（覆盖），父目录由驱动创建。
   * @param {string} path 路径
   * @param {Uint8Array|number[]} content 文件字节
   * @returns {Promise<{path: string, size: number}>} 写入结果
   */
  async writeFile(path, content) {
    const target = this.assertPrivatePath(path)
    if (typeof this.driver.writeFile !== 'function') {
      throw new DatabaseError('当前数据库驱动不支持写入文件内容', {
        code: ERROR_CODES.UNSUPPORTED_ENV,
        details: { path: target }
      })
    }
    const bytes = content instanceof Uint8Array ? content : Uint8Array.from(content || [])
    await this._call(`写入文件 ${target}`, 'writeFile', async () =>
      this.driver.writeFile(target, bytes)
    )
    return { path: target, size: bytes.length }
  }

  /**
   * 删除单个文件（文件不存在时视为成功）。
   * @param {string} path 路径
   * @returns {Promise<{deleted: boolean, path: string}>} 删除结果
   */
  async deleteFile(path) {
    const target = this.assertPrivatePath(path)
    await this._call(`删除文件 ${target}`, 'delete', async () => this.driver.deleteFile(target))
    return { deleted: true, path: target }
  }

  /**
   * 删除空目录（目录不存在时视为成功）。
   *
   * 只删空目录：调用方负责先删里面文件，避免误删还有内容的目录。
   *
   * @param {string} directory 目录路径
   * @returns {Promise<{removed: boolean, path: string}>} 删除结果
   */
  async removeDirectory(directory) {
    const target = this.assertPrivatePath(directory)
    if (typeof this.driver.removeDirectory !== 'function') {
      throw new DatabaseError('当前数据库驱动不支持删除目录', {
        code: ERROR_CODES.DB_UNSUPPORTED_ENV,
        details: { directory: target }
      })
    }
    await this._call(`删除目录 ${target}`, 'delete', async () =>
      this.driver.removeDirectory(target)
    )
    return { removed: true, path: target }
  }

  /**
   * 批量删除文件。
   *
   * 不抛出第一个错误，而是逐条尝试并返回失败清单，
   * 以便调用方在数据库提交后记录「哪些文件没删掉」，而不是假装删除成功。
   *
   * @param {Array<string|null|undefined>} paths 路径列表
   * @returns {Promise<{deleted: Array<string>, failed: Array<{path: string, message: string, code: string}>}>} 结果
   */
  async deleteMany(paths) {
    if (!Array.isArray(paths)) {
      throw new DatabaseValidationError('deleteMany 需要路径数组', { field: 'paths' })
    }
    const unique = []
    const seen = new Set()
    for (const path of paths) {
      if (path === null || path === undefined || path === '') {
        continue
      }
      const normalized = normalizePath(path)
      if (seen.has(normalized)) {
        continue
      }
      seen.add(normalized)
      unique.push(normalized)
    }

    const deleted = []
    const failed = []
    for (const path of unique) {
      try {
        await this.deleteFile(path)
        deleted.push(path)
      } catch (error) {
        const failure = toFailure(path, error)
        failed.push(failure)
        this.logger.warn(`[RunTrace] 文件删除失败：${failure.path}（${failure.message}）`)
      }
    }
    return { deleted, failed }
  }

  /**
   * 生成不冲突的目标路径：重名时追加 -1、-2 …
   * @param {string} directory 目标目录
   * @param {string} fileName 期望文件名
   * @returns {Promise<string>} 可用的目标路径
   */
  async buildUniquePath(directory, fileName) {
    const dir = this.assertPrivatePath(directory, 'directory')
    if (typeof fileName !== 'string' || fileName.trim().length === 0) {
      throw new DatabaseValidationError('文件名不能为空', { field: 'fileName' })
    }
    const safeName = baseName(fileName)
    const dot = safeName.lastIndexOf('.')
    const stem = dot > 0 ? safeName.slice(0, dot) : safeName
    const extension = dot > 0 ? safeName.slice(dot) : ''

    let candidate = joinPath(dir, safeName)
    let index = 0
    while (await this.exists(candidate)) {
      index += 1
      candidate = joinPath(dir, `${stem}-${index}${extension}`)
      if (index > 1000) {
        throw new DatabaseError(`无法为 ${safeName} 生成不冲突的文件名`, {
          code: ERROR_CODES.FILE_OPERATION_FAILED
        })
      }
    }
    return candidate
  }

  /**
   * 把文件导入私有目录（不覆盖已有文件）。
   * @param {string} sourcePath 源文件（必须已在私有目录内，例如拍照后由 App 写入临时目录）
   * @param {string} targetDirectory 目标目录
   * @param {object} [options]
   * @param {string} [options.preferredName] 期望文件名
   * @returns {Promise<{path: string, size: number}>} 导入结果
   */
  async importFile(sourcePath, targetDirectory, { preferredName } = {}) {
    const source = this.assertPrivatePath(sourcePath, 'sourcePath')
    const sourceStat = await this.stat(source)
    if (!sourceStat.exists || sourceStat.isDirectory) {
      throw new DatabaseError(`待导入的文件不存在：${source}`, {
        code: ERROR_CODES.FILE_OPERATION_FAILED
      })
    }
    const directory = await this.ensureDirectory(targetDirectory)
    const name = preferredName || baseName(source)
    const destination = await this.buildUniquePath(directory, name)
    await this.copyFile(source, destination)
    return { path: destination, size: sourceStat.size }
  }

  /**
   * 统一包装驱动文件调用，把底层错误转成 DatabaseError。
   * @param {string} description 操作描述
   * @param {string} action 动作名
   * @param {() => Promise<*>} executor 驱动调用
   * @returns {Promise<*>} 驱动返回值
   */
  async _call(description, action, executor) {
    try {
      return await executor()
    } catch (error) {
      if (error instanceof DatabaseError) {
        throw error
      }
      throw new DatabaseError(`${description}失败：${error && error.message ? error.message : ''}`.trim(), {
        code: ERROR_CODES.FILE_OPERATION_FAILED,
        details: { action },
        cause: error
      })
    }
  }
}

export default FileManager
