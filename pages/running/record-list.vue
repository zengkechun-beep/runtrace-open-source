<template>
  <view class="page">
    <view v-if="status === 'loading'" class="state">
      <text class="state-text">正在加载完赛成绩…</text>
    </view>

    <view v-else-if="status === 'error'" class="state">
      <text class="state-title">加载失败</text>
      <text class="state-message">{{ errorMessage }}</text>
      <button class="btn btn-primary" @click="reload">重试</button>
    </view>

    <template v-else>
      <view class="summary">
        <text class="summary-title">完赛成绩</text>
        <text class="summary-count">共 {{ records.length }} 条{{ hasMore ? '（还有更多）' : '' }}</text>
      </view>

      <view class="filter-bar" v-if="regionFilter">
        <text class="filter-label">地区筛选</text>
        <text class="filter-value">{{ regionFilter }}</text>
        <text class="filter-clear" @click="clearRegionFilter">清除</text>
      </view>

      <view v-if="records.length === 0" class="card">
        <text class="empty-title">{{ regionFilter ? '该地区还没有完赛成绩' : '还没有完赛成绩' }}</text>
        <text class="empty-text">
          {{ regionFilter ? '换一个地区，或先记录一场比赛' : '点击下方「新增成绩」记录你的第一场比赛' }}
        </text>
        <button class="btn btn-ghost" v-if="regionFilter" @click="clearRegionFilter">清除地区筛选</button>
        <button class="btn btn-primary" @click="goAdd">新增成绩</button>
      </view>

      <view v-for="record in records" :key="record.id" class="card record" @click="goDetail(record.id)">
        <view class="record-head">
          <text class="record-name">{{ record.event_name }}</text>
          <text class="record-time">{{ formatTime(record.finish_time_seconds) }}</text>
        </view>
        <view class="record-meta-row">
          <text class="record-meta">{{ record.race_date }}</text>
          <text class="record-dot">·</text>
          <text class="record-meta">{{ record.city || '未填写城市' }}</text>
          <text class="record-dot">·</text>
          <text class="record-meta">{{ record.project_name }}</text>
        </view>
        <view class="record-foot">
          <text class="record-tag">{{ formatDistance(record.distance_km) }} km</text>
          <text class="record-link">查看详情</text>
        </view>
      </view>

      <view v-if="loadingMore" class="more">
        <text class="more-text">正在加载更多…</text>
      </view>
      <view v-else-if="hasMore" class="more">
        <button class="btn btn-ghost" @click="loadMore">加载更多</button>
      </view>
      <view v-else-if="records.length > 0" class="more">
        <text class="more-text">已经到底啦</text>
      </view>

      <view class="actions">
        <button class="btn btn-primary" @click="goAdd">新增成绩</button>
        <text class="actions-link" @click="goTrash">已删除成绩</text>
      </view>
    </template>
  </view>
</template>

<script>
import { ensureRepositories, describePageError } from '../../services/running/db-access.js'
import { describeRegionFilter, listRecords } from '../../services/running/record-service.js'
import { formatDistance, formatDuration } from '../../services/running/record-form.js'
import loadGuard from '../../mixins/load-guard.js'

const PAGE_SIZE = 20

export default {
  mixins: [loadGuard],
  data() {
    return {
      status: 'loading',
      errorMessage: '',
      records: [],
      offset: 0,
      hasMore: false,
      loadingMore: false,
      repositories: null,
      region: { province: '', city: '' }
    }
  },
  computed: {
    regionFilter() {
      return describeRegionFilter(this.region)
    }
  },
  onLoad(options = {}) {
    this.applyRegionQuery(options)
  },
  onShow() {
    this.reload()
  },
  onReachBottom() {
    this.loadMore()
  },
  methods: {
    applyRegionQuery(options) {
      const province = options.province ? decodeURIComponent(options.province) : ''
      const city = options.city ? decodeURIComponent(options.city) : ''
      this.region = { province, city }
    },
    formatTime(seconds) {
      return formatDuration(seconds) || '—'
    },
    formatDistance(km) {
      return formatDistance(km)
    },
    buildQuery(extra = {}) {
      return {
        limit: PAGE_SIZE,
        ...extra,
        ...(this.region.province ? { province: this.region.province } : {}),
        ...(this.region.city ? { city: this.region.city } : {})
      }
    },
    async reload() {
      // 第十七阶段：地区筛选/返回刷新会并发触发，用令牌避免旧结果覆盖新列表
      const token = this.beginLoad()
      this.status = 'loading'
      this.errorMessage = ''
      try {
        this.repositories = await ensureRepositories()
        const rows = await listRecords(this.repositories, this.buildQuery({ offset: 0 }))
        if (!this.isLoadCurrent(token)) {
          return
        }
        this.records = rows
        this.offset = rows.length
        this.hasMore = rows.length === PAGE_SIZE
        this.status = 'ready'
      } catch (error) {
        if (!this.isLoadCurrent(token)) {
          return
        }
        this.errorMessage = describePageError(error, '无法读取完赛成绩')
        this.status = 'error'
      }
    },
    async loadMore() {
      if (this.loadingMore || !this.hasMore || !this.repositories) {
        return
      }
      this.loadingMore = true
      try {
        const rows = await listRecords(this.repositories, this.buildQuery({ offset: this.offset }))
        this.records = this.records.concat(rows)
        this.offset += rows.length
        this.hasMore = rows.length === PAGE_SIZE
      } catch (error) {
        uni.showToast({ title: describePageError(error, '加载更多失败'), icon: 'none' })
      } finally {
        this.loadingMore = false
      }
    },
    clearRegionFilter() {
      this.region = { province: '', city: '' }
      this.reload()
    },
    goAdd() {
      uni.navigateTo({ url: '/pages/running/record-form' })
    },
    goDetail(id) {
      uni.navigateTo({ url: `/pages/running/record-detail?id=${id}` })
    },
    goTrash() {
      uni.navigateTo({ url: '/pages/running/record-trash' })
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

.state {
  padding: 120rpx 32rpx;
  display: flex;
  flex-direction: column;
  align-items: center;
}

.state-text {
  font-size: 28rpx;
  color: #61736C;
}

.state-title {
  font-size: 34rpx;
  font-weight: 600;
  color: #223F40;
  margin-bottom: 16rpx;
}

.state-message {
  font-size: 26rpx;
  color: #b42318;
  line-height: 1.6;
  text-align: center;
  margin-bottom: 32rpx;
}

.summary {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  padding: 8rpx 8rpx 20rpx;
}

.summary-title {
  font-size: 34rpx;
  font-weight: 600;
  color: #223F40;
}

.summary-count {
  font-size: 24rpx;
  color: #61736C;
}

.card {
  background-color: #ffffff;
  border-radius: 24rpx;
  padding: 28rpx;
  margin-bottom: 20rpx;
  box-shadow: 0 4rpx 16rpx rgba(15, 23, 42, 0.05);
}

.empty-title {
  display: block;
  font-size: 30rpx;
  font-weight: 600;
  color: #223F40;
  margin-bottom: 12rpx;
}

.empty-text {
  display: block;
  font-size: 26rpx;
  color: #7C8B83;
  line-height: 1.6;
  margin-bottom: 24rpx;
}

.record-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
}

.record-name {
  flex: 1;
  font-size: 30rpx;
  font-weight: 600;
  color: #223F40;
  padding-right: 16rpx;
}

.record-time {
  font-size: 32rpx;
  font-weight: 700;
  color: #223F40;
  font-variant-numeric: tabular-nums;
}

.record-meta-row {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  margin-top: 12rpx;
}

.record-meta {
  font-size: 24rpx;
  color: #61736C;
}

.record-dot {
  font-size: 24rpx;
  color: #E0E4D8;
  margin: 0 8rpx;
}

.record-foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-top: 18rpx;
}

.record-tag {
  font-size: 22rpx;
  color: #237B65;
  background-color: #E9EDE2;
  padding: 4rpx 16rpx;
  border-radius: 999rpx;
}

.record-link {
  font-size: 24rpx;
  color: #7C8B83;
}

.more {
  padding: 8rpx 0 24rpx;
  display: flex;
  justify-content: center;
}

.more-text {
  font-size: 24rpx;
  color: #7C8B83;
}

.actions {
  display: flex;
  flex-direction: column;
}

.btn {
  height: 88rpx;
  line-height: 88rpx;
  border-radius: 20rpx;
  font-size: 30rpx;
  text-align: center;
  margin-bottom: 20rpx;
}

.btn-primary {
  background: #237B65;
  color: #ffffff;
}

.btn-ghost {
  background-color: #ffffff;
  color: #237B65;
  border: 1rpx solid #E0E4D8;
}

.actions-link {
  text-align: center;
  font-size: 26rpx;
  color: #61736C;
  padding: 8rpx 0;
}

.filter-bar {
  display: flex;
  align-items: center;
  background-color: #F2F6EC;
  border-radius: 18rpx;
  padding: 16rpx 20rpx;
  margin-bottom: 20rpx;
}

.filter-label {
  font-size: 24rpx;
  color: #61736C;
  margin-right: 12rpx;
}

.filter-value {
  flex: 1;
  font-size: 26rpx;
  font-weight: 600;
  color: #237B65;
}

.filter-clear {
  font-size: 24rpx;
  color: #237B65;
  padding: 4rpx 8rpx;
}
</style>
