<template>
  <view class="page">
    <view v-if="status === 'loading'" class="state">
      <text class="state-title">正在生成分享卡…</text>
    </view>

    <view v-else-if="status === 'error'" class="state">
      <text class="state-title">生成失败</text>
      <text class="state-message error">{{ errorMessage }}</text>
      <button class="btn-ghost state-btn" @click="reload">重试</button>
    </view>

    <block v-else>
      <view class="poster" :style="{ borderTopColor: card.accent }">
        <view class="poster-head">
          <text class="poster-badge">{{ card.badge }}</text>
          <text class="poster-axis">RUNTRACE · 跑迹</text>
        </view>

        <text class="poster-headline">{{ card.headline }}</text>
        <text v-if="card.subtitle" class="poster-subtitle">{{ card.subtitle }}</text>

        <view class="poster-stats">
          <view v-for="item in card.stats" :key="item.label" class="poster-stat">
            <text class="poster-stat-value">{{ item.value }}</text>
            <text class="poster-stat-label">{{ item.label }}</text>
          </view>
        </view>

        <view class="poster-foot">
          <text class="poster-foot-text">每一步都算数</text>
          <text class="poster-foot-mark">跑迹 RunTrace</text>
        </view>
      </view>

      <text class="hint">想发朋友圈？直接截屏这张卡片即可；也可以复制下面的文字。</text>

      <view class="card">
        <text class="section-title">分享文案</text>
        <text class="share-text">{{ card.text }}</text>
      </view>

      <view class="actions">
        <button class="btn btn-primary" @click="copyText">复制文案</button>
        <text class="actions-link" @click="goDetail">返回成绩详情</text>
      </view>
    </block>
  </view>
</template>

<script>
import { ensureRepositories, describePageError } from '../../services/running/db-access.js'
import { loadRecordDetail } from '../../services/running/record-service.js'
import { buildShareCard } from '../../services/share/share-card.js'

export default {
  data() {
    return {
      status: 'loading',
      errorMessage: '',
      recordId: '',
      card: buildShareCard(null)
    }
  },
  onLoad(options) {
    this.recordId = (options && options.id) || ''
    this.reload()
  },
  methods: {
    async reload() {
      this.status = 'loading'
      this.errorMessage = ''
      try {
        if (!this.recordId) {
          throw new Error('缺少成绩 ID，请从成绩详情页进入')
        }
        const repositories = await ensureRepositories()
        const { record } = await loadRecordDetail(repositories, this.recordId)
        this.card = buildShareCard(record)
        this.status = 'ready'
      } catch (error) {
        this.status = 'error'
        this.errorMessage = describePageError(error, '分享卡生成失败')
      }
    },
    copyText() {
      if (!this.card.text) {
        return
      }
      uni.setClipboardData({
        data: this.card.text,
        success: () => uni.showToast({ title: '文案已复制', icon: 'none' }),
        fail: () => uni.showToast({ title: '复制失败', icon: 'none' })
      })
    },
    goDetail() {
      uni.navigateBack()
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

.poster {
  background: #ffffff;
  border-radius: 28rpx;
  border-top: 10rpx solid #237B65;
  padding: 36rpx 32rpx 28rpx;
  box-shadow: 0 14rpx 40rpx rgba(31, 41, 55, 0.08);
}

.poster-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.poster-badge {
  font-size: 22rpx;
  color: #237B65;
  background: #eaf2fd;
  border-radius: 999rpx;
  padding: 6rpx 18rpx;
}

.poster-axis {
  font-size: 20rpx;
  letter-spacing: 2rpx;
  color: #7C8B83;
}

.poster-headline {
  display: block;
  margin-top: 24rpx;
  font-size: 44rpx;
  font-weight: 700;
  line-height: 1.35;
  color: #223F40;
}

.poster-subtitle {
  display: block;
  margin-top: 12rpx;
  font-size: 24rpx;
  color: #61736C;
}

.poster-stats {
  display: flex;
  margin-top: 32rpx;
  padding: 24rpx 0;
  border-top: 1rpx solid #eef2f5;
  border-bottom: 1rpx solid #eef2f5;
}

.poster-stat {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
}

.poster-stat-value {
  font-size: 38rpx;
  font-weight: 700;
  color: #223F40;
}

.poster-stat-label {
  margin-top: 8rpx;
  font-size: 20rpx;
  color: #7C8B83;
}

.poster-foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-top: 24rpx;
}

.poster-foot-text {
  font-size: 22rpx;
  color: #7C8B83;
}

.poster-foot-mark {
  font-size: 22rpx;
  font-weight: 600;
  color: #237B65;
}

.hint {
  display: block;
  margin: 20rpx 8rpx 0;
  font-size: 22rpx;
  color: #7C8B83;
  line-height: 1.6;
}

.card {
  background: #ffffff;
  border-radius: 24rpx;
  padding: 28rpx;
  margin-top: 20rpx;
  box-shadow: 0 10rpx 30rpx rgba(31, 41, 55, 0.05);
}

.section-title {
  font-size: 26rpx;
  font-weight: 700;
  color: #223F40;
}

.share-text {
  display: block;
  margin-top: 16rpx;
  font-size: 26rpx;
  line-height: 1.8;
  color: #374151;
}

.actions {
  margin-top: 32rpx;
  display: flex;
  flex-direction: column;
  align-items: center;
}

.btn {
  width: 100%;
  border-radius: 20rpx;
  font-size: 28rpx;
}

.btn-primary {
  color: #ffffff;
  background: #237B65;
}

.actions-link {
  margin-top: 20rpx;
  font-size: 24rpx;
  color: #61736C;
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
}

.state-message.error {
  color: #b42318;
}

.state-btn {
  margin-top: 32rpx;
}

.btn-ghost {
  color: #237B65;
  border-radius: 20rpx;
  font-size: 26rpx;
  background: #ffffff;
  border: 1rpx solid #E0E4D8;
}
</style>
