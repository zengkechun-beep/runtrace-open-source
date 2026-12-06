<template>
  <view class="page">
    <view class="state" v-if="status === 'loading'">
      <text class="state-title">正在加载跑马足迹</text>
      <text class="state-message">数据只来自本机完赛记录</text>
    </view>

    <view class="state" v-else-if="status === 'error'">
      <text class="state-title">加载失败</text>
      <text class="state-message">{{ errorMessage }}</text>
      <button class="btn btn-primary" @click="reload">重试</button>
    </view>

    <block v-else>
      <!-- 顶部：标题 + 中国 / 广东 切换 -->
      <view class="head">
        <view class="head-text">
          <text class="title">跑马足迹</text>
          <text class="subtitle">按完赛记录统计，完全保存在本机</text>
        </view>
      </view>

      <view class="segmented">
        <view
          class="segment"
          :class="{ 'segment-active': scope === 'china' }"
          @click="changeScope('china')"
        >
          中国
        </view>
        <view
          class="segment"
          :class="{ 'segment-active': scope === 'guangdong' }"
          @click="changeScope('guangdong')"
        >
          广东
        </view>
      </view>

      <!-- 空状态 -->
      <view class="card empty" v-if="!mapData.hasData">
        <text class="empty-title">还没有跑马足迹</text>
        <text class="empty-text">记录第一场完赛成绩后，这里会显示你去过的省份和城市。</text>
        <button class="btn btn-primary" @click="goAddRecord">添加完赛成绩</button>
      </view>

      <block v-else>
        <!-- 中国视图：省份为主层级，点击展开城市 -->
        <view class="card" v-if="scope === 'china'">
          <view class="card-head">
            <text class="card-title">参赛省份</text>
            <text class="card-meta">{{ mapData.provinceCount }} 个省份 · {{ mapData.cityCount }} 个城市</text>
          </view>
          <view
            v-for="region in mapData.regions"
            :key="region.name"
            class="province"
            :class="{ 'province-open': expandedProvince === region.name }"
          >
            <view class="province-row" @click="toggleProvince(region.name)">
              <view class="level-badge" :style="badgeStyle(region.count)">{{ region.count }}</view>
              <view class="region-text">
                <text class="region-name">{{ region.name }}</text>
                <text class="region-meta">{{ region.cityCount }} 个城市 · 最近 {{ formatDate(region.latestRaceDate) }}</text>
              </view>
              <text class="chevron">{{ expandedProvince === region.name ? '收起' : '展开' }}</text>
            </view>

            <view class="city-list" v-if="expandedProvince === region.name">
              <view class="city-empty" v-if="!region.cities.length">
                <text class="city-empty-text">有记录，但没有填写城市</text>
              </view>
              <view
                v-for="city in region.cities"
                :key="city.name"
                class="city-row"
                @click="goRegionRecords(city)"
              >
                <view class="level-dot" :style="badgeStyle(city.count)"></view>
                <text class="city-name">{{ city.name }}</text>
                <text class="city-count">{{ city.count }} 场</text>
                <text class="city-arrow">›</text>
              </view>
              <view class="city-actions">
                <text class="link" @click="goRegionRecords(region)">查看 {{ region.name }} 全部记录 ›</text>
              </view>
            </view>
          </view>
        </view>

        <!-- 广东视图：21 个地级市 -->
        <view class="card" v-if="scope === 'guangdong'">
          <view class="card-head">
            <text class="card-title">广东地级市</text>
            <text class="card-meta">{{ mapData.cityCount }} / 21 个城市有记录</text>
          </view>
          <view class="grid">
            <view
              v-for="region in mapData.regions"
              :key="region.name"
              class="grid-item"
              :class="{ 'grid-empty': region.count === 0 }"
              :style="cellStyle(region.count)"
              @click="goRegionRecords(region)"
            >
              <text class="grid-name">{{ region.name }}</text>
              <text class="grid-count">{{ region.count }} 场</text>
            </view>
          </view>
        </view>

        <!-- 未归类提示 -->
        <view class="notice" v-if="mapData.unclassifiedCount > 0 || mapData.unknownCityCount > 0">
          <text class="notice-title">未归类记录</text>
          <text class="notice-text" v-if="mapData.unclassifiedCount > 0">
            有 {{ mapData.unclassifiedCount }} 条成绩没有可识别的省份，暂不显示在地图上，仍保留在成绩列表中。
          </text>
          <text class="notice-text" v-if="mapData.unknownCityCount > 0">
            有 {{ mapData.unknownCityCount }} 条成绩缺少城市信息，只计入省份统计。
          </text>
        </view>

        <!-- 底部统计卡片 -->
        <view class="stats-card">
          <view class="stat">
            <text class="stat-value">{{ mapData.totalRuns }}</text>
            <text class="stat-label">累计参赛</text>
          </view>
          <view class="stat-divider"></view>
          <view class="stat">
            <text class="stat-value">{{ mapData.cityCount }}</text>
            <text class="stat-label">参赛城市</text>
          </view>
          <view class="stat-divider"></view>
          <view class="stat">
            <text class="stat-value">{{ mapData.provinceCount }}</text>
            <text class="stat-label">参赛省份</text>
          </view>
        </view>
      </block>
    </block>
  </view>
</template>

<script>
import { ensureRepositories, describePageError } from '../../services/running/db-access.js'
import {
  MAP_SCOPES,
  colorLevel,
  formatLatestRaceDate,
  loadMapData
} from '../../services/running/map-service.js'
import loadGuard from '../../mixins/load-guard.js'

const RECORD_FORM_URL = '/pages/running/record-form'

export default {
  mixins: [loadGuard],
  data() {
    return {
      status: 'loading',
      errorMessage: '',
      scope: MAP_SCOPES.CHINA,
      expandedProvince: '',
      mapData: {
        scope: MAP_SCOPES.CHINA,
        totalRuns: 0,
        provinceCount: 0,
        cityCount: 0,
        unclassifiedCount: 0,
        unknownCityCount: 0,
        regions: [],
        maxCount: 0,
        hasData: false
      }
    }
  },
  onShow() {
    this.reload()
  },
  methods: {
    async reload() {
      // 第十七阶段：reload 与切换视图共用一条加载路径，并用令牌丢弃过期结果
      const token = this.beginLoad()
      this.status = 'loading'
      this.errorMessage = ''
      try {
        const repositories = await ensureRepositories()
        const data = await loadMapData({ repositories, scope: this.scope })
        if (!this.isLoadCurrent(token)) {
          return
        }
        this.mapData = data
        this.status = 'ready'
      } catch (error) {
        if (!this.isLoadCurrent(token)) {
          return
        }
        this.status = 'error'
        this.errorMessage = describePageError(error, '跑马足迹加载失败，请稍后重试')
      }
    },
    changeScope(scope) {
      if (this.scope === scope) {
        return
      }
      this.scope = scope
      this.expandedProvince = ''
      this.reload()
    },
    toggleProvince(name) {
      this.expandedProvince = this.expandedProvince === name ? '' : name
    },
    badgeStyle(count) {
      const level = colorLevel(count, this.mapData.maxCount)
      const palette = ['#EEF1E9', '#DCE7D6', '#B7D3C4', '#7FB59C', '#237B65']
      const textColors = ['#9aa3b2', '#2f7a56', '#20674a', '#124a34', '#0d3a28']
      return {
        backgroundColor: palette[level],
        color: textColors[level]
      }
    },
    cellStyle(count) {
      const level = colorLevel(count, this.mapData.maxCount)
      const palette = ['#f7f9fc', '#e8f6ef', '#c9ecdb', '#8fd6b5', '#4fbd8d']
      const color = level === 0 ? '#9aa3b2' : level >= 3 ? '#0d3a28' : '#12452f'
      return {
        backgroundColor: palette[level],
        color
      }
    },
    formatDate(date) {
      return formatLatestRaceDate(date)
    },
    goRegionRecords(region) {
      const query = []
      if (region.province) {
        query.push(`province=${encodeURIComponent(region.province)}`)
      }
      if (region.city) {
        query.push(`city=${encodeURIComponent(region.city)}`)
      }
      const suffix = query.length ? `?${query.join('&')}` : ''
      uni.navigateTo({ url: `/pages/running/record-list${suffix}` })
    },
    goAddRecord() {
      uni.navigateTo({ url: RECORD_FORM_URL })
    }
  }
}
</script>

<style>
.page {
  min-height: 100vh;
  background: #F6F4ED;
  padding: 24rpx 24rpx 60rpx;
  box-sizing: border-box;
}
.state {
  padding: 120rpx 40rpx;
  display: flex;
  flex-direction: column;
  align-items: center;
}
.state-title {
  font-size: 34rpx;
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
.head {
  padding: 8rpx 8rpx 20rpx;
}
.title {
  font-size: 44rpx;
  font-weight: 700;
  color: #223F40;
}
.subtitle {
  display: block;
  margin-top: 8rpx;
  font-size: 24rpx;
  color: #61736C;
}
.segmented {
  display: flex;
  background: #e9eef5;
  border-radius: 999rpx;
  padding: 6rpx;
  margin: 8rpx 0 24rpx;
}
.segment {
  flex: 1;
  text-align: center;
  padding: 16rpx 0;
  font-size: 28rpx;
  color: #5b6474;
  border-radius: 999rpx;
}
.segment-active {
  background: #ffffff;
  color: #237B65;
  font-weight: 600;
  box-shadow: 0 6rpx 16rpx rgba(43, 125, 233, 0.12);
}
.card {
  background: #ffffff;
  border-radius: 24rpx;
  padding: 24rpx;
  box-shadow: 0 8rpx 24rpx rgba(31, 41, 55, 0.06);
  margin-bottom: 24rpx;
}
.card-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  margin-bottom: 16rpx;
}
.card-title {
  font-size: 30rpx;
  font-weight: 600;
  color: #223F40;
}
.card-meta {
  font-size: 22rpx;
  color: #8a94a6;
}
.province {
  border-bottom: 1rpx solid #f0f3f8;
}
.province:last-child {
  border-bottom: none;
}
.province-row {
  display: flex;
  align-items: center;
  padding: 20rpx 0;
}
.level-badge {
  width: 72rpx;
  height: 72rpx;
  border-radius: 20rpx;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 28rpx;
  font-weight: 700;
  margin-right: 20rpx;
  flex-shrink: 0;
}
.region-text {
  flex: 1;
  min-width: 0;
}
.region-name {
  font-size: 30rpx;
  font-weight: 600;
  color: #223F40;
}
.region-meta {
  display: block;
  margin-top: 4rpx;
  font-size: 22rpx;
  color: #8a94a6;
}
.chevron {
  font-size: 22rpx;
  color: #237B65;
}
.city-list {
  padding: 0 0 16rpx 92rpx;
}
.city-row {
  display: flex;
  align-items: center;
  padding: 16rpx 0;
  border-top: 1rpx dashed #eef1f6;
}
.level-dot {
  width: 20rpx;
  height: 20rpx;
  border-radius: 50%;
  margin-right: 16rpx;
  flex-shrink: 0;
}
.city-name {
  flex: 1;
  font-size: 28rpx;
  color: #223F40;
}
.city-count {
  font-size: 24rpx;
  color: #237B65;
  margin-right: 12rpx;
}
.city-arrow {
  font-size: 28rpx;
  color: #c4cbd6;
}
.city-empty {
  padding: 16rpx 0;
}
.city-empty-text {
  font-size: 24rpx;
  color: #8a94a6;
}
.city-actions {
  padding: 12rpx 0 4rpx;
}
.grid {
  display: flex;
  flex-wrap: wrap;
  margin: 0 -8rpx;
}
.grid-item {
  width: calc(33.333% - 16rpx);
  margin: 8rpx;
  padding: 20rpx 12rpx;
  border-radius: 18rpx;
  box-sizing: border-box;
  text-align: center;
}
.grid-empty {
  background: #f7f9fc !important;
}
.grid-name {
  font-size: 28rpx;
  font-weight: 600;
}
.grid-count {
  display: block;
  margin-top: 6rpx;
  font-size: 22rpx;
  opacity: 0.85;
}
.notice {
  background: #fff7ed;
  border-radius: 20rpx;
  padding: 20rpx 24rpx;
  margin-bottom: 24rpx;
}
.notice-title {
  font-size: 26rpx;
  font-weight: 600;
  color: #b45309;
}
.notice-text {
  display: block;
  margin-top: 8rpx;
  font-size: 22rpx;
  color: #9a5b1a;
  line-height: 1.6;
}
.stats-card {
  display: flex;
  align-items: center;
  background: #223F40;
  border-radius: 24rpx;
  padding: 32rpx 16rpx;
}
.stat {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
}
.stat-value {
  font-size: 44rpx;
  font-weight: 700;
  color: #ffffff;
}
.stat-label {
  margin-top: 8rpx;
  font-size: 22rpx;
  color: #c3cbd8;
}
.stat-divider {
  width: 1rpx;
  height: 48rpx;
  background: rgba(255, 255, 255, 0.16);
}
.empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  padding: 60rpx 32rpx;
}
.empty-title {
  font-size: 32rpx;
  font-weight: 600;
  color: #223F40;
}
.empty-text {
  display: block;
  margin: 16rpx 0 28rpx;
  font-size: 26rpx;
  color: #61736C;
  text-align: center;
  line-height: 1.6;
}
.btn {
  border-radius: 999rpx;
  font-size: 28rpx;
  padding: 0 44rpx;
  height: 76rpx;
  line-height: 76rpx;
}
.btn-primary {
  background: #237B65;
  color: #ffffff;
}
.link {
  font-size: 24rpx;
  color: #237B65;
}
</style>
