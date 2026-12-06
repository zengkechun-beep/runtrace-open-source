import assert from 'node:assert/strict'
import { test } from 'node:test'
import { buildTravelGuide, isPublicTransportPlace } from '../../services/travel/travel-guide.js'
import { buildPlaceQuery, buildMapUrl, copyPlaceAddress, openPlaceInMap } from '../../services/travel/place-actions.js'

test('地点搜索包含城市；有地址时不重复拼入已有的城市与地点名', () => {
  assert.equal(buildPlaceQuery({ name: '体育中心' }, '广州'), '广州 体育中心')
  assert.equal(buildPlaceQuery({ name: '体育中心', address: '广州市体育中心南门' }, '广州'), '广州市体育中心南门')
  assert.equal(buildPlaceQuery({ name: '酒店', address: '体育路1号' }, '广州'), '广州 体育路1号 酒店')
  assert.equal(buildPlaceQuery(null, '广州'), '')
})

test('地图跳转只包含所选公共地点，保留地址特殊字符，不读取用户坐标', () => {
  let opened
  const runtime = { os: { name: 'Android' }, runtime: { openURL: (url) => { opened = url } } }
  openPlaceInMap({ name: 'A&B #1 门口', address: '体育路20号', userLatitude: 23 }, { city: '广州', runtime, provider: 'amap' })
  assert.equal(opened.split('?')[0], 'androidamap://poi')
  const query = new URLSearchParams(opened.split('?')[1])
  assert.equal(query.size, 3)
  assert.equal(query.get('keywords'), '广州 体育路20号 A&B #1 门口')
  assert.equal(opened.includes('userLatitude'), false)
})

test('地图异步失败后只询问一次，取消时不修改剪贴板，确认后复制', () => {
  const modals = []
  const copies = []
  const ui = { showModal: (options) => modals.push(options), setClipboardData: (options) => copies.push(options.data) }
  const runtime = { os: { name: 'Android' }, runtime: { openURL: (_, fail) => { fail(); fail() } } }
  openPlaceInMap({ name: '东站' }, { city: '广州', ui, runtime, provider: 'amap' })
  assert.equal(modals.length, 1)
  assert.deepEqual(copies, [])
  modals[0].success({ confirm: false })
  assert.deepEqual(copies, [])
  modals[0].success({ confirm: true })
  assert.deepEqual(copies, ['广州 东站'])
})

test('没有地图运行环境或启动抛错时仍可选择复制地址', () => {
  for (const runtime of [null, { os: { name: 'Android' }, runtime: { openURL() { throw new Error('unavailable') } } }]) {
    let offered = false
    openPlaceInMap({ name: '东站' }, { runtime, provider: 'amap', ui: { showModal: () => { offered = true } } })
    assert.equal(offered, true)
  }
})

test('空地点不会启动地图，复制失败不会提示成功', () => {
  const messages = []
  const ui = { showToast: ({ title }) => messages.push(title), setClipboardData: (options) => options.fail() }
  openPlaceInMap({}, { ui, runtime: { os: { name: 'Android' }, runtime: { openURL() { assert.fail('空地点不应启动地图') } } } })
  copyPlaceAddress({ name: '东站' }, { ui })
  assert.deepEqual(messages, ['暂无可用地点', '复制失败，请重试'])
})

test('攻略按起终点整理公共交通，排除网约车和停车点，不受车站备注影响', () => {
  const station = { kind: 'transport', category_name: '高铁站', name: '东站', anchor: 'start', note: '站外也有出租车' }
  const guide = buildTravelGuide({
    categories: [{ id: 'half', name: '半马', startVenue: '公园', finishVenue: '广场' }],
    nearbyPlaces: [
      station,
      { kind: 'transport', category_name: '交通', name: '赛事接驳车', anchor: 'finish' },
      { kind: 'transport', category_name: '网约车上下客点', name: '地铁站旁', anchor: 'start' },
      { kind: 'transport', category_name: '口岸/停车换乘点', name: '停车点', anchor: 'start' },
      { kind: 'food', name: '高铁餐厅', anchor: 'start' }
    ]
  })
  assert.equal(isPublicTransportPlace(station), true)
  assert.equal(guide.count, 2)
  assert.equal(guide.groups[0].places[0].note, '', '不把车站来源中的出租车信息展示为公共交通建议')
  assert.deepEqual(guide.groups.map((group) => [group.anchor, group.places[0].name]), [['start', '东站'], ['finish', '赛事接驳车']])
  assert.equal(guide.venues[0].start.name, '公园')
  assert.equal(guide.venues[0].finish.name, '广场')
})

test('没有核实资料时攻略为空，不用举办场馆冒充项目起终点', () => {
  const guide = buildTravelGuide({ venue: '体育中心', categories: [{ id: 'full', name: '全马' }] })
  assert.deepEqual(guide.groups, [])
  assert.equal(guide.count, 0)
  assert.equal(guide.venues[0].start, null)
  assert.equal(guide.venues[0].finish, null)
})

test('选择百度时传递城市与完整地址，不发起驾车导航；网页版禁止再次调起客户端', () => {
  const place = { name: 'A&B #1 门口' }
  const baidu = new URL(buildMapUrl(place, '广州', 'baidu'))
  assert.equal(baidu.protocol, 'baidumap:')
  assert.equal(baidu.searchParams.get('query'), '广州 A&B #1 门口')
  assert.equal(baidu.searchParams.get('region'), '广州')
  assert.equal(baidu.searchParams.has('mode'), false)
  const web = new URL(buildMapUrl(place, '广州', 'web'))
  assert.equal(web.protocol, 'https:')
  assert.equal(web.searchParams.get('callnative'), '0')
  assert.equal(web.searchParams.get('keyword'), '广州 A&B #1 门口')
})

test('打开地图先由用户选应用，取消不启动；原生启动失败自动转网页版', () => {
  let sheet
  const opened = []
  const runtime = { os: { name: 'Android' }, runtime: { openURL(url, fail) {
    opened.push(url)
    if (url.startsWith('baidumap:')) fail()
  } } }
  openPlaceInMap({ name: '东站' }, { city: '广州', runtime, ui: { showActionSheet: (value) => { sheet = value } } })
  assert.equal(sheet.itemList.length, 3)
  assert.deepEqual(opened, [])
  sheet.success({ tapIndex: sheet.itemList.indexOf('百度地图') })
  assert.equal(opened.length, 2)
  assert.ok(opened[0].startsWith('baidumap://map/place/search?'))
  assert.ok(opened[1].startsWith('https://uri.amap.com/search?'))
})
