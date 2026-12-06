/**
 * 第十一阶段：底部导航与页面注册的静态校验。
 *
 * 这些是真实读取仓库里 pages.json 的断言，避免导航配置与页面注册脱节
 * （例如 tabBar 指向未注册页面，或 tab 数量/文案与设计稿不一致）。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

import {
  applyPendingFilters,
  consumePendingEventQuery,
  resetPendingEventQuery,
  setPendingEventQuery
} from '../../services/home/navigation-bridge.js'
import { hasActiveFilters } from '../../services/events/event-service.js'

const here = path.dirname(fileURLToPath(import.meta.url))
const repoRoot = path.resolve(here, '..', '..')

function emptyForm() {
  return {
    keyword: '旧关键词',
    city: '深圳',
    distance: 'marathon',
    datePreset: 'this_month',
    dateFrom: '2026-10-01',
    dateTo: '2026-10-31',
    registrationStatus: 'open'
  }
}

const CITY_OPTIONS = [
  { value: 'all', label: '全部城市' },
  { value: '广州', label: '广州' }
]

function loadPagesJson() {
  const raw = readFileSync(path.join(repoRoot, 'pages.json'), 'utf8')
  return JSON.parse(raw)
}

test('底部导航有四栏且顺序为 首页/赛事/跑马/我的', () => {
  const config = loadPagesJson()
  assert.ok(config.tabBar, 'pages.json 应包含 tabBar')
  assert.equal(config.tabBar.list.length, 4)
  assert.deepEqual(
    config.tabBar.list.map((item) => item.text),
    ['首页', '赛事', '足迹', '我的']
  )
  assert.deepEqual(
    config.tabBar.list.map((item) => item.pagePath),
    ['pages/index/index', 'pages/events/index', 'pages/running/index', 'pages/profile/index']
  )
})

test('tabBar 指向的页面全部已在 pages 中注册且带标题', () => {
  const config = loadPagesJson()
  const registered = new Map(config.pages.map((page) => [page.path, page]))
  for (const item of config.tabBar.list) {
    const page = registered.get(item.pagePath)
    assert.ok(page, `${item.pagePath} 必须注册在 pages 中`)
    assert.ok(
      page.style && page.style.navigationBarTitleText,
      `${item.pagePath} 应有 navigationBarTitleText`
    )
  }
})

test('第十一至十四阶段新增页面均已注册且无重复路径', () => {
  const config = loadPagesJson()
  const paths = config.pages.map((page) => page.path)
  assert.equal(new Set(paths).size, paths.length, 'pages.json 不应有重复路径')
  for (const expected of [
    'pages/events/favorites',
    'pages/events/plans',
    'pages/profile/index',
    'pages/profile/edit',
    'pages/profile/backup',
    'pages/profile/about',
    'pages/running/medals',
    'pages/running/albums',
    'pages/running/album-detail'
  ]) {
    assert.ok(paths.includes(expected), `${expected} 应已注册`)
  }
})

test('首页使用自定义导航（自绘顶部区域）', () => {
  const config = loadPagesJson()
  const home = config.pages.find((page) => page.path === 'pages/index/index')
  assert.equal(home.style.navigationStyle, 'custom')
})

test('导航桥：一次性消费后清空', () => {
  resetPendingEventQuery()
  setPendingEventQuery({ city: '广州', keyword: '马拉松' })
  const first = consumePendingEventQuery()
  assert.equal(first.city, '广州')
  assert.equal(first.keyword, '马拉松')
  assert.equal(typeof first.createdAt, 'number')
  assert.equal(consumePendingEventQuery(), null, '第二次消费应为空')
})

test('导航桥：空条件不登记、reset 清空', () => {
  resetPendingEventQuery()
  setPendingEventQuery({})
  assert.equal(consumePendingEventQuery(), null, '空条件不应产生待处理查询')
  setPendingEventQuery({ city: '深圳' })
  resetPendingEventQuery()
  assert.equal(consumePendingEventQuery(), null)
})

test('跳转应用筛选：城市跳转会清空旧关键词与其它条件', () => {
  const form = emptyForm()
  const cities = applyPendingFilters(form, { city: '东莞', keyword: '' }, CITY_OPTIONS)
  assert.equal(form.city, '东莞')
  assert.equal(form.keyword, '', '旧关键词必须被清空，否则城市结果会被过滤成空')
  assert.equal(form.distance, 'all', '其它筛选必须回到「全部」哨兵值')
  assert.equal(form.datePreset, 'upcoming', '时间默认回到「近期赛事」')
  assert.equal(form.dateFrom, '')
  assert.equal(form.dateTo, '')
  assert.equal(form.registrationStatus, 'all')
  assert.ok(
    cities.some((city) => city.value === '东莞'),
    '未知城市应被追加到筛选选项里'
  )
})

test('跳转应用筛选：关键词跳转会清空旧城市', () => {
  const form = emptyForm()
  applyPendingFilters(form, { city: '', keyword: '马拉松' }, CITY_OPTIONS)
  assert.equal(form.keyword, '马拉松')
  assert.equal(form.city, 'all', '旧城市必须回到「全部」哨兵值')
})

test('跳转应用筛选：无待处理条件时不动表单', () => {
  const form = emptyForm()
  const cities = applyPendingFilters(form, null, CITY_OPTIONS)
  assert.equal(form.keyword, '旧关键词')
  assert.equal(form.city, '深圳')
  assert.equal(cities, CITY_OPTIONS)
})

test('「全部」哨兵值不会被误判为已选筛选条件', () => {
  const form = {
    keyword: '',
    city: 'all',
    distance: 'all',
    datePreset: 'all',
    dateFrom: '',
    dateTo: '',
    registrationStatus: 'all'
  }
  assert.equal(hasActiveFilters(form), false)
  applyPendingFilters(form, { city: '东莞', keyword: '' }, CITY_OPTIONS)
  assert.equal(hasActiveFilters(form), true, '选了城市后应视为有筛选')
  assert.equal(form.city, '东莞')
})

test('首页最近完赛卡与空状态均为纵向布局，标题与说明不重叠', () => {
  const source = readFileSync(path.join(repoRoot, 'pages', 'index', 'index.vue'), 'utf8')
  const cardStyle = source.match(/\.finish-card\s*\{[^}]*\}/)
  assert.ok(cardStyle, '首页应定义 .finish-card 样式')
  assert.match(cardStyle[0], /display:\s*flex/, '.finish-card 必须为 flex 容器')
  assert.match(cardStyle[0], /flex-direction:\s*column/, '.finish-card 必须纵向排列')
  assert.match(source, /\.finish-time\s*\{[^}]*display:\s*block/, '成绩需独占一行')
  assert.match(source, /\.finish-name\s*\{[^}]*display:\s*block/, '赛事名需独占一行')
  assert.match(source, /第一段跑迹，等你写下/, '无成绩时应给出空状态提示')
  assert.match(source, /添加完赛成绩/, '空状态需提供添加成绩入口')
})
