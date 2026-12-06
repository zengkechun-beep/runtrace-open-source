<template>
  <view class="page">
    <view v-if="status === 'loading'" class="state">
      <text class="state-title">正在加载赛事详情…</text>
    </view>

    <view v-else-if="status === 'error'" class="state">
      <text class="state-title">加载失败</text>
      <text class="state-message error">{{ errorMessage }}</text>
      <button class="btn btn-primary state-btn" @click="reload">重试</button>
      <text class="link" @click="goBack">返回赛事列表</text>
    </view>

    <block v-else>
      <!-- 头部 -->
      <view class="hero">
        <view class="hero-top">
          <view class="cover">
            <image v-if="detail.coverImage" class="cover-image" :src="detail.coverImage" mode="aspectFill" />
            <text v-else class="cover-text">{{ coverText(detail.name) }}</text>
          </view>
          <view class="hero-main">
            <text class="hero-title">{{ detail.name }}</text>
            <text class="hero-meta">{{ detail.dateText }} · {{ detail.city || '城市待定' }}</text>
            <text class="hero-venue">{{ detail.venue || '举办地点暂无信息' }}</text>
          </view>
        </view>

        <view class="hero-actions">
          <button class="btn btn-primary" @click="onToggleFavorite">
            {{ detail.isFavorite ? '★ 已收藏' : '☆ 收藏赛事' }}
          </button>
          <button v-if="detail.registrationUrl" class="btn btn-accent" @click="openRegistration">
            官方报名
          </button>
        </view>
        <text v-if="!detail.registrationUrl" class="hero-hint">暂无报名链接</text>
      </view>

      <!-- 基本信息 -->
      <view class="card">
        <text class="card-title">赛事信息</text>
        <view v-for="row in infoRows" :key="row.label" class="info-row">
          <text class="info-label">{{ row.label }}</text>
          <text class="info-value" :class="{ muted: row.muted }">{{ row.value }}</text>
        </view>
      </view>

      <!-- 比赛项目 -->
      <view class="card">
        <view class="card-head">
          <text class="card-title">比赛项目</text>
          <text class="card-count">{{ detail.categories.length }} 个</text>
        </view>

        <view v-if="detail.categories.length === 0" class="empty-inline">
          <text class="empty-text">这个赛事还没有录入比赛项目</text>
        </view>

        <view v-for="category in detail.categories" :key="category.id" class="category">
          <view class="category-head">
            <text class="category-name">{{ category.name }}</text>
            <text class="category-distance">{{ category.distanceText }}</text>
          </view>
          <view class="category-grid">
            <view class="category-cell">
              <text class="cell-label">报名费用</text>
              <text class="cell-value">{{ category.feeText }}</text>
            </view>
            <view class="category-cell">
              <text class="cell-label">参赛名额</text>
              <text class="cell-value">{{ category.limitText }}</text>
            </view>
            <view class="category-cell">
              <text class="cell-label">项目报名状态</text>
              <text class="cell-value">{{ category.registrationStatusLabel }}</text>
            </view>
            <view class="category-cell">
              <text class="cell-label">我的参赛状态</text>
              <text class="cell-value" :class="{ highlight: category.userStatusLabel }">
                {{ category.userStatusLabel || '未设置' }}
              </text>
            </view>
          </view>
          <text class="category-period">报名时间：{{ category.registrationPeriodText }}</text>
          <text class="category-period">项目起点：{{ category.startVenue || '待核实' }}</text>
          <text class="category-period">项目终点：{{ category.finishVenue || '待核实' }}</text>

          <view v-if="category.startVenue" class="venue-actions">
            <text class="link-hint">前往起点</text>
            <PlaceActions :place="{ name: category.startVenue }" :city="detail.city" />
          </view>
          <view v-if="category.finishVenue && category.finishVenue !== category.startVenue" class="venue-actions">
            <text class="link-hint">查看终点</text>
            <PlaceActions :place="{ name: category.finishVenue }" :city="detail.city" />
          </view>

          <view class="category-actions">
            <picker
              mode="selector"
              :range="participationLabels"
              :value="participationIndex(category)"
              @change="onParticipationChange(category, $event)"
            >
              <view class="picker-btn">更新参赛状态</view>
            </picker>
          </view>
        </view>
      </view>

      <!-- 已审核的起终点周边信息；用户私人赛事相册独立保存在本地 -->
      <view class="card">
        <view class="card-head">
          <text class="card-title">公共交通出行</text>
          <text class="link-value" @click="openTravelGuide">查看攻略 ›</text>
        </view>
        <text class="link-hint">整理铁路、地铁、公交和赛事接驳资料；具体路线请在手机地图中选择公共交通。</text>
      </view>
      <view class="card">
        <text class="card-title">起终点周边</text>
        <text class="link-hint">住、吃、交通、顺路逛都附来源链接，出发前请以来源页面的实时信息为准。</text>
        <text class="link-hint">打开地图可选网页版、高德或百度。地点地址交给对应服务搜索，请核对名称与位置，再选择公共交通。</text>
        <text v-if="nearbySummary" class="link-hint">{{ nearbySummary }}</text>
        <text v-if="nearbyGroups.length === 0" class="empty-text">这场比赛还没整理周边，先在赛事详情里看时间与地点。</text>
        <view v-for="group in nearbyGroups" :key="group.key" class="nearby-group">
          <text class="nearby-heading">{{ group.label }}</text>
          <view v-for="(place, index) in group.places" :key="index" class="nearby-place">
            <text class="nearby-name">{{ place.name }}{{ place.category_name ? `（${place.category_name}）` : '' }}</text>
            <text class="nearby-meta">{{ place.address || '地址请见来源' }}{{ place.distance_m == null ? '' : ` · 约${place.distance_m}米` }}</text>
            <text v-if="place.note" class="nearby-meta">{{ place.note }}</text>
            <PlaceActions :place="place" :city="detail.city" />
            <text class="nearby-source" @click="openUrl(place.source_url)">查看来源 ›</text>
          </view>
        </view>
      </view>

      <!-- 链接 -->
      <view class="card">
        <text class="card-title">官方链接</text>
        <view class="link-row" @click="openOfficial">
          <text class="link-label">官方网站</text>
          <text class="link-value" :class="{ muted: !detail.officialUrl }">
            {{ detail.officialUrl || '暂无信息' }}
          </text>
        </view>
        <view class="link-row" @click="openRegistration">
          <text class="link-label">官方报名</text>
          <text class="link-value" :class="{ muted: !detail.registrationUrl }">
            {{ detail.registrationUrl || '暂无报名链接' }}
          </text>
        </view>
        <text class="link-hint">链接来自赛事数据库，App 内不提供报名与支付。</text>
      </view>

      <view class="page-footer">
        <button class="btn btn-ghost" @click="goBack">返回赛事列表</button>
      </view>
    </block>
  </view>
</template>

<script>
import PlaceActions from '../../components/PlaceActions.vue'
import { isPublicTransportPlace, publicTransportNote } from '../../services/travel/travel-guide.js'
import { ensureRepositories } from '../../services/running/db-access.js'
import {
  PARTICIPATION_OPTIONS,
  USER_STATUS_LABELS,
  describeEventError,
  formatDateTimeText,
  loadEventDetail,
  setParticipationStatus,
  toggleFavorite
} from '../../services/events/event-service.js'
import loadGuard from '../../mixins/load-guard.js'

export default {
  components: { PlaceActions },
  mixins: [loadGuard],
  data() {
    return {
      status: 'loading',
      errorMessage: '',
      eventId: '',
      repositories: null,
      detail: null,
      saving: false,
      participationOptions: PARTICIPATION_OPTIONS
    }
  },
  computed: {
    participationLabels() {
      return this.participationOptions.map((option) => option.label)
    },
    infoRows() {
      const detail = this.detail || {}
      const lastUpdated = detail.lastSyncedAt || detail.updatedAt
      return [
        { label: '比赛日期', value: detail.dateText || '暂无信息' },
        { label: '举办城市', value: detail.city || '暂无信息' },
        { label: '举办地点', value: detail.venue || '暂无信息', muted: !detail.venue },
        { label: '主办方', value: detail.organizer || '暂无信息', muted: !detail.organizer },
        { label: '赛事状态', value: detail.eventStatusLabel || '暂无信息' },
        { label: '核实状态', value: detail.verificationLabel || '暂无信息' },
        { label: '数据来源', value: detail.sourceLabel || '暂无信息' },
        {
          label: '最后更新',
          value: lastUpdated ? formatDateTimeText(lastUpdated) : '暂无信息',
          muted: !lastUpdated
        }
      ]
    },
    visibleNearbyPlaces() {
      return (this.detail?.nearbyPlaces || []).filter((place) => place.kind !== 'transport' || isPublicTransportPlace(place))
        .map((place) => place.kind === 'transport' ? { ...place, note: publicTransportNote(place) } : place)
    },
    nearbyGroups() {
      const places = this.visibleNearbyPlaces
      const kinds = [
        { kind: 'hotel', label: '住' },
        { kind: 'food', label: '吃' },
        { kind: 'transport', label: '交通' },
        { kind: 'sightseeing', label: '逛逛' }
      ]
      const anchors = [
        { anchor: 'start', label: '起点' },
        { anchor: 'finish', label: '终点' }
      ]
      const groups = []
      anchors.forEach(({ anchor, label }) => {
        kinds.forEach(({ kind, label: kindLabel }) => {
          const items = places.filter((place) => place.anchor === anchor && place.kind === kind)
          // 只渲染有内容的组，避免 27 场空白赛事堆出八个「暂无」
          if (items.length) {
            groups.push({ key: `${anchor}-${kind}`, label: `${label} · ${kindLabel}`, places: items })
          }
        })
      })
      return groups
    },
    nearbySummary() {
      const places = this.visibleNearbyPlaces
      if (places.length === 0) return ''
      const kindLabels = { hotel: '住', food: '吃', transport: '交通', sightseeing: '逛' }
      const counts = {}
      places.forEach((place) => {
        const label = kindLabels[place.kind] || place.kind
        counts[label] = (counts[label] || 0) + 1
      })
      const parts = Object.keys(counts).map((label) => `${label} ${counts[label]}`)
      return `共 ${places.length} 条：${parts.join(' · ')}`
    }
  },
  onLoad(options) {
    this.eventId = options && options.id ? String(options.id) : ''
    this.reload()
  },
  methods: {
    openTravelGuide() {
      uni.navigateTo({ url: `/pages/events/travel?id=${encodeURIComponent(this.eventId)}` })
    },
    async reload() {
      // 第十七阶段：收藏/参赛状态保存后会再次 reload，用令牌避免旧结果回写
      const token = this.beginLoad()
      this.status = 'loading'
      this.errorMessage = ''
      try {
        if (!this.eventId) {
          throw new Error('缺少赛事 ID，无法打开详情')
        }
        if (!this.repositories) {
          this.repositories = await ensureRepositories()
        }
        const detail = await loadEventDetail(this.repositories, this.eventId)
        if (!this.isLoadCurrent(token)) {
          return
        }
        this.detail = detail
        this.status = 'ready'
      } catch (error) {
        if (!this.isLoadCurrent(token)) {
          return
        }
        this.status = 'error'
        this.errorMessage = describeEventError(error, '赛事详情加载失败，请稍后重试')
      }
    },
    participationIndex(category) {
      const index = this.participationOptions.findIndex((option) => option.value === category.userStatus)
      return index >= 0 ? index : 0
    },
    async onParticipationChange(category, event) {
      if (!this.repositories || this.saving) {
        return
      }
      const option = this.participationOptions[Number(event.detail.value)]
      if (!option) {
        return
      }
      this.saving = true
      try {
        await setParticipationStatus(this.repositories, {
          eventId: this.eventId,
          categoryId: category.id,
          userStatus: option.value
        })
        await this.reload()
        uni.showToast({ title: `已标记为${USER_STATUS_LABELS[option.value] || option.label}`, icon: 'none' })
      } catch (error) {
        uni.showToast({ title: describeEventError(error, '更新参赛状态失败'), icon: 'none' })
      } finally {
        this.saving = false
      }
    },
    async onToggleFavorite() {
      if (!this.repositories) {
        return
      }
      try {
        const result = await toggleFavorite(this.repositories, this.eventId)
        if (this.detail) {
          this.detail.isFavorite = result.favorite
        }
        uni.showToast({ title: result.favorite ? '已收藏' : '已取消收藏', icon: 'none' })
      } catch (error) {
        uni.showToast({ title: describeEventError(error, '操作失败'), icon: 'none' })
      }
    },
    openRegistration() {
      const url = this.detail ? this.detail.registrationUrl : ''
      if (!url) {
        uni.showToast({ title: '暂无报名链接', icon: 'none' })
        return
      }
      this.openUrl(url)
    },
    openOfficial() {
      const url = this.detail ? this.detail.officialUrl : ''
      if (!url) {
        uni.showToast({ title: '暂无官网信息', icon: 'none' })
        return
      }
      this.openUrl(url)
    },
    openUrl(url) {
      if (!/^https?:\/\//i.test(url)) {
        uni.showToast({ title: '链接格式不正确，无法打开', icon: 'none' })
        return
      }
      // #ifdef APP-PLUS
      plus.runtime.openURL(url, () => {
        uni.showToast({ title: '无法打开链接', icon: 'none' })
      })
      // #endif
      // #ifndef APP-PLUS
      window.open(url, '_blank')
      // #endif
    },
    goBack() {
      const pages = getCurrentPages()
      if (pages.length > 1) {
        uni.navigateBack()
      } else {
        // 赛事列表是 tabBar 页面，只能用 switchTab 回到它
        uni.switchTab({ url: '/pages/events/index' })
      }
    },
    coverText(name) {
      return typeof name === 'string' && name.length > 0 ? name.slice(0, 1) : '赛'
    }
  }
}
</script>

<style scoped>
.page {
  min-height: 100vh;
  padding: 24rpx 24rpx 48rpx;
  background-color: #F6F4ED;
  box-sizing: border-box;
}

.hero {
  padding: 28rpx;
  border-radius: 28rpx;
  background: #223F40;
}

.hero-top {
  display: flex;
  align-items: flex-start;
}

.cover {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 132rpx;
  height: 132rpx;
  border-radius: 22rpx;
  background: #237B65;
  overflow: hidden;
}

.cover-image {
  width: 132rpx;
  height: 132rpx;
}

.cover-text {
  font-size: 48rpx;
  font-weight: 700;
  color: #ffffff;
}

.hero-main {
  flex: 1;
  margin-left: 24rpx;
  min-width: 0;
}

.hero-title {
  font-size: 34rpx;
  font-weight: 700;
  color: #ffffff;
}

.hero-meta {
  display: block;
  margin-top: 10rpx;
  font-size: 24rpx;
  color: #D2DFCC;
}

.hero-venue {
  display: block;
  margin-top: 8rpx;
  font-size: 24rpx;
  color: #D2DFCC;
}

.hero-actions {
  display: flex;
  gap: 16rpx;
  margin-top: 24rpx;
}

.hero-hint {
  display: block;
  margin-top: 16rpx;
  font-size: 22rpx;
  color: #D2DFCC;
}

.card {
  margin-top: 20rpx;
  padding: 24rpx;
  background-color: #ffffff;
  border-radius: 24rpx;
  box-shadow: 0 8rpx 24rpx rgba(31, 41, 55, 0.06);
}

.card-title {
  font-size: 30rpx;
  font-weight: 600;
  color: #223F40;
}

.nearby-group { margin-top: 22rpx; }
.nearby-heading { display: block; font-size: 26rpx; font-weight: 600; color: #223F40; }
.nearby-place { padding: 18rpx 0; border-bottom: 1rpx solid #E0E4D8; }
.nearby-name { display: block; font-size: 26rpx; color: #223F40; }
.nearby-meta { display: block; margin-top: 5rpx; font-size: 22rpx; color: #61736C; }
.nearby-source { display: block; margin-top: 7rpx; font-size: 22rpx; color: #237B65; }

.card-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.card-count {
  font-size: 24rpx;
  color: #61736C;
}

.info-row {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  padding: 18rpx 0;
  border-bottom: 1rpx solid #E0E4D8;
}

.info-row:last-child {
  border-bottom: none;
}

.info-label {
  width: 180rpx;
  font-size: 26rpx;
  color: #61736C;
}

.info-value {
  flex: 1;
  font-size: 26rpx;
  color: #223F40;
  text-align: right;
  word-break: break-all;
}

.info-value.muted {
  color: #7C8B83;
}

.category {
  margin-top: 20rpx;
  padding: 20rpx;
  background-color: #F2F6EC;
  border-radius: 20rpx;
}

.category:first-of-type {
  margin-top: 16rpx;
}

.category-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
}

.category-name {
  font-size: 28rpx;
  font-weight: 600;
  color: #223F40;
}

.category-distance {
  font-size: 24rpx;
  color: #237B65;
}

.category-grid {
  display: flex;
  flex-wrap: wrap;
  margin-top: 12rpx;
}

.category-cell {
  width: 50%;
  padding: 10rpx 0;
}

.cell-label {
  display: block;
  font-size: 22rpx;
  color: #7C8B83;
}

.cell-value {
  display: block;
  margin-top: 4rpx;
  font-size: 26rpx;
  color: #223F40;
}

.cell-value.highlight {
  color: #237B65;
  font-weight: 600;
}

.category-period {
  display: block;
  margin-top: 8rpx;
  font-size: 22rpx;
  color: #61736C;
}

.category-actions {
  display: flex;
  margin-top: 16rpx;
}

.picker-btn {
  padding: 12rpx 24rpx;
  font-size: 24rpx;
  color: #237B65;
  background-color: #E9EDE2;
  border-radius: 999rpx;
}

.link-row {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  padding: 18rpx 0;
  border-bottom: 1rpx solid #E0E4D8;
}

.link-row:last-of-type {
  border-bottom: none;
}

.link-label {
  width: 160rpx;
  font-size: 26rpx;
  color: #61736C;
}

.link-value {
  flex: 1;
  font-size: 24rpx;
  color: #237B65;
  text-align: right;
  word-break: break-all;
}

.link-value.muted {
  color: #7C8B83;
}

.link-hint {
  display: block;
  margin-top: 12rpx;
  font-size: 22rpx;
  color: #7C8B83;
}

.page-footer {
  display: flex;
  justify-content: center;
  padding: 32rpx 0 8rpx;
}

.state {
  display: flex;
  flex-direction: column;
  align-items: center;
  padding: 120rpx 32rpx;
}

.state-title {
  font-size: 32rpx;
  font-weight: 600;
  color: #223F40;
}

.state-message {
  margin-top: 16rpx;
  font-size: 26rpx;
  color: #61736C;
  text-align: center;
  line-height: 1.6;
}

.state-message.error {
  color: #b42318;
}

.state-btn {
  margin-top: 32rpx;
}

.empty-inline {
  padding: 32rpx 0;
  text-align: center;
}

.empty-text {
  font-size: 26rpx;
  color: #7C8B83;
}

.link {
  margin-top: 20rpx;
  font-size: 26rpx;
  color: #237B65;
}

.btn {
  padding: 0 28rpx;
  height: 72rpx;
  line-height: 72rpx;
  font-size: 26rpx;
  border-radius: 16rpx;
}

.btn-primary {
  color: #ffffff;
  background: #237B65;
}

.btn-accent {
  color: #ffffff;
  background: #237B65;
}

.btn-ghost {
  color: #237B65;
  background-color: #ffffff;
  border: 1rpx solid #E0E4D8;
}
</style>
