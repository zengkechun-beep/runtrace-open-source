<template>
  <view class="rt-page home">
    <view class="rt-statusbar" :style="{ height: statusBarHeight + 'px' }"></view>

    <!-- 启动态 -->
    <view v-if="bootStatus === 'initializing'" class="boot-state">
      <text class="boot-text">正在准备你的跑迹…</text>
    </view>

    <view v-else-if="bootStatus === 'failed'" class="boot-state">
      <text class="boot-title">本地数据暂时打不开</text>
      <text class="boot-text">{{ bootError }}</text>
      <view class="rt-btn boot-btn" @click="onRetry">{{ retrying ? '正在重试…' : '重试' }}</view>
    </view>

    <block v-else>
      <view class="rt-pad">
        <!-- 品牌与城市 -->
        <view class="brand-row">
          <view class="brand">
            <text class="brand-name">跑迹</text>
            <text class="brand-en">RUNTRACE</text>
          </view>
          <view class="city-chip rt-tap" @click="citySheet = true">
            <rt-icon name="pin" :size="14" :color="ICON_MUTED" />
            <text class="city-text">{{ city }} · 广东</text>
          </view>
        </view>

        <!-- 情绪标题 -->
        <view class="intro">
          <text class="rt-eyebrow">EVERY FINISH, A NEW STORY</text>
          <text class="rt-title rt-serif headline">下一站，</text>
          <text class="rt-title rt-serif headline">跑向哪里？</text>
          <text class="intro-sub">去一座城，留下一段属于你的跑迹。</text>
          <view class="catalogue-update rt-tap" @click="updateCatalogue">
            <text>{{ updatingCatalogue ? '正在更新赛事…' : '更新公共赛事资料' }}</text>
            <rt-icon name="refresh" :size="14" :color="ICON_ACCENT" />
          </view>
          <text v-if="catalogueError" class="catalogue-error">{{ catalogueError }}</text>
        </view>

        <!-- 搜索 -->
        <view class="search rt-tap" @click="focusSearch">
          <rt-icon name="search" :size="19" :color="ICON_MUTED" />
          <input
            v-model="keyword"
            class="search-input"
            placeholder="搜索赛事、城市"
            placeholder-class="search-ph"
            confirm-type="search"
            :focus="searchFocused"
            @blur="searchFocused = false"
            @confirm="onSearch"
          />
          <view class="search-go" @click.stop="onSearch">
            <rt-icon name="arrow-right" :size="19" :color="ICON_ACCENT" />
          </view>
        </view>

        <text v-if="locationHint" class="location-hint">{{ locationHint }}</text>

        <!-- 本周末 / 下一场精选 -->
        <view v-if="status === 'loading'" class="feature feature--loading">
          <text class="feature-kicker">THIS WEEKEND / 本周末</text>
          <view class="skeleton skeleton-title"></view>
          <view class="skeleton skeleton-sub"></view>
        </view>

        <view
          v-else-if="feature.event"
          class="feature rt-tap"
          @click="goEventDetail(feature.event.id)"
        >
          <view class="feature-art">
            <view class="arc arc-1"></view>
            <view class="arc arc-2"></view>
          </view>
          <text class="feature-kicker">{{ feature.isWeekend ? 'THIS WEEKEND / 本周末' : 'NEXT START / 下一场' }}</text>
          <text class="feature-title">{{ featureHeading }}</text>
          <text class="feature-title">{{ featureSub }}</text>
          <text class="feature-meta">{{ featureDotDate }} · {{ feature.event.city || '城市待定' }} · {{ featureProject }}</text>
          <view class="feature-btn rt-tap" @click.stop="goEventDetail(feature.event.id)">
            <text class="feature-btn-text">看看这场比赛</text>
            <rt-icon name="arrow-up-right" :size="16" :color="ICON_INK" />
          </view>
        </view>

        <view v-else-if="status === 'error'" class="feature feature--empty">
          <text class="feature-kicker">EVERY FINISH, A NEW STORY</text>
          <text class="feature-title feature-title--dark">赛事资料加载失败</text>
          <text class="feature-meta feature-meta--dark">{{ errorMessage }}</text>
          <view class="feature-btn feature-btn--outline rt-tap" @click="reload">
            <text class="feature-btn-text feature-btn-text--dark">重新加载</text>
          </view>
        </view>

        <view v-else class="feature feature--empty">
          <text class="feature-kicker">NEXT START / 下一场</text>
          <text class="feature-title feature-title--dark">下一场比赛，</text>
          <text class="feature-title feature-title--dark">正在整理。</text>
          <text class="feature-meta feature-meta--dark">赛事资料更新后会出现在这里。</text>
          <view class="feature-btn feature-btn--outline rt-tap" @click="goEvents">
            <text class="feature-btn-text feature-btn--text">去赛事中心</text>
            <rt-icon name="arrow-up-right" :size="16" :color="ICON_INK" />
          </view>
        </view>

        <!-- 值得出发 -->
        <view class="section-head">
          <text class="rt-section-title">值得出发</text>
          <view class="rt-link rt-tap" @click="goEvents">
            <text class="rt-link--accent">全部赛事</text>
            <rt-icon name="arrow-up-right" :size="13" :color="ICON_ACCENT" />
          </view>
        </view>

        <view v-if="home.recommended && home.recommended.length" class="event-list">
          <EventListItem
            v-for="event in home.recommended"
            :key="event.id"
            :event="event"
            :favorite-action="true"
            @open="goEventDetail"
            @favorite="onToggleFavorite"
          />
        </view>
        <view v-else class="list-empty">
          <text class="list-empty-title">近期还没有可推荐的赛事</text>
          <text class="list-empty-sub">去赛事中心看看广东各地的比赛。</text>
        </view>

        <!-- 最近一次抵达 -->
        <view class="section-head">
          <text class="rt-section-title">最近的一次抵达</text>
          <view class="rt-link rt-tap" @click="goRunning">
            <text>我的足迹</text>
            <rt-icon name="arrow-up-right" :size="13" :color="ICON_MUTED" />
          </view>
        </view>

        <view v-if="recentRecord" class="finish-card rt-tap" @click="goRecordDetail(recentRecord.id)">
          <view class="finish-head">
            <text class="finish-kicker">FINISHER / {{ recentRecord.projectName }}</text>
            <rt-icon name="medal" :size="19" :color="ICON_MUTED" />
          </view>
          <text class="finish-time rt-num">{{ recentRecord.timeText }}</text>
          <text class="finish-name">{{ recentRecord.eventName }}</text>
          <view class="finish-dash"></view>
          <view class="finish-meta">
            <text>{{ recentRecord.dateText }} · {{ recentRecord.city }}</text>
            <text class="rt-num">{{ recentRecord.distanceText }}</text>
          </view>
        </view>

        <view v-else class="empty-card">
          <text class="empty-title">第一段跑迹，等你写下</text>
          <text class="empty-sub">记下第一场完赛成绩，这里会留下你的第一次抵达。</text>
          <view class="rt-btn rt-btn--light empty-btn rt-tap" @click="goAddRecord">添加完赛成绩</view>
        </view>

        <!-- 广东赛事地图 -->
        <view class="map-entry rt-tap" @click="goMap">
          <view class="map-text">
            <text class="map-title">广东赛事地图</text>
            <text class="map-sub">从一座城市，找到下一场出发</text>
          </view>
          <rt-icon name="arrow-up-right" :size="17" :color="ICON_ACCENT" />
        </view>

        <text class="updated-at">{{ updatedAtLabel ? '赛事资料更新于 ' + updatedAtLabel : '赛事资料以赛事官方信息为准' }}</text>
      </view>
    </block>

    <!-- 城市选择 -->
    <view v-if="citySheet" class="sheet-mask" @click="citySheet = false">
      <view class="sheet" @click.stop>
        <view class="sheet-head">
          <text class="sheet-title">选择城市</text>
          <text class="sheet-loc rt-tap" @click="useLocationFromSheet">使用当前位置</text>
        </view>
        <scroll-view scroll-y class="sheet-list">
          <view
            v-for="item in cities"
            :key="item"
            class="sheet-item rt-tap"
            :class="{ active: item === city }"
            @click="chooseCity(item)"
          >
            <text class="sheet-item-text">{{ item }}</text>
            <rt-icon v-if="item === city" name="check" :size="17" :color="ICON_ACCENT" />
          </view>
        </scroll-view>
        <view class="sheet-safe"></view>
      </view>
    </view>
  </view>
</template>

<script>
import EventListItem from '../../components/EventListItem.vue'
import RtIcon from '../../components/RtIcon.vue'
import {
  getBootstrapState,
  subscribeBootstrapState,
  retryDatabase
} from '../../db/index.js'
import { ensureRepositories, describePageError } from '../../services/running/db-access.js'
import { GUANGDONG_CITIES, toggleFavorite } from '../../services/events/event-service.js'
import { loadHomeData, todayDateOnly } from '../../services/home/home-service.js'
import { nearestGuangdongCity } from '../../services/home/city-locator.js'
import { setPendingEventQuery } from '../../services/home/navigation-bridge.js'
import { formatSyncTime, loadSyncState } from '../../services/sync/sync-state.js'
import {
  featureHeading,
  featureSubheading,
  formatDotDate,
  pickFeaturedEvent,
  projectFullLabel
} from '../../services/home/home-present.js'
import { ICON_MUTED, ICON_ACCENT, ICON_INK } from '../../utils/icons.js'
import bundledEvents from '../../static/data/events-seed.json'
import { ensureBundledEvents, updatePublicEvents } from '../../services/sync/public-events.js'

const DEFAULT_CITY = '广州'
const CITY_SETTING_KEY = 'home.city'

export default {
  components: { EventListItem, RtIcon },
  data() {
    return {
      statusBarHeight: 20,
      bootStatus: 'idle',
      bootError: '',
      retrying: false,
      status: 'loading',
      errorMessage: '',
      lastLoadedAt: 0,
      repositories: null,
      keyword: '',
      searchFocused: false,
      city: DEFAULT_CITY,
      cities: GUANGDONG_CITIES,
      citySheet: false,
      locationHint: '',
      lastSyncedAt: null,
      updatingCatalogue: false,
      catalogueError: '',
      today: todayDateOnly(),
      home: {
        recommended: [],
        cityEntries: [],
        statsView: {
          totalRuns: '0',
          totalDistance: '0',
          cityCount: '0',
          marathonCount: '0',
          halfCount: '0',
          bestMarathon: '',
          bestHalf: ''
        },
        recentRecords: [],
        footprint: { cities: [], totalCities: 0, totalRecords: 0 },
        hasRecords: false,
        hasEvents: false
      },
      ICON_MUTED,
      ICON_ACCENT,
      ICON_INK
    }
  },
  computed: {
    feature() {
      return pickFeaturedEvent(this.home.recommended, this.today)
    },
    featureHeading() {
      return this.feature.event ? featureHeading(this.feature.event) : ''
    },
    featureSub() {
      return this.feature.event ? featureSubheading(this.feature.event) : ''
    },
    featureDotDate() {
      return this.feature.event ? formatDotDate(this.feature.event.startDate) : ''
    },
    featureProject() {
      return this.feature.event ? projectFullLabel(this.feature.event) : ''
    },
    recentRecord() {
      return (this.home.recentRecords && this.home.recentRecords[0]) || null
    },
    updatedAtLabel() {
      return this.lastSyncedAt ? formatSyncTime(this.lastSyncedAt) : ''
    }
  },
  onLoad() {
    const systemInfo = uni.getSystemInfoSync()
    this.statusBarHeight = systemInfo.statusBarHeight || 20
    this.unsubscribeBootstrap = subscribeBootstrapState((state) => this.applyBootstrap(state))
    this.applyBootstrap(getBootstrapState())
  },
  onShow() {
    this.today = todayDateOnly()
    if (this.bootStatus === 'ready' && Date.now() - this.lastLoadedAt > 1500) {
      this.loadHome({ silent: true })
    }
  },
  onUnload() {
    if (this.unsubscribeBootstrap) {
      this.unsubscribeBootstrap()
      this.unsubscribeBootstrap = null
    }
  },
  methods: {
    applyBootstrap(state) {
      this.bootStatus = state.status
      this.bootError = state.error && state.error.message ? state.error.message : ''
      if (state.status === 'ready') {
        this.loadHome({ silent: false })
      }
    },
    async loadHome({ silent }) {
      if (!silent) {
        this.status = 'loading'
      }
      this.errorMessage = ''
      try {
        if (!this.repositories) {
          this.repositories = await ensureRepositories()
        }
        await ensureBundledEvents(this.repositories, bundledEvents)
        await this.applySavedCity(this.repositories)
        const today = todayDateOnly()
        this.today = today
        const [data, syncState] = await Promise.all([
          loadHomeData({ repositories: this.repositories, today }),
          loadSyncState(this.repositories)
        ])
        this.home = data
        this.lastSyncedAt = syncState.lastSyncedAt
        this.status = 'ready'
        this.lastLoadedAt = Date.now()
      } catch (error) {
        this.status = 'error'
        this.errorMessage = describePageError(error, '首页数据加载失败，请稍后重试')
      }
    },
    reload() {
      return this.loadHome({ silent: false })
    },
    async updateCatalogue() {
      if (this.updatingCatalogue) return
      this.updatingCatalogue = true
      this.catalogueError = ''
      try {
        const repositories = this.repositories || (await ensureRepositories())
        this.repositories = repositories
        await updatePublicEvents({ repositories })
        await this.loadHome({ silent: true })
        uni.showToast({ title: '赛事资料已更新', icon: 'none' })
      } catch (error) {
        this.catalogueError = describePageError(error, '更新失败，可继续浏览本地资料')
        uni.showToast({ title: '更新失败，已保留本地资料', icon: 'none' })
      } finally {
        this.updatingCatalogue = false
      }
    },
    async applySavedCity(repositories) {
      try {
        const saved = await repositories.appSettings.getValue(CITY_SETTING_KEY)
        if (typeof saved === 'string' && saved.trim().length > 0) {
          this.city = saved.trim()
        }
      } catch (error) {
        console.warn('[RunTrace] 读取首页城市失败：', error && error.message ? error.message : error)
      }
    },
    async chooseCity(city) {
      this.city = city
      this.citySheet = false
      this.locationHint = ''
      await this.persistCity(city)
    },
    async persistCity(city) {
      if (!this.repositories) {
        return
      }
      try {
        await this.repositories.appSettings.setValue(CITY_SETTING_KEY, city)
      } catch (error) {
        console.warn('[RunTrace] 保存首页城市失败：', error && error.message ? error.message : error)
      }
    },
    useLocationFromSheet() {
      this.citySheet = false
      this.onUseLocation()
    },
    onUseLocation() {
      // 只有用户主动点击才请求定位授权，绝不静默获取
      uni.getLocation({
        type: 'gcj02',
        success: async (result) => {
          const matched = nearestGuangdongCity(result.latitude, result.longitude)
          if (!matched) {
            this.locationHint = '当前位置不在广东省范围内，可手动选择城市'
            return
          }
          this.city = matched.city
          this.locationHint = `已按当前位置选择：${matched.city}`
          await this.persistCity(matched.city)
        },
        fail: () => {
          this.locationHint = '未获得位置授权，可手动选择城市，首页功能不受影响'
        }
      })
    },
    focusSearch() {
      this.searchFocused = true
    },
    onSearch() {
      const keyword = this.keyword.trim()
      setPendingEventQuery({ keyword })
      uni.switchTab({ url: '/pages/events/index' })
    },
    goEvents() {
      setPendingEventQuery({})
      uni.switchTab({ url: '/pages/events/index' })
    },
    async onToggleFavorite(event) {
      if (!this.repositories || !event) {
        return
      }
      try {
        const result = await toggleFavorite(this.repositories, event.id)
        const target = (this.home.recommended || []).find((item) => item.id === event.id)
        if (target) {
          target.isFavorite = result.favorite
        }
        this.home = { ...this.home, recommended: [...this.home.recommended] }
        uni.showToast({ title: result.favorite ? '已收藏' : '已取消收藏', icon: 'none' })
      } catch (error) {
        uni.showToast({ title: describePageError(error, '操作失败'), icon: 'none' })
      }
    },
    goRunning() {
      uni.switchTab({ url: '/pages/running/index' })
    },
    goMap() {
      uni.navigateTo({ url: '/pages/running/map' })
    },
    goRecordDetail(id) {
      if (!id) {
        return
      }
      uni.navigateTo({ url: `/pages/running/record-detail?id=${id}` })
    },
    goAddRecord() {
      uni.navigateTo({ url: '/pages/running/record-form' })
    },
    goEventDetail(id) {
      if (!id) {
        return
      }
      uni.navigateTo({ url: `/pages/events/detail?id=${id}` })
    },
    async onRetry() {
      if (this.retrying) {
        return
      }
      this.retrying = true
      this.bootError = ''
      try {
        await retryDatabase()
      } catch (error) {
        console.error('[RunTrace] 重试数据库初始化失败：', error && error.message ? error.message : error)
      } finally {
        this.retrying = false
      }
    }
  }
}
</script>

<style scoped>
.home {
  padding-top: 0;
}
.boot-state {
  padding: 320rpx 72rpx 0;
  display: flex;
  flex-direction: column;
  align-items: center;
}
.boot-title {
  font-size: 32rpx;
  font-weight: 600;
  color: #223F40;
}
.boot-text {
  margin-top: 18rpx;
  font-size: 25rpx;
  line-height: 1.7;
  color: #61736C;
  text-align: center;
}
.boot-btn {
  margin-top: 40rpx;
}

/* 品牌 */
.brand-row {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  padding-top: 18rpx;
}
.brand {
  display: flex;
  flex-direction: column;
}
.brand-name {
  font-size: 44rpx;
  font-weight: 700;
  letter-spacing: 2rpx;
  color: #223F40;
  line-height: 1.2;
}
.brand-en {
  margin-top: 4rpx;
  font-size: 19rpx;
  letter-spacing: 6rpx;
  color: #61736C;
}
.city-chip {
  display: flex;
  align-items: center;
  padding: 10rpx 6rpx 10rpx 8rpx;
  margin-top: 8rpx;
}
.city-text {
  margin-left: 6rpx;
  font-size: 25rpx;
  color: #223F40;
  letter-spacing: 1rpx;
}

/* 标题区 */
.intro {
  padding-top: 44rpx;
}
.headline {
  display: block;
  margin-top: 4rpx;
}
.intro .rt-eyebrow {
  display: block;
  margin-bottom: 18rpx;
}
.intro-sub {
  display: block;
  margin-top: 22rpx;
  font-size: 27rpx;
  line-height: 1.7;
  color: #61736C;
}

/* 搜索 */
.search {
  display: flex;
  align-items: center;
  height: 92rpx;
  margin-top: 38rpx;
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
.location-hint {
  display: block;
  margin-top: 14rpx;
  font-size: 23rpx;
  color: #61736C;
}

/* 精选卡 */
.feature {
  position: relative;
  margin-top: 38rpx;
  padding: 40rpx 38rpx 38rpx;
  background: #223F40;
  border-radius: 33rpx;
  overflow: hidden;
}
.feature-art {
  position: absolute;
  right: -120rpx;
  top: -40rpx;
  width: 520rpx;
  height: 520rpx;
  pointer-events: none;
}
.arc {
  position: absolute;
  border: 2rpx solid rgba(210, 223, 204, 0.22);
  border-radius: 50%;
}
.arc-1 {
  right: 0;
  top: 0;
  width: 500rpx;
  height: 500rpx;
}
.arc-2 {
  right: 60rpx;
  top: 60rpx;
  width: 380rpx;
  height: 380rpx;
  border-color: rgba(210, 223, 204, 0.16);
}
.feature-kicker {
  position: relative;
  font-size: 21rpx;
  letter-spacing: 2.5rpx;
  color: #D2DFCC;
  font-weight: 500;
}
.feature-title {
  position: relative;
  display: block;
  margin-top: 16rpx;
  font-size: 50rpx;
  line-height: 1.4;
  font-weight: 600;
  color: #FFFEF9;
  letter-spacing: 1rpx;
}
.feature-title--dark {
  color: #223F40;
  font-size: 40rpx;
}
.feature-meta {
  position: relative;
  display: block;
  margin-top: 18rpx;
  font-size: 25rpx;
  color: #C7D6C6;
}
.feature-meta--dark {
  color: #61736C;
}
.feature-btn {
  position: relative;
  display: inline-flex;
  align-items: center;
  margin-top: 30rpx;
  height: 76rpx;
  padding: 0 26rpx;
  background: #E9EDE2;
  border-radius: 15rpx;
}
.feature-btn-text {
  font-size: 25rpx;
  font-weight: 600;
  color: #223F40;
  margin-right: 12rpx;
}
.feature-btn--outline {
  background: transparent;
  border: 1px solid #E0E4D8;
}
.feature-btn--text {
  color: #223F40;
}
.feature--empty {
  background: #FFFEF9;
  border: 1px solid #E0E4D8;
}
.feature--empty .feature-kicker {
  color: #237B65;
}
.feature--loading {
  min-height: 300rpx;
}
.skeleton {
  background: rgba(255, 255, 255, 0.14);
  border-radius: 10rpx;
}
.skeleton-title {
  width: 70%;
  height: 46rpx;
  margin-top: 30rpx;
}
.skeleton-sub {
  width: 46%;
  height: 26rpx;
  margin-top: 22rpx;
}

/* 区块标题 */
.section-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-top: 52rpx;
}
.event-list {
  margin-top: 6rpx;
}
.list-empty {
  padding: 40rpx 0 12rpx;
}
.list-empty-title {
  display: block;
  font-size: 27rpx;
  color: #223F40;
}
.list-empty-sub {
  display: block;
  margin-top: 8rpx;
  font-size: 23rpx;
  color: #61736C;
}

/* 最近抵达 */
.finish-card {
  display: flex;
  flex-direction: column;
  margin-top: 22rpx;
  padding: 32rpx 34rpx 30rpx;
  background: #FFFEF9;
  border: 1px solid #E0E4D8;
  border-radius: 33rpx;
}
.finish-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
}
.finish-kicker {
  font-size: 21rpx;
  letter-spacing: 2rpx;
  color: #237B65;
  font-weight: 600;
}
.finish-time {
  display: block;
  margin-top: 16rpx;
  font-size: 84rpx;
  line-height: 1.1;
  font-weight: 600;
  color: #223F40;
  letter-spacing: 1rpx;
}
.finish-name {
  display: block;
  margin-top: 12rpx;
  font-size: 27rpx;
  font-weight: 600;
  color: #223F40;
  line-height: 1.5;
}
.finish-dash {
  margin: 26rpx 0 18rpx;
  border-top: 1px dashed #D8DDCD;
}
.finish-meta {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 23rpx;
  color: #61736C;
}

/* 空状态 */
.empty-card {
  margin-top: 22rpx;
  padding: 38rpx 34rpx 34rpx;
  background: #FFFEF9;
  border: 1px solid #E0E4D8;
  border-radius: 33rpx;
}
.empty-title {
  display: block;
  font-size: 29rpx;
  font-weight: 600;
  color: #223F40;
}
.empty-sub {
  display: block;
  margin-top: 10rpx;
  font-size: 24rpx;
  line-height: 1.7;
  color: #61736C;
}
.empty-btn {
  margin-top: 26rpx;
  height: 76rpx;
  font-size: 25rpx;
}

/* 地图入口 */
.map-entry {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-top: 30rpx;
  padding: 30rpx 32rpx;
  background: #E9EDE2;
  border-radius: 25rpx;
}
.map-title {
  display: block;
  font-size: 27rpx;
  font-weight: 600;
  color: #223F40;
}
.map-sub {
  display: block;
  margin-top: 6rpx;
  font-size: 23rpx;
  color: #61736C;
}
.catalogue-update { display: flex; align-items: center; gap: 12rpx; margin-top: 24rpx; color: #237B65; font-size: 25rpx; }
.catalogue-error { display: block; margin-top: 12rpx; font-size: 23rpx; color: #9A5045; line-height: 1.6; }
.updated-at {
  display: block;
  margin-top: 30rpx;
  font-size: 21rpx;
  color: #8C9A92;
}

/* 城市选择浮层 */
.sheet-mask {
  position: fixed;
  left: 0;
  right: 0;
  top: 0;
  bottom: 0;
  background: rgba(34, 63, 64, 0.42);
  z-index: 99;
  display: flex;
  align-items: flex-end;
}
.sheet {
  width: 100%;
  max-height: 76vh;
  background: #FFFEF9;
  border-radius: 36rpx 36rpx 0 0;
  padding: 32rpx 42rpx 0;
  box-sizing: border-box;
}
.sheet-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding-bottom: 20rpx;
}
.sheet-title {
  font-size: 32rpx;
  font-weight: 600;
  color: #223F40;
}
.sheet-loc {
  font-size: 25rpx;
  color: #237B65;
}
.sheet-list {
  max-height: 52vh;
}
.sheet-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  height: 92rpx;
  border-bottom: 1px solid #E0E4D8;
}
.sheet-item-text {
  font-size: 28rpx;
  color: #223F40;
}
.sheet-item.active .sheet-item-text {
  color: #237B65;
  font-weight: 600;
}
.sheet-safe {
  height: calc(20rpx + env(safe-area-inset-bottom));
}
</style>
