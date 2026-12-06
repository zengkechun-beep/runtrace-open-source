/** 外部地图只接收地点文字；不调用地图 SDK、定位或路线接口。 */
export function buildPlaceQuery(place = {}, city = '') {
  const clean = (value) => typeof value === 'string' ? value.replace(/[\r\n\t]+/g, ' ').trim() : ''
  const name = clean(place?.name)
  const address = clean(place?.address)
  if (!name && !address) return ''
  const parts = []
  const location = address || name
  const cityName = clean(city)
  if (cityName && !location.includes(cityName)) parts.push(cityName)
  parts.push(location)
  if (address && name && !address.includes(name)) parts.push(name)
  return parts.join(' ')
}

export function copyPlaceAddress(place, { city = '', ui = globalThis.uni } = {}) {
  const data = buildPlaceQuery(place, city)
  if (!data || typeof ui?.setClipboardData !== 'function') {
    ui?.showToast?.({ title: data ? '当前设备无法复制地址' : '暂无可用地点', icon: 'none' })
    return
  }
  ui.setClipboardData({
    data,
    success: () => ui.showToast?.({ title: '地点地址已复制', icon: 'none' }),
    fail: () => ui.showToast?.({ title: '复制失败，请重试', icon: 'none' })
  })
}

export const MAP_OPTIONS = Object.freeze([
  { id: 'web', label: '网页版地图（无需安装）' },
  { id: 'amap', label: '高德地图' },
  { id: 'baidu', label: '百度地图' }
])

export function buildMapUrl(place, city = '', provider = 'amap') {
  const query = buildPlaceQuery(place, city)
  if (!query) return ''
  const text = encodeURIComponent(query)
  const region = encodeURIComponent(typeof city === 'string' && city.trim() ? city.trim() : '全国')
  // 仅打开外部客户端/网页，不请求地图开放平台数据，不推测地点坐标。
  if (provider === 'amap') return `androidamap://poi?sourceApplication=RunTrace&keywords=${text}&dev=0`
  if (provider === 'baidu') return `baidumap://map/place/search?query=${text}&region=${region}&src=andr.com.runtrace.app`
  if (provider === 'web') return `https://uri.amap.com/search?keyword=${text}&city=${region}&view=list&src=RunTrace&callnative=0`
  return ''
}

export function openPlaceInMap(place, { city = '', ui = globalThis.uni, runtime = globalThis.plus, provider } = {}) {
  const query = buildPlaceQuery(place, city)
  if (!query) {
    ui?.showToast?.({ title: '暂无可用地点', icon: 'none' })
    return
  }
  let fallbackShown = false
  const offerCopy = () => {
    if (fallbackShown) return
    fallbackShown = true
    ui?.showModal?.({
      title: '暂时无法打开地图',
      content: '可复制地点地址，粘贴到手机地图中搜索，再选择公共交通路线。',
      confirmText: '复制地址',
      cancelText: '取消',
      success: (result) => {
        if (result.confirm) copyPlaceAddress(place, { city, ui })
      }
    })
  }
  if (typeof runtime?.runtime?.openURL !== 'function') {
    offerCopy()
    return
  }
  const openWeb = () => {
    try { runtime.runtime.openURL(buildMapUrl(place, city, 'web'), offerCopy) } catch (_) { offerCopy() }
  }
  const launch = (id) => {
    const url = buildMapUrl(place, city, id)
    if (!url) return
    if (id === 'web' || runtime?.os?.name !== 'Android') { openWeb(); return }
    let fallbackOpened = false
    const fallback = () => {
      if (fallbackOpened) return
      fallbackOpened = true
      openWeb()
    }
    try { runtime.runtime.openURL(url, fallback) } catch (_) { fallback() }
  }
  if (provider) { launch(provider); return }
  ui?.showActionSheet?.({
    itemList: MAP_OPTIONS.map((option) => option.label),
    success: ({ tapIndex }) => { if (MAP_OPTIONS[tapIndex]) launch(MAP_OPTIONS[tapIndex].id) }
  })
}
