<template>
  <view class="page">
    <view v-if="status === 'loading'" class="state">
      <text class="state-title">正在加载报名记录…</text>
    </view>

    <view v-else-if="status === 'error'" class="state">
      <text class="state-title">加载失败</text>
      <text class="state-message error">{{ errorMessage }}</text>
      <button class="btn-ghost state-btn" @click="reload()">重试</button>
    </view>

    <block v-else>
      <view class="summary">
        <text class="summary-title">我的报名</text>
        <text class="summary-count">共 {{ events.length }} 场</text>
      </view>

      <view v-if="events.length === 0" class="card empty-card">
        <text class="empty-title">还没有报名或参赛计划</text>
        <text class="empty-desc">在赛事详情页为具体项目设置「我的参赛状态」（已报名 / 已中签 / 未中签 / 已完赛），这里会汇总展示。</text>
        <button class="btn-primary empty-btn" @click="goEvents">去赛事中心</button>
      </view>

      <block v-else>
        <view
          v-for="event in events"
          :key="event.id"
          class="card event-card"
          @click="goDetail(event.id)"
        >
          <view class="event-head">
            <view class="cover"><text class="cover-text">{{ coverText(event.name) }}</text></view>
            <view class="event-main">
              <text class="event-name">{{ event.name }}</text>
              <text class="event-meta">{{ event.dateText }} · {{ event.city || '城市待定' }}</text>
              <view class="tag-row">
                <text v-for="tag in event.projectTags" :key="tag.key + tag.label" class="tag">{{ tag.label }}</text>
                <text v-if="event.projectTags.length === 0" class="tag tag-muted">项目待补充</text>
              </view>
            </view>
          </view>

          <view class="plan-list">
            <view v-for="plan in event.plans" :key="plan.relationId" class="plan-row">
              <text class="plan-name">{{ plan.categoryName }}</text>
              <text class="plan-status" :class="statusClass(plan.status)">{{ plan.statusLabel }}</text>
            </view>
          </view>
        </view>
      </block>
    </block>
  </view>
</template>

<script>
import { ensureRepositories, describePageError } from '../../services/running/db-access.js'
import { listPlanEvents } from '../../services/profile/event-list-service.js'

export default {
  data() {
    return {
      status: 'loading',
      errorMessage: '',
      events: [],
      repositories: null
    }
  },
  onShow() {
    this.reload()
  },
  methods: {
    async reload() {
      this.status = 'loading'
      this.errorMessage = ''
      try {
        if (!this.repositories) {
          this.repositories = await ensureRepositories()
        }
        this.events = await listPlanEvents({ repositories: this.repositories })
        this.status = 'ready'
      } catch (error) {
        this.status = 'error'
        this.errorMessage = describePageError(error, '报名记录加载失败，请稍后重试')
      }
    },
    goDetail(id) {
      uni.navigateTo({ url: `/pages/events/detail?id=${id}` })
    },
    goEvents() {
      uni.switchTab({ url: '/pages/events/index' })
    },
    coverText(name) {
      return (name || '赛').trim().slice(0, 1)
    },
    statusClass(status) {
      return {
        'status-registered': status === 'registered',
        'status-selected': status === 'selected',
        'status-not-selected': status === 'not_selected',
        'status-completed': status === 'completed'
      }
    }
  }
}
</script>

<style scoped>
.page {
  min-height: 100vh;
  background: #F6F4ED;
  padding: 24rpx 28rpx 60rpx;
  box-sizing: border-box;
}

.summary {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  margin-bottom: 16rpx;
}

.summary-title {
  font-size: 32rpx;
  font-weight: 700;
  color: #223F40;
}

.summary-count {
  font-size: 22rpx;
  color: #7C8B83;
}

.card {
  background: #ffffff;
  border-radius: 24rpx;
  padding: 24rpx;
  box-shadow: 0 10rpx 30rpx rgba(31, 41, 55, 0.05);
}

.event-card {
  margin-bottom: 16rpx;
}

.event-head {
  display: flex;
  align-items: flex-start;
}

.cover {
  width: 96rpx;
  height: 96rpx;
  border-radius: 20rpx;
  background: #237B65;
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}

.cover-text {
  color: #ffffff;
  font-size: 38rpx;
  font-weight: 700;
}

.event-main {
  flex: 1;
  margin-left: 20rpx;
  display: flex;
  flex-direction: column;
}

.event-name {
  font-size: 28rpx;
  font-weight: 600;
  color: #223F40;
}

.event-meta {
  margin-top: 8rpx;
  font-size: 22rpx;
  color: #61736C;
}

.tag-row {
  display: flex;
  flex-wrap: wrap;
  margin-top: 10rpx;
}

.tag {
  margin-right: 10rpx;
  margin-top: 6rpx;
  padding: 4rpx 14rpx;
  border-radius: 999rpx;
  font-size: 20rpx;
  color: #237B65;
  background: #eef4fd;
}

.tag-muted {
  color: #7C8B83;
  background: #f3f4f6;
}

.plan-list {
  margin-top: 18rpx;
  padding-top: 16rpx;
  border-top: 1rpx solid #F2F6EC;
}

.plan-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 8rpx 0;
}

.plan-name {
  font-size: 24rpx;
  color: #223F40;
}

.plan-status {
  padding: 4rpx 16rpx;
  border-radius: 999rpx;
  font-size: 20rpx;
  color: #237B65;
  background: #eef4fd;
}

.status-completed {
  color: #237B65;
  background: #eaf7f0;
}

.status-not-selected {
  color: #61736C;
  background: #f3f4f6;
}

.status-selected {
  color: #B08A4A;
  background: #fdf3e7;
}

.state {
  display: flex;
  flex-direction: column;
  align-items: center;
  padding: 120rpx 40rpx;
}

.state-title {
  font-size: 30rpx;
  font-weight: 600;
  color: #223F40;
}

.state-message {
  margin-top: 16rpx;
  font-size: 24rpx;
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

.empty-card {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
}

.empty-title {
  font-size: 28rpx;
  font-weight: 600;
  color: #223F40;
}

.empty-desc {
  margin-top: 12rpx;
  font-size: 24rpx;
  color: #61736C;
  line-height: 1.6;
}

.empty-btn {
  margin-top: 24rpx;
  font-size: 26rpx;
}

.btn-primary {
  color: #ffffff;
  border-radius: 20rpx;
  font-size: 26rpx;
  background: #237B65;
}

.btn-ghost {
  color: #237B65;
  border-radius: 20rpx;
  font-size: 26rpx;
  background: #ffffff;
  border: 1rpx solid #E0E4D8;
}
</style>
