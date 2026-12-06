/**
 * 第十五阶段：备份/恢复页面的结构测试。
 *
 * 只做静态结构校验（页面模板、入口与文案），实际备份与恢复行为由
 * backup-service.test.js 用真实 SQLite 与真实文件系统覆盖。
 */

import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'

const ROOT = path.join(import.meta.dirname, '..', '..')

function readFile(relativePath) {
  return fs.readFileSync(path.join(ROOT, relativePath), 'utf8')
}

describe('备份与恢复页面', () => {
  test('备份页面同时包含备份区块与恢复区块', () => {
    const source = readFile('pages/profile/backup.vue')
    assert.match(source, /完整备份/)
    assert.match(source, /创建完整备份/)
    assert.match(source, /从备份恢复/)
    assert.match(source, /刷新备份文件列表/)
    assert.match(source, /确认恢复这份备份/)
    assert.match(source, /备份文件校验未通过/)
    // 备份必须包含照片与证书，而不是只备份数据库
    assert.match(source, /奖牌与真实奖牌照片、赛事相册照片、完赛证书/)
    assert.match(source, /不会上传到任何服务器/)
  })

  test('恢复是会覆盖个人数据的高风险操作，页面必须有明确提醒与二次确认', () => {
    const source = readFile('pages/profile/backup.vue')
    assert.match(source, /恢复会覆盖当前个人数据/)
    assert.match(source, /当前数据库会先留底/)
    assert.match(source, /confirmRestore/)
    assert.match(source, /确认恢复/)
    // 恢复后必须重建启动器（旧数据库连接已关闭）
    assert.match(source, /closeAppDatabase/)
    assert.match(source, /startDatabase/)
  })

  test('备份页面接入了完整备份/恢复服务，而不是自己拼装文件', () => {
    const source = readFile('pages/profile/backup.vue')
    assert.match(source, /from '\.\.\/\.\.\/services\/backup\/backup-service\.js'/)
    assert.match(source, /from '\.\.\/\.\.\/services\/backup\/restore-service\.js'/)
    assert.match(source, /createFullBackup/)
    assert.match(source, /inspectArchive/)
    assert.match(source, /listBackupArchives/)
    assert.match(source, /restoreFullBackup/)
  })

  test('我的页有完整备份入口，且不再显示“未开放”', () => {
    const source = readFile('pages/profile/index.vue')
    assert.match(source, /备份与恢复/)
    assert.doesNotMatch(source, /本版本未开放导出/)
    assert.match(source, /goBackup/)
  })

  test('备份页面已在 pages.json 注册', () => {
    const pagesJson = JSON.parse(readFile('pages.json'))
    const paths = pagesJson.pages.map((page) => page.path)
    assert.ok(paths.includes('pages/profile/backup'))
    const entry = pagesJson.pages.find((page) => page.path === 'pages/profile/backup')
    // 第十七阶段：页面标题与「我的」入口菜单名统一为「完整备份与恢复」
    assert.equal(entry.style.navigationBarTitleText, '完整备份与恢复')
  })

  test('选中备份但信息尚未返回时，不得读取 inspectInfo.manifest', () => {
    const source = readFile('pages/profile/backup.vue')
    // 选择备份会先设置 selected、再异步填充 inspectInfo，中间会渲染一次
    // 只有 selected 的中间态；此时若直接读 inspectInfo.manifest 会抛
    // TypeError: Cannot read property 'manifest' of null（第十六阶段整合发现）。
    assert.match(source, /v-else-if="inspectInfo"/)
    assert.match(source, /正在读取备份信息/)
  })

  test('备份包格式为单文件 ZIP，包含 manifest、数据库与三类图片目录', () => {
    const config = readFile('services/backup/backup-config.js')
    assert.match(config, /BACKUP_ROOT = 'RunTrace_Backup'/)
    assert.match(config, /BACKUP_MANIFEST_NAME = 'manifest\.json'/)
    assert.match(config, /medals/)
    assert.match(config, /albums/)
    assert.match(config, /certificates/)
    assert.match(config, /BACKUP_FILE_EXTENSION = '\.zip'/)
    assert.match(config, /sha256/)
  })
})
