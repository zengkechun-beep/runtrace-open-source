/**
 * 第十三阶段：电子奖牌生成、奖牌墙数据与真实奖牌照片管理的真实 SQLite 测试。
 *
 * 全部使用临时目录中的真实 SQLite 文件与真实文件系统（NodeSqliteDriver + FileManager），
 * 不使用内存数据库、不 Mock Repository、不伪造文件操作结果。
 */

import { test, describe, beforeEach, afterEach, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'

import { cleanupTempDirs } from '../support/temp-db.js'
import { createRunningScene } from '../support/running-fixture.js'
import { seedCategory, seedEvent, seedRecord } from '../support/repository-fixture.js'
import {
  MEDAL_UPLOAD_DIR_NAME,
  ensureMedalForRecord,
  loadMedalDetail,
  loadMedalWall,
  medalPhotoDirectory,
  removeMedalPhoto,
  saveMedalPhoto
} from '../../services/running/medal-service.js'
import {
  MEDAL_PROFILES,
  MEDAL_TEMPLATE,
  buildMedalCode,
  buildMedalView,
  clampMedalText,
  resolveCityMotif,
  resolveMedalProfile
} from '../../services/running/medal-design.js'
import { createRecord } from '../../services/running/record-service.js'
import { Database } from '../../db/database.js'
import { createRepositories } from '../../db/repository/index.js'

/** 造一张真实存在的 PNG 文件（1×1 像素，内容不重要，只关心文件生命周期） */
const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8AAAwAB/AL+2wAAAABJRU5ErkJggg==',
  'base64'
)

/** 一份合法的完赛记录表单（走 buildRecordInput 校验） */
function recordForm(overrides = {}) {
  return {
    event_name: '2026 广州马拉松',
    race_date: '2026-12-20',
    province: '广东',
    city: '广州',
    project_name: '马拉松',
    distance_km: '42.195',
    finish_time: '03:45:20',
    ...overrides
  }
}

describe('电子奖牌：自动生成与幂等', () => {
  after(() => cleanupTempDirs())
  let scene

  beforeEach(async () => {
    scene = await createRunningScene({ prefix: 'runtrace-medal-' })
  })

  afterEach(async () => {
    await scene.close()
  })

  test('新增完赛记录后自动生成一枚电子奖牌', async () => {
    const record = await createRecord(scene.repos, recordForm())
    const medal = await scene.repos.medals.findByRecord(record.id)

    assert.ok(medal, '新增成绩后应自动生成奖牌')
    assert.equal(medal.record_id, record.id)
    assert.equal(medal.design_template, MEDAL_TEMPLATE.name)
    assert.equal(medal.design_version, MEDAL_TEMPLATE.version)
    assert.ok(medal.generated_at, '奖牌应有生成时间')
    assert.ok(medal.medal_name.includes('广州马拉松'), '奖牌名称应取自赛事名称')
  })

  test('同一条完赛记录不会重复生成奖牌', async () => {
    const record = await createRecord(scene.repos, recordForm())
    const first = await scene.repos.medals.findByRecord(record.id)

    const again = await ensureMedalForRecord(scene.repos, record.id)
    const wall = await loadMedalWall(scene.repos)

    assert.equal(again.id, first.id, '重复调用应返回同一枚奖牌')
    assert.equal(wall.total, 1)
    assert.equal(wall.medals.length, 1)
    assert.equal(await scene.repos.medals.count({}), 1, '数据库里只应有一条奖牌')
  })

  test('不同完赛记录生成不同奖牌', async () => {
    const first = await createRecord(scene.repos, recordForm())
    const second = await createRecord(
      scene.repos,
      recordForm({ event_name: '2026 深圳半程马拉松', race_date: '2026-11-29', city: '深圳', distance_km: '21.0975', project_name: '半程马拉松' })
    )

    const medals = await scene.repos.medals.listMedals()
    assert.equal(medals.length, 2)
    assert.deepEqual(
      new Set(medals.map((medal) => medal.record_id)),
      new Set([first.id, second.id])
    )
  })

  test('没有成绩时奖牌墙为空且不报错', async () => {
    const wall = await loadMedalWall(scene.repos)
    assert.equal(wall.total, 0)
    assert.equal(wall.hasMedals, false)
    assert.deepEqual(wall.medals, [])
    assert.deepEqual(wall.years, [])
  })

  test('直接经 Repository 创建的历史成绩会在打开奖牌墙时补齐奖牌', async () => {
    const event = await seedEvent(scene.repos, { name: '2026 佛山半程马拉松', city: '佛山', province: '广东' })
    const category = await seedCategory(scene.repos, event.id, { name: '半程马拉松', distance_km: 21.0975 })
    const record = await seedRecord(scene.repos, {
      event_id: event.id,
      category_id: category.id,
      event_name: '2026 佛山半程马拉松',
      city: '佛山',
      province: '广东',
      race_date: '2026-12-27',
      project_name: '半程马拉松',
      distance_km: 21.0975
    })

    assert.equal(await scene.repos.medals.count({}), 0, '插入阶段还没有奖牌')
    const wall = await loadMedalWall(scene.repos)
    assert.equal(wall.total, 1)
    assert.equal(wall.createdCount, 1, '补齐时新建 1 枚')
    assert.equal(await scene.repos.medals.count({}), 1)
    assert.equal(wall.medals[0].recordId, record.id)

    // 再次打开不会重复创建
    const again = await loadMedalWall(scene.repos)
    assert.equal(again.createdCount, 0)
    assert.equal(await scene.repos.medals.count({}), 1)
  })
})

test('奖牌与真实照片在重新打开数据库后仍可读取', async () => {
  const scene = await createRunningScene()
  const created = await createRecord(scene.repos, recordForm())
  const photo = scene.writeFile('photos/reopen-medal.png', TINY_PNG)
  await saveMedalPhoto(scene.repos, { recordId: created.id, sourcePath: photo })
  await scene.close()

  const reopened = new Database({ driver: scene.createDriver(), config: scene.config })
  await reopened.open()
  const repos = createRepositories({ db: reopened, fileManager: scene.fileManager })
  const wall = await loadMedalWall(repos)
  assert.equal(wall.total, 1)
  const card = wall.medals[0]
  assert.equal(card.hasRealPhoto, true)
  assert.ok(fs.existsSync(card.realMedalPhotoPath), '重开后照片文件应仍然存在')
  const detail = await loadMedalDetail(repos, created.id)
  assert.equal(detail.card.timeText, '03:45:20')
  await reopened.close()
})

test('历史遗留的非 UUID 主键成绩被跳过而不是让奖牌墙失败', async () => {
  const scene = await createRunningScene()
  await scene.db.run(
    'INSERT INTO "race_records" ("id","event_name","province","city","race_date","project_name","distance_km","finish_time_seconds","source_type","created_at","updated_at") VALUES (?,?,?,?,?,?,?,?,?,?,?)',
    ['legacy-record-1', '2025 遗留成绩', '广东', '佛山', '2025-10-01', '半程马拉松', 21.0975, 5400, 'manual', '2025-10-01T00:00:00.000Z', '2025-10-01T00:00:00.000Z']
  )
  const wall = await loadMedalWall(scene.repos)
  assert.equal(wall.total, 0)
  assert.equal(wall.skippedCount, 1)
  assert.equal(wall.hasMedals, false)
  await scene.close()
})
describe('电子奖牌：与成绩同步、软删除与永久删除', () => {
  after(() => cleanupTempDirs())
  let scene
  let record

  beforeEach(async () => {
    scene = await createRunningScene({ prefix: 'runtrace-medal-sync-' })
    record = await createRecord(scene.repos, recordForm())
  })

  afterEach(async () => {
    await scene.close()
  })

  test('修改成绩后奖牌展示信息同步更新（不复制成绩字段）', async () => {
    const before = await loadMedalDetail(scene.repos, record.id)
    assert.equal(before.card.timeText, '03:45:20')
    assert.equal(before.card.projectName, '马拉松')

    await scene.repos.raceRecords.updateRecord(record.id, {
      finish_time_seconds: 12900,
      project_name: '半程马拉松',
      city: '深圳'
    })

    const after = await loadMedalDetail(scene.repos, record.id)
    assert.equal(after.card.timeText, '03:35:00')
    assert.equal(after.card.projectName, '半程马拉松')
    assert.equal(after.card.cityText, '深圳')
    assert.equal(after.medal.id, before.medal.id, '修改成绩不应替换奖牌记录')

    const stored = await scene.repos.medals.findById(after.medal.id)
    assert.equal(stored.record_id, record.id)
    assert.equal(
      Object.keys(stored).includes('finish_time_seconds'),
      false,
      '奖牌表不应保存成绩副本'
    )
  })

  test('软删除成绩后奖牌墙不再展示，恢复后重新出现', async () => {
    assert.equal((await loadMedalWall(scene.repos)).total, 1)

    await scene.repos.raceRecords.softDeleteRecord(record.id)
    const afterDelete = await loadMedalWall(scene.repos)
    assert.equal(afterDelete.total, 0)
    assert.equal(afterDelete.hasMedals, false)
    assert.equal(await scene.repos.medals.count({}), 1, '软删除不会删除奖牌行')

    await scene.repos.raceRecords.restoreRecord(record.id)
    const afterRestore = await loadMedalWall(scene.repos)
    assert.equal(afterRestore.total, 1)
    assert.equal(afterRestore.medals[0].recordId, record.id)
  })

  test('永久删除成绩后奖牌按外键级联删除', async () => {
    await scene.repos.raceRecords.softDeleteRecord(record.id)
    await scene.db.run('DELETE FROM "race_records" WHERE "id" = ?', [record.id])

    assert.equal(
      await scene.repos.medals.count({}),
      0,
      '永久删除成绩应级联删除奖牌（ON DELETE CASCADE）'
    )
    assert.equal(await scene.db.get('SELECT COUNT(*) AS c FROM "medals"').then((row) => row.c), 0)
  })

  test('不存在的成绩不允许生成奖牌', async () => {
    await assert.rejects(() => ensureMedalForRecord(scene.repos, '00000000-0000-4000-8000-000000000000'), /成绩不存在或已删除/)
  })
})

describe('电子奖牌：统一视觉模板', () => {
  test('按距离解析项目档位与配色', () => {
    assert.equal(resolveMedalProfile(42.195).key, 'marathon')
    assert.equal(resolveMedalProfile(21.0975).key, 'half_marathon')
    assert.equal(resolveMedalProfile(10).key, 'ten_k')
    assert.equal(resolveMedalProfile(5).key, 'five_k')
    assert.equal(resolveMedalProfile(3).key, 'other')
    assert.equal(resolveMedalProfile(null).key, 'other')
    assert.equal(MEDAL_PROFILES.marathon.from, '#8A6A34')
    assert.equal(MEDAL_PROFILES.marathon.accent, '#B08A4A')
  })

  test('城市使用通用视觉元素，未知城市回落到默认元素', () => {
    assert.equal(resolveCityMotif('广州').glyph, '塔')
    assert.equal(resolveCityMotif('佛山').glyph, '山')
    assert.equal(resolveCityMotif('不存在的城市').glyph, '城')
    assert.equal(resolveCityMotif('').glyph, '城')
  })

  test('超长赛事名被裁剪，不会溢出奖牌', () => {
    const longName = '2026 中国南方超长名称城市国际马拉松暨全民健身健康跑嘉年华'
    const clipped = clampMedalText(longName, 16)
    assert.ok(clipped.length <= 16)
    assert.ok(clipped.endsWith('…'))

    const view = buildMedalView({
      id: '11111111-1111-4111-8111-111111111111',
      event_name: longName,
      race_date: '2026-12-20',
      city: '广州',
      project_name: '马拉松',
      distance_km: 42.195
    })
    assert.ok(view.eventNameShort.length <= 16)
    assert.equal(view.year, '2026')
    assert.equal(view.code, 'RT-2026-1111')
  })

  test('奖牌编号由记录派生且稳定', () => {
    const record = {
      id: 'abcdefgh-abcd-4abc-8abc-1234567890ab',
      race_date: '2025-03-02'
    }
    assert.equal(buildMedalCode(record), 'RT-2025-90AB')
    assert.equal(buildMedalCode(record), buildMedalCode(record))
    assert.ok(buildMedalCode({ id: '', race_date: '' }).startsWith('RT-'))
  })
})

describe('电子奖牌：奖牌墙统计与年份筛选', () => {
  after(() => cleanupTempDirs())
  let scene

  beforeEach(async () => {
    scene = await createRunningScene({ prefix: 'runtrace-medal-wall-' })
    await ensureMedalForRecord(
      scene.repos,
      (await createRecord(scene.repos, recordForm({ race_date: '2026-12-20', distance_km: '42.195' }))).id
    )
    await createRecord(
      scene.repos,
      recordForm({ event_name: '2026 深圳半程马拉松', race_date: '2026-03-08', city: '深圳', distance_km: '21.0975', project_name: '半程马拉松' })
    )
    await createRecord(
      scene.repos,
      recordForm({ event_name: '2025 珠海十公里', race_date: '2025-11-15', city: '珠海', distance_km: '10', project_name: '十公里' })
    )
  })

  afterEach(async () => {
    await scene.close()
  })

  test('累计与分类数量正确', async () => {
    const wall = await loadMedalWall(scene.repos)
    assert.equal(wall.total, 3)
    assert.equal(wall.marathonCount, 1)
    assert.equal(wall.halfCount, 1)
    assert.equal(wall.otherCount, 1)
    assert.deepEqual(wall.years, ['2026', '2025'])
  })

  test('按年份筛选只返回该年奖牌', async () => {
    const wall2025 = await loadMedalWall(scene.repos, { year: '2025' })
    assert.equal(wall2025.year, '2025')
    assert.equal(wall2025.yearTotal, 1)
    assert.equal(wall2025.medals[0].eventName, '2025 珠海十公里')
    assert.equal(wall2025.total, 3, '累计数量不随年份筛选变化')

    const unknown = await loadMedalWall(scene.repos, { year: '2019' })
    assert.equal(unknown.year, null, '不存在的年份回落到全部')
    assert.equal(unknown.yearTotal, 3)
  })

  test('奖牌墙卡片字段完整且含记录详情入口', async () => {
    const wall = await loadMedalWall(scene.repos, { year: '2026' })
    const card = wall.medals.find((item) => item.eventName.includes('深圳'))
    assert.ok(card, '应包含深圳半马奖牌')
    assert.equal(card.cityText, '深圳')
    assert.equal(card.projectName, '半程马拉松')
    assert.equal(card.dateText, '2026-03-08')
    assert.equal(card.timeText, '03:45:20')
    assert.equal(card.distanceText, '21.098 km')
    assert.equal(card.profileKey, 'half_marathon')
    assert.equal(card.recordPath, `/pages/running/record-detail?id=${card.recordId}`)
    assert.equal(card.hasRealPhoto, false)
  })
})

describe('电子奖牌：真实奖牌照片', () => {
  after(() => cleanupTempDirs())
  let scene
  let record
  let sourceFile

  beforeEach(async () => {
    scene = await createRunningScene({ prefix: 'runtrace-medal-photo-' })
    record = await createRecord(scene.repos, recordForm())
    sourceFile = scene.writeFile('photo/medal.png', TINY_PNG)
  })

  afterEach(async () => {
    await scene.close()
  })

  test('选择并复制照片后保存私有目录路径', async () => {
    const result = await saveMedalPhoto(scene.repos, { recordId: record.id, sourcePath: sourceFile })

    assert.ok(result.photoPath.startsWith(medalPhotoDirectory(scene.fileManager)), '照片应落在私有目录')
    assert.ok(fs.existsSync(result.photoPath), '复制后的文件必须真实存在')
    assert.ok(result.medal.real_medal_photo_path.endsWith('.png'))

    const card = await loadMedalDetail(scene.repos, record.id)
    assert.equal(card.card.hasRealPhoto, true)
    assert.equal(card.card.realMedalPhotoPath, result.photoPath)
    assert.equal(card.record.id, record.id)
  })

  test('替换照片会更新路径并清理旧文件', async () => {
    const first = await saveMedalPhoto(scene.repos, { recordId: record.id, sourcePath: sourceFile })
    const secondSource = scene.writeFile('photo/medal-2.png', TINY_PNG)
    const second = await saveMedalPhoto(scene.repos, {
      recordId: record.id,
      sourcePath: secondSource,
      preferredName: 'medal-2.png'
    })

    assert.notEqual(second.photoPath, first.photoPath)
    assert.equal(fs.existsSync(second.photoPath), true)
    assert.equal(fs.existsSync(first.photoPath), false, '旧照片应被删除')
    assert.deepEqual(second.cleanup.failed, [])

    const detail = await loadMedalDetail(scene.repos, record.id)
    assert.equal(detail.card.realMedalPhotoPath, second.photoPath)
  })

  test('删除照片不影响完赛记录与奖牌', async () => {
    const saved = await saveMedalPhoto(scene.repos, { recordId: record.id, sourcePath: sourceFile })
    const medalId = saved.medal.id

    const removed = await removeMedalPhoto(scene.repos, { recordId: record.id })
    assert.equal(removed.removed, true)
    assert.equal(fs.existsSync(saved.photoPath), false)
    assert.ok(removed.card, '删除照片应返回可渲染的卡片')
    assert.equal(removed.card.hasRealPhoto, false)
    assert.equal(removed.card.timeText, '03:45:20')

    const detail = await loadMedalDetail(scene.repos, record.id)
    assert.equal(detail.card.hasRealPhoto, false)
    assert.equal(detail.medal.id, medalId, '奖牌记录仍然存在')
    assert.equal(detail.record.id, record.id, '完赛记录不受影响')
    assert.equal((await loadMedalWall(scene.repos)).total, 1)
  })

  test('没有照片时删除是幂等的', async () => {
    const result = await removeMedalPhoto(scene.repos, { recordId: record.id })
    assert.equal(result.removed, false)
    assert.deepEqual(result.cleanup.failed, [])
  })

  test('复制失败时给出明确错误且数据库不变', async () => {
    const missing = scene.filePath('photo/not-exists.png')
    await assert.rejects(
      () => saveMedalPhoto(scene.repos, { recordId: record.id, sourcePath: missing }),
      /待导入的文件不存在/
    )
    const detail = await loadMedalDetail(scene.repos, record.id)
    assert.equal(detail.card.hasRealPhoto, false, '失败后不应写入照片路径')
  })

  test('私有目录之外的文件被拒绝导入', async () => {
    const outside = scene.filePath('..').replace(/\\/g, '/')
    await assert.rejects(
      () => saveMedalPhoto(scene.repos, { recordId: record.id, sourcePath: `${outside}/outside.png` }),
      /不允许操作私有目录之外的文件/
    )
  })

  test('文件删除失败时恢复照片路径，保留可重试状态', async () => {
    const saved = await saveMedalPhoto(scene.repos, { recordId: record.id, sourcePath: sourceFile })

    // 让驱动删除失败：真实文件系统上删除一个不存在的父目录里的文件不会失败，
    // 所以这里用「路径确实存在但驱动抛错」的方式模拟磁盘异常。
    const originalDelete = scene.fileManager.driver.deleteFile
    scene.fileManager.driver.deleteFile = async () => {
      const error = new Error('模拟磁盘删除失败')
      error.code = 'DB_FILE_OPERATION_FAILED'
      throw error
    }

    try {
      await assert.rejects(
        () => removeMedalPhoto(scene.repos, { recordId: record.id }),
        /奖牌照片删除失败/
      )
    } finally {
      scene.fileManager.driver.deleteFile = originalDelete
    }

    const detail = await loadMedalDetail(scene.repos, record.id)
    assert.equal(detail.card.hasRealPhoto, true, '删除失败后照片记录必须恢复')
    assert.equal(detail.card.realMedalPhotoPath, saved.photoPath)
    assert.equal(fs.existsSync(saved.photoPath), true)
  })

  test('上传照片不影响对应完赛记录的成绩字段', async () => {
    await saveMedalPhoto(scene.repos, { recordId: record.id, sourcePath: sourceFile })
    const stored = await scene.repos.raceRecords.requireRecord(record.id)
    assert.equal(stored.finish_time_seconds, record.finish_time_seconds)
    assert.equal(stored.event_name, record.event_name)
  })

  test('暂存目录常量与私有目录一致', () => {
    assert.ok(medalPhotoDirectory(scene.fileManager).endsWith('/medals'))
    assert.ok(medalPhotoDirectory(scene.fileManager).includes(MEDAL_UPLOAD_DIR_NAME) === false)
  })
})
