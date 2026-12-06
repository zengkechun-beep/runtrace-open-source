/**
 * EventUpdateRepository / AppSettingsRepository 测试（真实 SQLite 文件）。
 */

import assert from 'node:assert/strict'
import { after, before, describe, test } from 'node:test'

import { DatabaseError, DatabaseValidationError } from '../../../db/utils/errors.js'
import { cleanupTempDirs } from '../../support/temp-db.js'
import { createRepositoryScene, seedEvent } from '../../support/repository-fixture.js'

let scene
let repos

before(async () => {
  scene = await createRepositoryScene({ prefix: 'runtrace-updates-' })
  repos = scene.repos
})

after(async () => {
  await scene.close()
  cleanupTempDirs()
})

describe('EventUpdateRepository', () => {
  test('新增赛事动态并保留来源与来源链接', async () => {
    const event = await seedEvent(repos, { name: '动态赛事', city: '北京' })
    const update = await repos.eventUpdates.createUpdate({
      event_id: event.id,
      title: '报名开启',
      content: '2026 北马报名将于 8 月 1 日开启。',
      update_type: 'registration',
      published_at: '2026-07-20T02:00:00.000Z',
      source: '官方公众号',
      source_url: 'https://example.com/news/1'
    })
    assert.equal(update.source, '官方公众号')
    assert.equal(update.source_url, 'https://example.com/news/1')
    assert.equal(update.update_type, 'registration')
  })

  test('按赛事查询动态，按发布时间倒序', async () => {
    const event = await seedEvent(repos, { name: '动态排序赛事', city: '上海' })
    await repos.eventUpdates.createUpdate({
      event_id: event.id,
      title: '旧动态',
      content: '旧内容',
      update_type: 'announcement',
      published_at: '2026-01-01T00:00:00.000Z'
    })
    await repos.eventUpdates.createUpdate({
      event_id: event.id,
      title: '新动态',
      content: '新内容',
      update_type: 'schedule',
      published_at: '2026-06-01T00:00:00.000Z'
    })

    const list = await repos.eventUpdates.findByEvent(event.id)
    assert.equal(list.length, 2)
    assert.equal(list[0].title, '新动态')
    assert.equal(await repos.eventUpdates.countByEvent(event.id), 2)
  })

  test('按动态类型筛选与删除动态', async () => {
    const event = await seedEvent(repos, { name: '动态类型赛事', city: '广州' })
    const routeUpdate = await repos.eventUpdates.createUpdate({
      event_id: event.id,
      title: '路线调整',
      content: '起终点调整。',
      update_type: 'route',
      published_at: '2026-05-01T00:00:00.000Z'
    })
    await repos.eventUpdates.createUpdate({
      event_id: event.id,
      title: '其他公告',
      content: '其他内容',
      update_type: 'other',
      published_at: '2026-05-02T00:00:00.000Z'
    })

    const routes = await repos.eventUpdates.findByEvent(event.id, { updateType: 'route' })
    assert.equal(routes.length, 1)
    assert.equal(routes[0].id, routeUpdate.id)

    const byType = await repos.eventUpdates.findByType('route')
    assert.equal(byType.some((row) => row.id === routeUpdate.id), true)

    const deleted = await repos.eventUpdates.deleteUpdate(routeUpdate.id)
    assert.equal(deleted.deleted, true)
    assert.equal(await repos.eventUpdates.findById(routeUpdate.id), null)
  })

  test('非法动态类型与空标题被拒绝', async () => {
    const event = await seedEvent(repos, { name: '动态校验赛事', city: '成都' })
    await assert.rejects(
      () =>
        repos.eventUpdates.createUpdate({
          event_id: event.id,
          title: '非法类型',
          content: '内容',
          update_type: 'gossip'
        }),
      (error) => error instanceof DatabaseError
    )
    await assert.rejects(
      () =>
        repos.eventUpdates.createUpdate({
          event_id: event.id,
          title: '',
          content: '内容',
          update_type: 'other'
        }),
      (error) => error instanceof DatabaseValidationError
    )
  })
})

describe('AppSettingsRepository', () => {
  test('设置并读取字符串配置', async () => {
    await repos.appSettings.setValue('theme', 'dark')
    assert.equal(await repos.appSettings.getValue('theme'), 'dark')

    const row = await repos.appSettings.getSetting('theme')
    assert.equal(row.key, 'theme')
    assert.equal(row.value, 'dark')
    assert.ok(row.updated_at)
  })

  test('重复设置同一键会更新而不是插入新行', async () => {
    await repos.appSettings.setValue('unit', 'km')
    await repos.appSettings.setValue('unit', 'mile')

    assert.equal(await repos.appSettings.getValue('unit'), 'mile')
    assert.equal(await repos.appSettings.count({ key: 'unit' }), 1)
  })

  test('JSON 配置可以保存并解析回对象', async () => {
    const payload = { fontSize: 16, showMap: true, tags: ['全马', '半马'] }
    await repos.appSettings.setJson('display', payload)
    assert.deepEqual(await repos.appSettings.getJson('display'), payload)

    const raw = await repos.appSettings.getValue('display')
    assert.equal(typeof raw, 'string')
    assert.deepEqual(JSON.parse(raw), payload)
  })

  test('JSON 解析失败时抛出明确错误，不静默返回错误数据', async () => {
    await repos.appSettings.setValue('broken', '{ 不是 JSON')
    await assert.rejects(
      () => repos.appSettings.getJson('broken'),
      (error) => error instanceof DatabaseValidationError
    )
    assert.equal(await repos.appSettings.getJson('missing-key', { fallback: true }).then((value) => value.fallback), true)
  })

  test('列出全部配置、判断存在与删除配置', async () => {
    await repos.appSettings.setValue('a-key', '1')
    await repos.appSettings.setValue('b-key', '2')

    const list = await repos.appSettings.listSettings()
    const keys = list.map((row) => row.key)
    assert.equal(keys.includes('a-key'), true)
    assert.equal(keys.includes('b-key'), true)
    assert.deepEqual(keys, [...keys].sort())

    assert.equal(await repos.appSettings.hasSetting('a-key'), true)
    const removed = await repos.appSettings.deleteSetting('a-key')
    assert.equal(removed.deleted, true)
    assert.equal(await repos.appSettings.hasSetting('a-key'), false)
    const again = await repos.appSettings.deleteSetting('a-key')
    assert.equal(again.deleted, false)
    assert.equal(again.key, 'a-key')
  })

  test('非字符串值被拒绝，键必须是非空字符串', async () => {
    await assert.rejects(
      () => repos.appSettings.setValue('number-key', 42),
      (error) => error instanceof DatabaseValidationError
    )
    await assert.rejects(
      () => repos.appSettings.getSetting(''),
      (error) => error instanceof DatabaseValidationError
    )
  })
})
