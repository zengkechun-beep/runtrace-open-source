/** 只整理已有资料；不生成班次、价格或实时换乘路线。 */
export function isPublicTransportPlace(place) {
  if (place?.kind !== 'transport') return false
  const category = typeof place.category_name === 'string' ? place.category_name : ''
  const name = typeof place.name === 'string' ? place.name : ''
  // 先按类别排除私人交通；车站备注偶尔提到出租车，不应因此丢掉车站。
  if (/网约车|出租车|停车|自驾/.test(category)) return false
  const publicMode = /地铁|公交|高铁|火车|铁路|城际|客运|接驳|轮渡|渡轮/
  if (publicMode.test(category)) return true
  return !/网约车|出租车|停车|自驾/.test(name) && publicMode.test(name)
}

export function publicTransportNote(place) {
  const note = typeof place?.note === 'string' ? place.note : ''
  // 不把来源中混杂的打车/自驾建议当作公共交通建议；完整内容仍可查看原始来源。
  return /打车|网约|出租车|自驾|停车/.test(note) ? '' : note
}

export function buildTravelGuide(detail = {}) {
  const places = (detail.nearbyPlaces || []).filter(isPublicTransportPlace)
    .map((place) => ({ ...place, note: publicTransportNote(place) }))
  return {
    groups: [
      { anchor: 'start', label: '前往起点', places: places.filter((place) => place.anchor === 'start') },
      { anchor: 'finish', label: '终点返程', places: places.filter((place) => place.anchor === 'finish') }
    ].filter((group) => group.places.length > 0),
    venues: (detail.categories || []).map((category) => ({
      id: category.id,
      name: category.name,
      start: category.startVenue ? { name: category.startVenue } : null,
      finish: category.finishVenue ? { name: category.finishVenue } : null
    })),
    count: places.length
  }
}
