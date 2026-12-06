<template>
  <view class="page">
    <view class="state" v-if="status === 'loading'">
      <text class="state-title">正在整理奖牌</text>
      <text class="state-message">奖牌由本机完赛记录生成，不会上传</text>
    </view>

    <view class="state" v-else-if="status === 'error'">
      <text class="state-title">加载失败</text>
      <text class="state-message">{{ errorMessage }}</text>
      <button class="btn btn-primary" @click="reload">重试</button>
    </view>

    <block v-else>
      <view class="head">
        <text class="title">我的奖牌墙</text>
        <text class="subtitle">每完成一场比赛，自动点亮一枚电子奖牌</text>
      </view>

      <!-- 空状态 -->
      <view class="card empty" v-if="!wall.hasMedals">
        <text class="empty-title">还没有奖牌</text>
        <text class="empty-text">添加第一场完赛成绩后，这里会自动生成一枚电子奖牌。</text>
        <button class="btn btn-primary" @click="goAddRecord">添加完赛成绩</button>
      </view>

      <block v-else>
        <!-- 汇总卡 -->
        <view class="summary">
          <view class="summary-main">
            <text class="summary-value">{{ wall.total }}</text>
            <text class="summary-label">累计奖牌</text>
          </view>
          <view class="summary-split">
            <view class="summary-item">
              <text class="summary-item-value">{{ wall.marathonCount }}</text>
              <text class="summary-item-label">全马</text>
            </view>
            <view class="summary-item">
              <text class="summary-item-value">{{ wall.halfCount }}</text>
              <text class="summary-item-label">半马</text>
            </view>
            <view class="summary-item">
              <text class="summary-item-value">{{ wall.otherCount }}</text>
              <text class="summary-item-label">其他项目</text>
            </view>
          </view>
        </view>

        <!-- 年份筛选 -->
        <scroll-view class="year-scroll" scroll-x v-if="wall.years.length > 1">
          <view class="year-row">
            <view
              class="year-chip"
              :class="{ 'year-chip-active': activeYear === 'all' }"
              @click="changeYear('all')"
            >
              全部
            </view>
            <view
              v-for="year in wall.years"
              :key="year"
              class="year-chip"
              :class="{ 'year-chip-active': activeYear === year }"
              @click="changeYear(year)"
            >
              {{ year }}
            </view>
          </view>
        </scroll-view>

        <view class="list-head">
          <text class="list-title">{{ !activeYear || activeYear === 'all' ? '全部奖牌' : activeYear + ' 年奖牌' }}</text>
          <text class="list-meta">{{ wall.yearTotal }} 枚</text>
        </view>

        <view class="notice" v-if="wall.skippedCount > 0">
          <text class="notice-text">
            有 {{ wall.skippedCount }} 条成绩的数据格式异常，暂无法生成奖牌；成绩本身不受影响，可在成绩列表查看。
          </text>
        </view>

        <!-- 奖牌列表 -->
        <view
          v-for="card in wall.medals"
          :key="card.recordId"
          class="card medal-card"
          @click="goRecord(card)"
        >
          <view class="medal-visual" :style="medalStyle(card)">
            <view class="medal-inner">
              <text class="medal-motif">{{ card.motif.glyph }}</text>
              <text class="medal-project">{{ card.projectName }}</text>
            </view>
          </view>

          <view class="medal-info">
            <text class="medal-name">{{ card.eventNameShort }}</text>
            <text class="medal-meta">{{ card.dateText }} · {{ card.cityText }}</text>
            <text class="medal-meta">{{ card.projectName }} · {{ card.distanceText }}</text>
            <view class="medal-bottom">
              <text class="medal-time">{{ card.timeText }}</text>
              <text class="medal-code">{{ card.code }}</text>
            </view>
          </view>

          <view class="medal-side">
            <view class="photo-entry" v-if="card.hasRealPhoto" @click.stop="previewPhoto(card)">
              <text class="photo-entry-text">实拍</text>
            </view>
            <text class="medal-arrow">›</text>
          </view>
        </view>

        <view class="footnote">
          <text class="footnote-text">电子奖牌由本机成绩生成，用于记录与纪念，不代表赛事方核验结果。</text>
        </view>
      </block>
    </block>
  </view>
</template>

<script>
import { describePageError, ensureRepositories } from '../../services/running/db-access.js'
import { loadMedalWall } from '../../services/running/medal-service.js'
import loadGuard from '../../mixins/load-guard.js'

const RECORD_FORM_URL = '/pages/running/record-form'
const RECORD_DETAIL_URL = '/pages/running/record-detail'

export default {
  mixins: [loadGuard],
  data() {
    return {
      status: 'loading',
      errorMessage: '',
      activeYear: 'all',
      wall: {
        medals: [],
        total: 0,
        yearTotal: 0,
        marathonCount: 0,
        halfCount: 0,
        otherCount: 0,
        years: [],
        year: 'all',
        hasMedals: false,
        createdCount: 0,
        skippedCount: 0
      }
    }
  },
  onShow() {
    this.reload()
  },
  methods: {
    async reload() {
      // 第十七阶段：onShow 与切年份共用同一条加载路径，并用请求令牌丢弃过期结果
      const token = this.beginLoad()
      this.status = 'loading'
      this.errorMessage = ''
      try {
        const repositories = await ensureRepositories()
        const wall = await loadMedalWall(repositories, { year: this.activeYear })
        if (!this.isLoadCurrent(token)) {
          return
        }
        this.wall = wall
        this.activeYear = wall.year || 'all'
        this.status = 'ready'
      } catch (error) {
        if (!this.isLoadCurrent(token)) {
          return
        }
        this.status = 'error'
        this.errorMessage = describePageError(error, '奖牌墙加载失败，请稍后重试')
      }
    },
    async changeYear(year) {
      if (this.activeYear === year) {
        return
      }
      this.activeYear = year
      await this.reload()
    },
    medalStyle(card) {
      return {
        backgroundImage: `linear-gradient(140deg, ${card.palette.from}, ${card.palette.to})`,
        borderColor: card.palette.accent
      }
    },
    previewPhoto(card) {
      if (!card.realMedalPhotoPath) {
        return
      }
      uni.previewImage({
        urls: [card.realMedalPhotoPath],
        current: card.realMedalPhotoPath,
        fail: () => {
          uni.showToast({ title: '照片无法打开，可能已被移动', icon: 'none' })
        }
      })
    },
    goRecord(card) {
      uni.navigateTo({ url: `${RECORD_DETAIL_URL}?id=${encodeURIComponent(card.recordId)}` })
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
.btn {
  margin-top: 24rpx;
  height: 84rpx;
  line-height: 84rpx;
  border-radius: 999rpx;
  font-size: 28rpx;
  text-align: center;
}
.btn-primary {
  background: #237B65;
  color: #ffffff;
}
.card {
  background: #ffffff;
  border-radius: 24rpx;
  padding: 24rpx;
  box-shadow: 0 8rpx 24rpx rgba(31, 41, 55, 0.06);
  margin-bottom: 24rpx;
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
  margin-top: 12rpx;
  font-size: 26rpx;
  color: #61736C;
  text-align: center;
  line-height: 1.6;
}
.summary {
  background: linear-gradient(135deg, #223F40, #2b3a4f);
  border-radius: 24rpx;
  padding: 28rpx 24rpx;
  margin-bottom: 24rpx;
}
.summary-main {
  display: flex;
  align-items: baseline;
}
.summary-value {
  font-size: 60rpx;
  font-weight: 700;
  color: #ffffff;
}
.summary-label {
  margin-left: 12rpx;
  font-size: 24rpx;
  color: #b9c4d4;
}
.summary-split {
  display: flex;
  margin-top: 20rpx;
  padding-top: 20rpx;
  border-top: 1rpx solid rgba(255, 255, 255, 0.12);
}
.summary-item {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
}
.summary-item-value {
  font-size: 34rpx;
  font-weight: 600;
  color: #ffffff;
}
.summary-item-label {
  margin-top: 6rpx;
  font-size: 22rpx;
  color: #b9c4d4;
}
.year-scroll {
  white-space: nowrap;
  margin-bottom: 8rpx;
}
.year-row {
  display: flex;
  padding: 4rpx 0 16rpx;
}
.year-chip {
  padding: 10rpx 26rpx;
  margin-right: 14rpx;
  border-radius: 999rpx;
  background: #ffffff;
  color: #5b6474;
  font-size: 24rpx;
  box-shadow: 0 4rpx 12rpx rgba(31, 41, 55, 0.05);
}
.year-chip-active {
  background: #237B65;
  color: #ffffff;
  font-weight: 600;
}
.notice {
  background: #fff7e8;
  border-radius: 18rpx;
  padding: 18rpx 20rpx;
  margin-bottom: 20rpx;
}
.notice-text {
  font-size: 24rpx;
  color: #a35f14;
  line-height: 1.6;
}
.list-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  padding: 8rpx 8rpx 16rpx;
}
.list-title {
  font-size: 30rpx;
  font-weight: 600;
  color: #223F40;
}
.list-meta {
  font-size: 24rpx;
  color: #61736C;
}
.medal-card {
  display: flex;
  align-items: center;
  padding: 24rpx 20rpx;
}
.medal-visual {
  width: 148rpx;
  height: 148rpx;
  border-radius: 74rpx;
  border: 4rpx solid #ffffff;
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  box-shadow: 0 8rpx 20rpx rgba(31, 41, 55, 0.14);
}
.medal-inner {
  width: 116rpx;
  height: 116rpx;
  border-radius: 58rpx;
  border: 2rpx solid rgba(255, 255, 255, 0.55);
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  overflow: hidden;
}
.medal-motif {
  font-size: 34rpx;
  font-weight: 700;
  color: #ffffff;
  line-height: 1.2;
}
.medal-project {
  margin-top: 2rpx;
  font-size: 18rpx;
  color: rgba(255, 255, 255, 0.9);
  max-width: 104rpx;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}
.medal-info {
  flex: 1;
  margin-left: 20rpx;
  overflow: hidden;
}
.medal-name {
  display: block;
  font-size: 30rpx;
  font-weight: 600;
  color: #223F40;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}
.medal-meta {
  display: block;
  margin-top: 8rpx;
  font-size: 24rpx;
  color: #61736C;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}
.medal-bottom {
  display: flex;
  align-items: baseline;
  margin-top: 12rpx;
}
.medal-time {
  font-size: 30rpx;
  font-weight: 700;
  color: #237B65;
}
.medal-code {
  margin-left: 12rpx;
  font-size: 20rpx;
  color: #9aa3b2;
  letter-spacing: 1rpx;
}
.medal-side {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  margin-left: 8rpx;
}
.photo-entry {
  padding: 6rpx 14rpx;
  border-radius: 999rpx;
  background: #fff2e2;
}
.photo-entry-text {
  font-size: 20rpx;
  color: #d97a1f;
}
.medal-arrow {
  margin-top: 18rpx;
  font-size: 34rpx;
  color: #c3cad6;
}
.footnote {
  padding: 8rpx 12rpx 20rpx;
}
.footnote-text {
  font-size: 22rpx;
  color: #9aa3b2;
  line-height: 1.6;
}
</style>
