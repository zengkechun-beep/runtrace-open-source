<template>
  <view class="rt-page events">
    <view class="rt-statusbar" :style="{ height: statusBarHeight + 'px' }"></view>

    <view class="rt-pad">
      <view class="hero">
        <view class="hero-top">
          <text class="rt-eyebrow">FIND YOUR NEXT START</text>
          <view class="fav-entry rt-tap" @click="goFavorites">
            <rt-icon name="bookmark" :size="21" :color="ICON_INK" />
          </view>
        </view>
        <text class="rt-title rt-serif hero-title">发现赛事</text>
        <text class="hero-sub">下一场，去你想去的地方。</text>
      </view>

      <view class="search">
        <rt-icon name="search" :size="19" :color="ICON_MUTED" />
        <input
          v-model="form.keyword"
          class="search-input"
          placeholder="赛事名称、城市"
          placeholder-class="search-ph"
          confirm-type="search"
          @confirm="onSearch"
        />
        <view class="search-go rt-tap" @click="onSearch">
          <rt-icon name="arrow-right" :size="19" :color="ICON_ACCENT" />
        </view>
      </view>

      <view class="filters">
        <picker class="filter-cell" mode="selector" :range="cityLabels" :value="cityIndex" @change="onCityChange">
          <view class="filter" :class="{ active: form.city !== 'all' }">
            <text class="filter-text" :class="{ active: form.city !== 'all' }">{{ cityLabel }}</text>
            <rt-icon name="chevron-down" :size="16" :color="ICON_INK" />
          </view>
        </picker>
        <picker class="filter-cell" mode="selector" :range="dateLabels" :value="dateIndex" @change="onDatePresetChange">
          <view class="filter" :class="{ active: form.datePreset !== 'upcoming' }">
            <text class="filter-text" :class="{ active: form.datePreset !== 'upcoming' }">{{ dateLabel }}</text>
            <rt-icon name="chevron-down" :size="16" :color="ICON_INK" />
          </view>
        </picker>
        <picker class="filter-cell" mode="selector" :range="distanceLabels" :value="distanceIndex" @change="onDistanceChange">
          <view class="filter" :class="{ active: form.distance !== 'all' }">
            <text class="filter-text" :class="{ active: form.distance !== 'all' }">{{ distanceLabel }}</text>
            <rt-icon name="chevron-down" :size="16" :color="ICON_INK" />
          </view>
        </picker>
        <picker class="filter-cell" mode="selector" :range="registrationLabels" :value="registrationIndex" @change="onRegistrationChange">
          <view class="filter" :class="{ active: form.registrationStatus !== 'all' }">
            <text class="filter-text" :class="{ active: form.registrationStatus !== 'all' }">{{ registrationLabel }}</text>
            <rt-icon name="chevron-down" :size="16" :color="ICON_INK" />
          </view>
        </picker>
      </view>

      <view v-if="form.datePreset === 'custom'" class="custom-date">
        <picker mode="date" :value="form.dateFrom" @change="onDateFromChange">
          <view class="custom-date-cell">
            <text>{{ form.dateFrom || '开始日期' }}</text>
          </view>
        </picker>
        <text class="custom-date-sep">至</text>
        <picker mode="date" :value="form.dateTo" @change="onDateToChange">
          <view class="custom-date-cell">
            <text>{{ form.dateTo || '结束日期' }}</text>
          </view>
        </picker>
      </view>

      <view class="result-head">
        <text class="result-count">{{ dateLabel }} · {{ total }} 场</text>
        <text class="reset rt-tap" :class="{ disabled: !filtersActive }" @click="onResetFilters">重置筛选</text>
      </view>

      <view class="sync-line">
        <text class="sync-text">{{ lastSyncedAt ? '资料更新于 ' + formatSyncTime(lastSyncedAt) : '本地赛事资料' }}</text>
        <view class="sync-action rt-tap" :class="{ busy: syncStatus === 'syncing' }" @click="onSync">
          <text class="sync-label">{{ syncStatus === 'syncing' ? '更新中…' : '更新资料' }}</text>
          <rt-icon name="refresh" :size="14" :color="ICON_ACCENT" />
        </view>
      </view>
      <text v-if="syncStatus === 'failed' || syncStatus === 'offline'" class="sync-alert">{{ syncHint }}</text>

      <view v-if="status === 'loading'" class="state">
        <text class="state-text">正在整理赛事…</text>
      </view>

      <view v-else-if="status === 'error'" class="state">
        <text class="state-title">赛事资料加载失败</text>
        <text class="state-sub">{{ errorMessage }}</text>
        <view class="rt-btn rt-btn--light state-btn" @click="reload">重新加载</view>
      </view>

      <view v-else-if="!events.length" class="state">
        <text class="state-title">没有符合条件的赛事</text>
        <text class="state-sub">换一个城市或时间，或者看看全部赛事。</text>
        <view class="rt-btn rt-btn--light state-btn" @click="onResetFilters">清除筛选</view>
      </view>

      <view v-else class="event-list">
        <EventListItem
          v-for="event in events"
          :key="event.id"
          :event="event"
          favorite-action
          @open="goDetail"
          @favorite="onToggleFavorite"
        />
      </view>

      <view v-if="hasMore" class="load-more rt-tap" @click="loadMore">
        <text class="load-more-text">{{ loadingMore ? '正在加载…' : hasMore ? '加载更多' : '已经到底了，共 ' + total + ' 场' }}</text>
      </view>

      <text class="footnote">报名状态与交通安排以赛事官方信息为准</text>
    </view>
  </view>
</template>

<script>
import EventListItem from '../../components/EventListItem.vue'
import RtIcon from '../../components/RtIcon.vue'
import { ICON_INK, ICON_MUTED, ICON_ACCENT } from '../../utils/icons.js'
import { ensureRepositories } from '../../services/running/db-access.js'
import {
  DATE_PRESET_OPTIONS,
  DISTANCE_OPTIONS,
  REGISTRATION_STATUS_OPTIONS,
  describeEventError,
  formatDateOnly,
  hasActiveFilters,
  listEventCards,
  loadCityOptions,
  toggleFavorite
} from '../../services/events/event-service.js'
import { SYNC_ERROR_CODES } from '../../services/sync/sync-api.js'
import bundledEvents from '../../static/data/events-seed.json'
import { ensureBundledEvents, updatePublicEvents } from '../../services/sync/public-events.js'
import { applyPendingFilters, consumePendingEventQuery } from '../../services/home/navigation-bridge.js'
import { formatSyncTime, loadSyncState } from '../../services/sync/sync-state.js'
import loadGuard from '../../mixins/load-guard.js'

const PAGE_SIZE = 10

export default {
  components: { EventListItem, RtIcon },
  mixins: [loadGuard],
  data() {
    return {
      statusBarHeight: 20,
      ICON_INK,
      ICON_MUTED,
      ICON_ACCENT,
      status: 'loading',
      errorMessage: '',
      events: [],
      total: 0,
      hasMore: false,
      loadingMore: false,
      repositories: null,
      cities: [{ value: 'all', label: '全部城市' }],
      today: formatDateOnly(new Date()),
      pageSize: PAGE_SIZE,
      offset: 0,
      form: {
        keyword: '',
        city: 'all',
        datePreset: 'upcoming',
        dateFrom: '',
        dateTo: '',
        distance: 'all',
        registrationStatus: 'all'
      },
      dateOptions: DATE_PRESET_OPTIONS,
      distanceOptions: DISTANCE_OPTIONS,
      registrationOptions: REGISTRATION_STATUS_OPTIONS,
      syncStatus: 'idle',
      syncError: '',
      lastSyncedAt: null,
      syncSummary: null
    }
  },
  computed: {
    syncStatusLabel() {
      if (this.syncStatus === 'syncing') return '同步中'
      if (this.syncStatus === 'failed') return '同步失败'
      if (this.syncStatus === 'offline') return '无网络'
      if (this.syncStatus === 'snapshot') return '快照已更新'
      if (this.syncStatus === 'success') return '已同步'
      return this.lastSyncedAt ? '已同步' : '尚未同步'
    },
    syncHint() {
      if (this.syncStatus === 'syncing') return '正在更新公共赛事资料…'
      if (this.syncStatus === 'snapshot') {
        return `已从公共快照更新：${formatSyncTime(this.lastSyncedAt)}`
      }
      if (this.syncStatus === 'failed' || this.syncStatus === 'offline') {
        return this.syncError || '同步失败，可继续使用本地缓存并稍后重试'
      }
      if (this.lastSyncedAt) {
        return `上次同步：${formatSyncTime(this.lastSyncedAt)}（本地缓存始终可用）`
      }
      return '从赛事服务同步公共赛事资料，个人成绩与收藏只保存在本机'
    },
    cityLabels() {
      return this.cities.map((city) => city.label)
    },
    cityIndex() {
      const index = this.cities.findIndex((city) => city.value === this.form.city)
      return index >= 0 ? index : 0
    },
    cityLabel() {
      return this.cities[this.cityIndex] ? this.cities[this.cityIndex].label : '全部城市'
    },
    dateLabels() {
      return this.dateOptions.map((option) => option.label)
    },
    dateIndex() {
      const index = this.dateOptions.findIndex((option) => option.value === this.form.datePreset)
      return index >= 0 ? index : 0
    },
    dateLabel() {
      return this.dateOptions[this.dateIndex] ? this.dateOptions[this.dateIndex].label : '全部时间'
    },
    distanceLabels() {
      return this.distanceOptions.map((option) => option.label)
    },
    distanceIndex() {
      const index = this.distanceOptions.findIndex((option) => option.value === this.form.distance)
      return index >= 0 ? index : 0
    },
    distanceLabel() {
      const option = this.distanceOptions[this.distanceIndex]
      return option ? option.label : '全部项目'
    },
    registrationLabels() {
      return this.registrationOptions.map((option) => option.label)
    },
    registrationIndex() {
      const index = this.registrationOptions.findIndex(
        (option) => option.value === this.form.registrationStatus
      )
      return index >= 0 ? index : 0
    },
    registrationLabel() {
      const option = this.registrationOptions[this.registrationIndex]
      return option ? option.label : '全部状态'
    },
    filtersActive() {
      return hasActiveFilters(this.form)
    }
  },
  onLoad() {
    const systemInfo = uni.getSystemInfoSync()
    this.statusBarHeight = systemInfo.statusBarHeight || 20
  },
  onShow() {
    // 首页 / 城市网格通过 switchTab 跳转时无法携带查询参数，这里从内存桥取一次性条件
    this.applyPendingQuery()
    this.reload()
  },
  onReachBottom() {
    if (this.hasMore && !this.loadingMore) {
      this.loadMore()
    }
  },
  methods: {
    applyPendingQuery() {
      const pending = consumePendingEventQuery()
      if (!pending) {
        return
      }
      // 首页跳转视为一次新的筛选：由导航桥统一清空其它条件并补城市选项，
      // 避免上次遗留的关键词把本次城市结果过滤成空列表。
      this.cities = applyPendingFilters(this.form, pending, this.cities)
      this.offset = 0
    },
    async loadSyncStatus() {
      if (!this.repositories) return
      try {
        const state = await loadSyncState(this.repositories)
        this.lastSyncedAt = state.lastSyncedAt
      } catch (error) {
        this.lastSyncedAt = null
      }
    },
    async onSync() {
      await this.runSync({ full: false })
    },
    async onFullSync() {
      // 全量校准：把游标退回 0 重新拉一遍，用于「换手机 / 恢复备份 / 本地库被清理」
      // 之后补齐游标之前的历史赛事（增量同步永远拉不到这些行）。
      await this.runSync({ full: true })
    },
    async runSync({ full = false } = {}) {
      if (this.syncStatus === 'syncing') return
      this.syncStatus = 'syncing'
      this.syncError = ''
      try {
        const repositories = this.repositories || (await ensureRepositories())
        this.repositories = repositories
        const summary = await updatePublicEvents({ repositories, full })
        this.syncSummary = summary
        this.lastSyncedAt = summary.lastSyncedAt
        this.syncStatus = summary.source === 'snapshot' ? 'snapshot' : 'success'
        this.cities = await loadCityOptions(repositories)
        await this.reload({ reset: true })
        uni.showToast({ title: summary.source === 'snapshot' ? '公共赛事资料已更新' : '赛事资料同步完成', icon: 'none' })
      } catch (error) {
        const offline = [SYNC_ERROR_CODES.NETWORK_UNAVAILABLE, SYNC_ERROR_CODES.TIMEOUT].includes(error && error.code)
        this.syncStatus = offline ? 'offline' : 'failed'
        this.syncError = error && error.message ? error.message : '更新失败，可继续浏览本地资料'
        uni.showToast({ title: '更新失败，已保留本地资料', icon: 'none' })
      }
    },
    async reload({ reset = true } = {}) {
      // 第十七阶段：请求令牌防止「旧请求后返回覆盖新筛选结果」
      const token = this.beginLoad()
      if (!this.status || reset) {
        this.status = 'loading'
      }
      this.errorMessage = ''
      if (reset) {
        this.offset = 0
      }

      try {
        if (!this.repositories) {
          this.repositories = await ensureRepositories()
          await ensureBundledEvents(this.repositories, bundledEvents)
          this.cities = await loadCityOptions(this.repositories)
          await this.loadSyncStatus()
        }

        const result = await listEventCards(
          this.repositories,
          {
            ...this.form,
            limit: this.pageSize,
            offset: this.offset
          },
          { today: this.today }
        )

        if (!this.isLoadCurrent(token)) {
          return
        }

        if (reset) {
          this.events = result.events
        } else {
          this.events = this.events.concat(result.events)
        }
        this.total = result.total
        this.hasMore = result.hasMore
        this.status = 'ready'
      } catch (error) {
        if (!this.isLoadCurrent(token)) {
          return
        }
        this.status = 'error'
        this.errorMessage = describeEventError(error, '赛事加载失败，请稍后重试')
      }
    },
    async loadMore() {
      if (this.loadingMore || !this.hasMore) {
        return
      }
      this.loadingMore = true
      this.offset += this.pageSize
      try {
        await this.reload({ reset: false })
      } finally {
        this.loadingMore = false
      }
    },
    onSearch() {
      this.reload()
    },
    onClearKeyword() {
      this.form.keyword = ''
      this.reload()
    },
    onCityChange(event) {
      const option = this.cities[Number(event.detail.value)]
      this.form.city = option ? option.value : 'all'
      this.reload()
    },
    onDatePresetChange(event) {
      const option = this.dateOptions[Number(event.detail.value)]
      this.form.datePreset = option ? option.value : 'all'
      if (this.form.datePreset === 'custom' && !this.form.dateFrom && !this.form.dateTo) {
        return
      }
      this.reload()
    },
    onDateFromChange(event) {
      this.form.dateFrom = event.detail.value
      this.reload()
    },
    onDateToChange(event) {
      this.form.dateTo = event.detail.value
      this.reload()
    },
    onDistanceChange(event) {
      const option = this.distanceOptions[Number(event.detail.value)]
      this.form.distance = option ? option.value : 'all'
      this.reload()
    },
    onRegistrationChange(event) {
      const option = this.registrationOptions[Number(event.detail.value)]
      this.form.registrationStatus = option ? option.value : 'all'
      this.reload()
    },
    onResetFilters() {
      this.form.city = 'all'
      this.form.datePreset = 'upcoming'
      this.form.dateFrom = ''
      this.form.dateTo = ''
      this.form.distance = 'all'
      this.form.registrationStatus = 'all'
      this.form.keyword = ''
      this.reload()
    },
    async onToggleFavorite(event) {
      if (!this.repositories) {
        return
      }
      try {
        const result = await toggleFavorite(this.repositories, event.id)
        const target = this.events.find((item) => item.id === event.id)
        if (target) {
          target.isFavorite = result.favorite
        }
        uni.showToast({ title: result.favorite ? '已收藏' : '已取消收藏', icon: 'none' })
      } catch (error) {
        uni.showToast({ title: describeEventError(error, '操作失败'), icon: 'none' })
      }
    },
    formatSyncTime(value) {
      return formatSyncTime(value)
    },
    goFavorites() {
      uni.navigateTo({ url: '/pages/events/favorites' })
    },
    goDetail(eventId) {
      uni.navigateTo({ url: `/pages/events/detail?id=${eventId}` })
    },
    coverText(name) {
      return typeof name === 'string' && name.length > 0 ? name.slice(0, 1) : '赛'
    },
    statusClass(event) {
      if (event.registrationSummary === '报名中') {
        return 'on'
      }
      if (event.registrationSummary === '报名已截止') {
        return 'off'
      }
      return 'pending'
    }
  }
}
</script>
<style scoped>
.events {
  min-height: 100vh;
}
.hero {
  padding-top: 26rpx;
}
.hero-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
}
.fav-entry {
  width: 72rpx;
  height: 72rpx;
  display: flex;
  align-items: center;
  justify-content: flex-end;
}
.hero-title {
  display: block;
  margin-top: 10rpx;
  font-size: 66rpx;
  letter-spacing: 2rpx;
}
.hero-sub {
  display: block;
  margin-top: 18rpx;
  font-size: 27rpx;
  color: #61736C;
}

.search {
  display: flex;
  align-items: center;
  height: 92rpx;
  margin-top: 36rpx;
  padding: 0 26rpx;
  background: #FFFEF9;
  border: 1px solid #E0E4D8;
  border-radius: 25rpx;
}
.search-input {
  flex: 1;
  min-width: 0;
  height: 92rpx;
  margin-left: 16rpx;
  padding: 0;
  border: 0;
  background: transparent;
  font-size: 27rpx;
  color: #223F40;
}
.search-ph {
  color: #97A69F;
}
.search-go {
  width: 60rpx;
  height: 60rpx;
  display: flex;
  align-items: center;
  justify-content: flex-end;
}

.filters {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  margin-top: 24rpx;
}
.filter-cell {
  width: 48.6%;
  margin-top: 16rpx;
}
.filter {
  display: flex;
  align-items: center;
  justify-content: space-between;
  height: 84rpx;
  padding: 0 24rpx;
  background: #FFFEF9;
  border: 1px solid #E0E4D8;
  border-radius: 19rpx;
}
.filter.active {
  border-color: #9DBFAE;
  background: #F2F6EC;
}
.filter-text {
  font-size: 26rpx;
  color: #223F40;
}
.filter-text.active {
  color: #237B65;
  font-weight: 600;
}

.custom-date {
  display: flex;
  align-items: center;
  margin-top: 16rpx;
}
.custom-date-cell {
  flex: 1;
  height: 82rpx;
  line-height: 82rpx;
  padding: 0 22rpx;
  background: #FFFEF9;
  border: 1px solid #E0E4D8;
  border-radius: 19rpx;
  font-size: 25rpx;
  color: #223F40;
}
.custom-date-sep {
  margin: 0 16rpx;
  font-size: 24rpx;
  color: #61736C;
}
.custom-date picker {
  flex: 1;
}

.result-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-top: 38rpx;
}
.result-count {
  font-size: 24rpx;
  color: #61736C;
}
.reset {
  font-size: 24rpx;
  color: #61736C;
}
.reset.disabled {
  color: #B7C2BA;
}

.sync-line {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-top: 16rpx;
}
.sync-text {
  font-size: 21rpx;
  color: #8C9A92;
}
.sync-action {
  display: flex;
  align-items: center;
  padding: 8rpx 0 8rpx 12rpx;
}
.sync-action .sync-label {
  font-size: 23rpx;
  color: #237B65;
  margin-right: 8rpx;
}
.sync-action.busy {
  opacity: 0.6;
}
.sync-alert {
  display: block;
  margin-top: 8rpx;
  font-size: 21rpx;
  line-height: 1.6;
  color: #946B35;
}

.event-list {
  margin-top: 12rpx;
}

.state {
  padding: 120rpx 0 60rpx;
  display: flex;
  flex-direction: column;
  align-items: center;
}
.state-title {
  font-size: 30rpx;
  font-weight: 600;
  color: #223F40;
}
.state-text {
  font-size: 26rpx;
  color: #61736C;
}
.state-sub {
  margin-top: 12rpx;
  font-size: 24rpx;
  line-height: 1.7;
  color: #61736C;
  text-align: center;
}
.state-btn {
  margin-top: 30rpx;
}

.load-more {
  padding: 34rpx 0 10rpx;
  text-align: center;
}
.load-more-text {
  font-size: 23rpx;
  color: #8C9A92;
}
.footnote {
  display: block;
  margin-top: 34rpx;
  font-size: 21rpx;
  line-height: 1.7;
  color: #8C9A92;
}
</style>
