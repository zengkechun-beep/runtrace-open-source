/**
 * 测试临时文件工具。
 * 每个测试文件在自己的进程中运行，结束后统一清理临时目录。
 */

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const createdDirectories = []

/**
 * 创建临时目录。
 * @param {string} [prefix]
 * @returns {string} 绝对路径
 */
export function createTempDir(prefix = 'runtrace-test-') {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  createdDirectories.push(directory)
  return directory
}

/**
 * 创建指向临时目录内数据库文件的路径（文件本身不创建）。
 * @param {string} [fileName]
 * @returns {string}
 */
export function createTempDbPath(fileName = 'runtrace.db') {
  return path.join(createTempDir(), fileName)
}

/** 清理本进程创建的全部临时目录 */
export function cleanupTempDirs() {
  while (createdDirectories.length > 0) {
    const directory = createdDirectories.pop()
    try {
      // Windows 上 SQLite 关闭后文件句柄可能延迟释放，重试几次再放弃
      fs.rmSync(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })
    } catch (error) {
      console.warn(`[RunTrace-test] 清理临时目录失败：${directory}`, error && error.message)
    }
  }
}
