<template>
  <view class="page">
    <view v-if="status === 'loading'" class="state">
      <text class="state-text">正在加载已删除成绩…</text>
    </view>

    <view v-else-if="status === 'error'" class="state">
      <text class="state-title">加载失败</text>
      <text class="state-message">{{ errorMessage }}</text>
      <button class="btn btn-primary" @click="reload">重试</button>
    </view>

    <template v-else>
      <view class="card tip">
        <text class="tip-text">这里的成绩已被删除，但数据仍然保存在本地数据库中，恢复后会重新出现在成绩列表并计入统计。</text>
      </view>

      <view v-if="records.length === 0" class="card">
        <text class="empty-title">没有已删除的成绩</text>
        <text class="empty-text">在成绩详情页删除的成绩会出现在这里</text>
        <button class="btn btn-ghost" @click="goList">返回成绩列表</button>
      </view>

      <view v-for="record in records" :key="record.id" class="card record">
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
          <text class="record-deleted">删除时间：{{ formatDateTime(record.deleted_at) }}</text>
          <button class="btn-mini" :disabled="restoringId === record.id" @click="restore(record.id)">
            {{ restoringId === record.id ? '恢复中…' : '恢复' }}
          </button>
        </view>
      </view>

      <view v-if="records.length > 0" class="actions">
        <button class="btn btn-ghost" @click="goList">返回成绩列表</button>
      </view>
    </template>
  </view>
</template>

<script>
import { ensureRepositories, describePageError } from '../../services/running/db-access.js'
import { listDeletedRecords, restoreRecord } from '../../services/running/record-service.js'
import { formatDuration } from '../../services/running/record-form.js'

export default {
  data() {
    return {
      status: 'loading',
      errorMessage: '',
      records: [],
      restoringId: '',
      repositories: null
    }
  },
  onShow() {
    this.reload()
  },
  methods: {
    formatTime(seconds) {
      return formatDuration(seconds) || '—'
    },
    formatDateTime(value) {
      if (!value) {
        return '—'
      }
      return String(value).replace('T', ' ').replace('Z', '')
    },
    async reload() {
      this.status = 'loading'
      this.errorMessage = ''
      try {
        this.repositories = await ensureRepositories()
        this.records = await listDeletedRecords(this.repositories, { limit: 50 })
        this.status = 'ready'
      } catch (error) {
        this.errorMessage = describePageError(error, '无法读取已删除成绩')
        this.status = 'error'
      }
    },
    async restore(id) {
      if (this.restoringId) {
        return
      }
      this.restoringId = id
      try {
        await restoreRecord(this.repositories, id)
        uni.showToast({ title: '已恢复', icon: 'success' })
        await this.reload()
      } catch (error) {
        uni.showToast({ title: describePageError(error, '恢复失败'), icon: 'none' })
      } finally {
        this.restoringId = ''
      }
    },
    goList() {
      uni.redirectTo({ url: '/pages/running/record-list' })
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

.card {
  background-color: #ffffff;
  border-radius: 24rpx;
  padding: 28rpx;
  margin-bottom: 20rpx;
  box-shadow: 0 4rpx 16rpx rgba(15, 23, 42, 0.05);
}

.tip {
  background-color: #fff8ef;
}

.tip-text {
  font-size: 24rpx;
  color: #8a5a1f;
  line-height: 1.7;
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
  font-size: 30rpx;
  font-weight: 700;
  color: #7C8B83;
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
  color: #c7cdd6;
  margin: 0 8rpx;
}

.record-foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-top: 18rpx;
}

.record-deleted {
  font-size: 22rpx;
  color: #7C8B83;
}

.btn-mini {
  min-width: 128rpx;
  height: 60rpx;
  line-height: 60rpx;
  padding: 0 24rpx;
  font-size: 24rpx;
  border-radius: 999rpx;
  background-color: #eaf2fe;
  color: #237B65;
  margin: 0;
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
  border: 1rpx solid #cfe0f7;
}
</style>
