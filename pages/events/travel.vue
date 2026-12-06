<template>
  <view class="page">
    <view v-if="status === 'loading'" class="state">正在加载公共交通资料…</view>
    <view v-else-if="status === 'error'" class="state">
      <text class="error">{{ errorMessage }}</text>
      <button class="retry" @click="reload">重试</button>
    </view>
    <block v-else>
      <view class="hero">
        <text class="eyebrow">跑马出行 · 公共交通</text>
        <text class="title">{{ detail.name }}</text>
        <text class="meta">{{ detail.dateText }} · {{ detail.city }}</text>
        <text class="intro">先看起终点与交通资料，再到手机地图选择公共交通路线。</text>
      </view>

      <view class="notice">
        <text>打开地图可选网页版、高德或百度；请核对地点搜索结果，再选择公共交通。</text>
        <text>这里展示来源资料，不提供实时班次、票价或余票。</text>
        <text v-if="detail.lastSyncedAt">赛事资料同步：{{ formatUpdated(detail.lastSyncedAt) }}</text>
        <text v-if="detail.eventStatus === 'completed'">本届赛事已结束，接驳及临时交通安排可能已失效。</text>
        <text v-if="detail.eventStatus === 'cancelled' || detail.eventStatus === 'postponed'">赛事{{ detail.eventStatusLabel }}，请先核对最新公告再安排出行。</text>
      </view>

      <view class="card">
        <text class="heading">先确认参赛地点</text>
        <text class="hint">不同项目可能有不同起终点，领物地点请核对赛事公告。</text>
        <view v-for="venue in guide.venues" :key="venue.id" class="venue">
          <text class="subheading">{{ venue.name }}</text>
          <view v-if="venue.start" class="location">
            <text>起点 · {{ venue.start.name }}</text>
            <PlaceActions :place="venue.start" :city="detail.city" />
          </view>
          <text v-else class="hint">起点待核实</text>
          <view v-if="venue.finish" class="location">
            <text>终点 · {{ venue.finish.name }}</text>
            <PlaceActions v-if="!venue.start || venue.finish.name !== venue.start.name" :place="venue.finish" :city="detail.city" />
            <text v-else class="hint">与本项目起点同名，请核对具体入口。</text>
          </view>
          <text v-else class="hint">终点待核实</text>
        </view>
        <view v-if="guide.venues.length === 0" class="location">
          <text v-if="detail.venue">举办地点 · {{ detail.venue }}</text>
          <PlaceActions v-if="detail.venue" :place="{ name: detail.venue }" :city="detail.city" />
          <text class="hint">项目起终点暂无资料，请查看赛事来源。</text>
        </view>
      </view>

      <view v-if="guide.groups.length === 0" class="card">
        <text class="heading">公共交通资料待补充</text>
        <text class="hint">暂未整理可确认的铁路、地铁、公交、客运或接驳资料。可以先打开起点地点，在手机地图中查询公共交通。</text>
      </view>
      <view v-for="group in guide.groups" :key="group.anchor" class="card">
        <text class="heading">{{ group.label }}</text>
        <view v-for="(place, index) in group.places" :key="index" class="transport">
          <text class="subheading">{{ place.name }}</text>
          <text v-if="place.category_name" class="badge">{{ place.category_name }}</text>
          <text v-if="place.address" class="hint">{{ place.address }}</text>
          <text v-if="place.note" class="description">{{ place.note }}</text>
          <PlaceActions :place="place" :city="detail.city" />
          <text class="source" @click="openSource(place.source_url)">查看资料来源 ›</text>
        </view>
      </view>

      <view class="card">
        <text class="heading">出行前提醒</text>
        <text class="description">先核对领物截止与检录时间，再安排跨城车票和住宿。</text>
        <text class="description">比较路线时，也看看换乘次数和步行距离，给到站、换乘及进场留出时间。</text>
        <text class="description">赛事接驳和临时交通管制只适用公告指定的日期、时段，以最新来源为准。</text>
        <text v-if="detail.officialUrl" class="source" @click="openSource(detail.officialUrl)">查看赛事官网 ›</text>
      </view>
    </block>
  </view>
</template>

<script>
import PlaceActions from '../../components/PlaceActions.vue'
import { ensureRepositories } from '../../services/running/db-access.js'
import { describeEventError, formatDateTimeText, loadEventDetail } from '../../services/events/event-service.js'
import { buildTravelGuide } from '../../services/travel/travel-guide.js'
import loadGuard from '../../mixins/load-guard.js'

export default {
  components: { PlaceActions },
  mixins: [loadGuard],
  data() {
    return { status: 'loading', errorMessage: '', eventId: '', detail: null }
  },
  computed: {
    guide() { return buildTravelGuide(this.detail || {}) }
  },
  onLoad(options) {
    this.eventId = options?.id ? String(options.id) : ''
    this.reload()
  },
  methods: {
    async reload() {
      const token = this.beginLoad()
      this.status = 'loading'
      try {
        if (!this.eventId) throw new Error('缺少赛事信息，请从赛事详情进入')
        const repositories = await ensureRepositories()
        const detail = await loadEventDetail(repositories, this.eventId)
        if (!this.isLoadCurrent(token)) return
        this.detail = detail
        this.status = 'ready'
      } catch (error) {
        if (!this.isLoadCurrent(token)) return
        this.errorMessage = describeEventError(error, '交通资料加载失败，请重试')
        this.status = 'error'
      }
    },
    formatUpdated(value) { return formatDateTimeText(value) },
    openSource(url) {
      if (!/^https?:\/\//i.test(url || '')) {
        uni.showToast({ title: '暂无有效来源链接', icon: 'none' })
        return
      }
      // #ifdef APP-PLUS
      plus.runtime.openURL(url, () => uni.showToast({ title: '无法打开来源链接', icon: 'none' }))
      // #endif
      // #ifndef APP-PLUS
      if (typeof window !== 'undefined') window.open(url, '_blank', 'noopener,noreferrer')
      // #endif
    }
  }
}
</script>

<style scoped>
.page { min-height: 100vh; padding: 24rpx 24rpx 48rpx; background: #F6F4ED; color: #223F40; box-sizing: border-box; }
.hero { padding: 30rpx; border-radius: 28rpx; background: #223F40; color: #fff; }
.eyebrow { display: block; font-size: 22rpx; color: #D2DFCC; }
.title { display: block; margin-top: 12rpx; font-size: 34rpx; font-weight: 700; }
.meta, .intro { display: block; margin-top: 14rpx; font-size: 24rpx; line-height: 1.7; color: #D2DFCC; }
.notice { margin: 20rpx 4rpx; font-size: 23rpx; line-height: 1.8; color: #61736C; }
.notice text { display: block; }
.card { margin-top: 20rpx; padding: 26rpx; border-radius: 24rpx; background: #FFFEF9; }
.heading { display: block; font-size: 30rpx; font-weight: 600; }
.subheading { display: block; font-size: 27rpx; font-weight: 600; }
.hint { display: block; margin-top: 10rpx; font-size: 24rpx; color: #61736C; line-height: 1.7; }
.venue, .transport { margin-top: 22rpx; padding-top: 22rpx; border-top: 1rpx solid #E0E4D8; }
.location { margin-top: 18rpx; font-size: 25rpx; line-height: 1.6; }
.badge { display: inline-block; margin-top: 12rpx; padding: 5rpx 14rpx; border-radius: 12rpx; background: #E9EDE2; color: #237B65; font-size: 22rpx; }
.description { display: block; margin-top: 14rpx; font-size: 25rpx; line-height: 1.8; }
.source { display: block; padding: 18rpx 0 6rpx; font-size: 25rpx; color: #237B65; }
.state { padding: 80rpx 20rpx; font-size: 28rpx; text-align: center; }
.error { display: block; color: #b42318; }
.retry { margin-top: 24rpx; color: #237B65; }
</style>
