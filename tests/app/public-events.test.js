import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { createEventsScene } from '../support/events-fixture.js'
import { ensureBundledEvents, updatePublicEvents, API_BASE_KEY } from '../../services/sync/public-events.js'
import { SNAPSHOT_DEFAULT_URL } from '../../services/sync/snapshot-api.js'
import { SNAPSHOT_URL_KEY } from '../../services/sync/snapshot-service.js'
import { loadSyncState } from '../../services/sync/sync-state.js'

const bundled = JSON.parse(readFileSync(new URL('../../static/data/events-seed.json', import.meta.url), 'utf8'))

test('全新安装离线载入真实随包快照，重复初始化不覆盖用户资料', async () => {
  const scene = await createEventsScene({ prefix: 'runtrace-public-seed-' })
  try {
    const first = ensureBundledEvents(scene.repos, bundled)
    const second = ensureBundledEvents(scene.repos, bundled)
    assert.equal(first, second)
    const summary = await first
    assert.equal(summary.total, bundled.items.length)
    assert.ok(await scene.repos.events.count() > 0)
    const custom = await scene.repos.events.createEvent({ name: '我的跑步计划', city: '广州', is_custom: 1, event_status: 'upcoming', verification_status: 'pending' })
    assert.equal(await ensureBundledEvents(scene.repos, bundled), null)
    assert.equal((await scene.repos.events.findById(custom.id)).name, '我的跑步计划')
    assert.equal((await loadSyncState(scene.repos)).lastSyncedAt, bundled.generated_at)
  } finally { await scene.close() }
})

test('没有同步游标但已有服务器赛事时，不用内置旧快照覆盖已有目录', async () => {
  const scene = await createEventsScene({ prefix: 'runtrace-existing-catalogue-' })
  try {
    await scene.repos.events.createEvent({ name: '已有赛事', city: '广州', is_custom: 0, event_status: 'upcoming', verification_status: 'pending' })
    assert.equal(await ensureBundledEvents(scene.repos, bundled), null)
    assert.equal(await scene.repos.events.count(), 1)
  } finally { await scene.close() }
})

test('默认更新直接下载公共快照，不请求开发电脑；并发点击共用同一次更新', async () => {
  const scene = await createEventsScene({ prefix: 'runtrace-default-snapshot-' })
  try {
    const urls = []
    const options = { repositories: scene.repos, transport: async ({ url }) => {
      urls.push(url)
      return { status: 200, body: bundled }
    } }
    const first = updatePublicEvents(options)
    const second = updatePublicEvents(options)
    assert.equal(first, second)
    const summary = await first
    assert.deepEqual(urls, [SNAPSHOT_DEFAULT_URL])
    assert.equal(summary.source, 'snapshot')
    assert.equal(summary.lastSyncedAt, bundled.generated_at)
    assert.equal(await scene.repos.events.count(), bundled.items.filter(x => !x.deleted).length)
  } finally { await scene.close() }
})

test('可使用自定义快照；下载失败保持已有赛事及同步版本', async () => {
  const scene = await createEventsScene({ prefix: 'runtrace-snapshot-failure-' })
  try {
    await ensureBundledEvents(scene.repos, bundled)
    await scene.repos.appSettings.setValue(SNAPSHOT_URL_KEY, 'https://example.com/public.json')
    const before = await loadSyncState(scene.repos)
    const count = await scene.repos.events.count()
    await assert.rejects(updatePublicEvents({ repositories: scene.repos, transport: async ({ url }) => {
      assert.equal(url, 'https://example.com/public.json')
      throw new Error('timeout')
    } }))
    assert.equal(await scene.repos.events.count(), count)
    assert.deepEqual(await loadSyncState(scene.repos), before)
    const result = await updatePublicEvents({ repositories: scene.repos, transport: async () => ({ status: 200, body: bundled }) })
    assert.equal(result.source, 'snapshot', '失败后仍能正常重试')
  } finally { await scene.close() }
})

test('明确配置自建接口后使用该接口；接口网络失败可回退快照', async () => {
  const scene = await createEventsScene({ prefix: 'runtrace-custom-api-' })
  try {
    await scene.repos.appSettings.setValue(API_BASE_KEY, 'https://example.com')
    const urls = []
    const result = await updatePublicEvents({ repositories: scene.repos, transport: async ({ url }) => {
      urls.push(url)
      if (url.startsWith('https://example.com/')) throw new Error('timeout')
      return { status: 200, body: bundled }
    } })
    assert.equal(urls.length, 2)
    assert.ok(urls[0].startsWith('https://example.com/api/v1/sync/events'))
    assert.equal(urls[1], SNAPSHOT_DEFAULT_URL)
    assert.equal(result.source, 'snapshot')
  } finally { await scene.close() }
})
