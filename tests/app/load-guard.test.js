/**
 * 第十七阶段：页面加载守卫（mixins/load-guard.js）回归测试。
 *
 * 守卫用于解决两类真实问题：
 * 1. `onShow` 与用户操作并发触发的加载，旧结果后返回会覆盖新结果；
 * 2. 快速重复触发（连点、反复进出页面）造成的重复查询。
 *
 * 这里直接测 mixin 的纯逻辑（不依赖 Vue 运行时），并检查关键页面确实接入了守卫。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

import loadGuard from '../../mixins/load-guard.js'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')

function read(relativePath) {
  return readFileSync(path.join(root, relativePath), 'utf8')
}

test('loadGuard：初始令牌为 0，beginLoad 递增并返回最新令牌', () => {
  assert.equal(loadGuard.data().loadToken, 0)

  const page = { ...loadGuard.data(), ...loadGuard.methods }
  assert.equal(page.loadToken, 0)

  const first = page.beginLoad()
  assert.equal(first, 1)
  assert.equal(page.isLoadCurrent(first), true)

  const second = page.beginLoad()
  assert.equal(second, 2)
  // 新请求发起后，旧令牌立即失效，旧结果会被丢弃
  assert.equal(page.isLoadCurrent(first), false)
  assert.equal(page.isLoadCurrent(second), true)
})

test('loadGuard：重复触发不会互相覆盖，只有最后一次结果生效', async () => {
  const page = { ...loadGuard.data(), ...loadGuard.methods }
  const applied = []

  // 模拟两个并发加载：先发的慢，后发的快
  async function load(value, delay) {
    const token = page.beginLoad()
    await new Promise((resolve) => setTimeout(resolve, delay))
    if (!page.isLoadCurrent(token)) {
      return
    }
    applied.push(value)
  }

  await Promise.all([load('stale', 20), load('fresh', 5)])
  assert.deepEqual(applied, ['fresh'])
})

test('loadGuard：关键页面均已接入守卫', () => {
  const pages = [
    'pages/events/index.vue',
    'pages/events/detail.vue',
    'pages/running/index.vue',
    'pages/running/record-list.vue',
    'pages/running/record-detail.vue',
    'pages/running/map.vue',
    'pages/running/medals.vue',
    'pages/running/albums.vue',
    'pages/running/album-detail.vue',
    'pages/profile/index.vue'
  ]

  for (const page of pages) {
    const source = read(page)
    assert.match(source, /mixins\/load-guard\.js/, `${page} 应引入 loadGuard`)
    assert.match(source, /mixins: \[loadGuard\]/, `${page} 应注册 loadGuard mixin`)
    assert.match(source, /beginLoad\(\)/, `${page} 加载方法应领取令牌`)
    assert.match(source, /isLoadCurrent\(token\)/, `${page} 加载方法应校验令牌`)
  }
})

test('跑马地图：切换视图复用同一条加载路径，不再保留重复实现', () => {
  const source = read('pages/running/map.vue')
  assert.doesNotMatch(source, /async loadScope\(/)
  assert.match(source, /changeScope\(scope\)[\s\S]*?this\.reload\(\)/)
})
