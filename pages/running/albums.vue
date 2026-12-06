<template>
  <view class="page">
    <view class="state" v-if="status === 'loading'">
      <text class="state-title">正在整理相册</text>
      <text class="state-message">照片只保存在本机，不会上传</text>
    </view>

    <view class="state" v-else-if="status === 'error'">
      <text class="state-title">加载失败</text>
      <text class="state-message">{{ errorMessage }}</text>
      <button class="btn btn-primary" @click="reload">重试</button>
    </view>

    <block v-else>
      <view class="head">
        <text class="title">我的赛事相册</text>
        <text class="subtitle">每场赛事一个相册，照片保存在本机</text>
      </view>

      <view class="card empty" v-if="!wall.hasAlbums">
        <text class="empty-title">还没有赛事相册</text>
        <text class="empty-text">添加完赛成绩后，会自动为对应赛事建立相册。</text>
        <button class="btn btn-primary" @click="goAddRecord">添加完赛成绩</button>
      </view>

      <block v-else>
        <view class="summary">
          <view class="summary-main">
            <text class="summary-value">{{ wall.total }}</text>
            <text class="summary-label">赛事相册</text>
          </view>
          <view class="summary-split">
            <view class="summary-item">
              <text class="summary-item-value">{{ wall.totalPhotos }}</text>
              <text class="summary-item-label">照片</text>
            </view>
            <view class="summary-item">
              <text class="summary-item-value">{{ wall.withPhotos }}</text>
              <text class="summary-item-label">有照片的相册</text>
            </view>
          </view>
        </view>

        <view class="list-head">
          <text class="list-title">全部相册</text>
          <text class="list-meta">{{ wall.total }} 个</text>
        </view>

        <view v-for="album in wall.albums" :key="album.id" class="card album-card" @click="goAlbum(album)">
          <view class="album-cover" :class="{ 'album-cover-empty': !album.coverPath }">
            <image
              v-if="album.coverPath"
              class="album-cover-image"
              :src="album.coverPath"
              mode="aspectFill"
            />
            <text v-else class="album-cover-text">无照片</text>
          </view>

          <view class="album-info">
            <text class="album-name">{{ album.name }}</text>
            <text class="album-meta">{{ album.dateText || '日期待补充' }} · {{ album.cityText || '城市待补充' }}</text>
            <view class="album-bottom">
              <text class="album-count">{{ album.photoCount }} 张照片</text>
              <text class="album-arrow">›</text>
            </view>
          </view>
        </view>

        <view class="footnote">
          <text class="footnote-text">照片是应用内的本地副本，删除照片不会影响完赛成绩与赛事信息。</text>
        </view>
      </block>
    </block>
  </view>
</template>

<script>
import { describePageError, ensureRepositories } from '../../services/running/db-access.js'
import { loadAlbumList } from '../../services/running/album-service.js'
import loadGuard from '../../mixins/load-guard.js'

const RECORD_FORM_URL = '/pages/running/record-form'
const ALBUM_DETAIL_URL = '/pages/running/album-detail'

export default {
  mixins: [loadGuard],
  data() {
    return {
      status: 'loading',
      errorMessage: '',
      wall: {
        albums: [],
        total: 0,
        totalPhotos: 0,
        withPhotos: 0,
        hasAlbums: false
      }
    }
  },
  onShow() {
    this.reload()
  },
  methods: {
    async reload() {
      // 第十七阶段：返回页面会再次 onShow 加载，用令牌避免旧结果覆盖新数据
      const token = this.beginLoad()
      this.status = 'loading'
      this.errorMessage = ''
      try {
        const repositories = await ensureRepositories()
        const wall = await loadAlbumList(repositories)
        if (!this.isLoadCurrent(token)) {
          return
        }
        this.wall = wall
        this.status = 'ready'
      } catch (error) {
        if (!this.isLoadCurrent(token)) {
          return
        }
        this.status = 'error'
        this.errorMessage = describePageError(error, '赛事相册加载失败，请稍后重试')
      }
    },
    goAlbum(album) {
      uni.navigateTo({ url: `${ALBUM_DETAIL_URL}?id=${album.id}` })
    },
    goAddRecord() {
      uni.navigateTo({ url: RECORD_FORM_URL })
    }
  }
}
</script>

<style scoped>
.page {
  min-height: 100vh;
  background: #F6F4ED;
  padding: 24rpx 24rpx 60rpx;
  box-sizing: border-box;
}
.state {
  padding: 160rpx 40rpx;
  align-items: center;
  display: flex;
  flex-direction: column;
}
.state-title {
  font-size: 34rpx;
  font-weight: 600;
  color: #223F40;
}
.state-message {
  margin-top: 14rpx;
  font-size: 26rpx;
  color: #69748a;
  text-align: center;
  line-height: 1.7;
}
.btn {
  margin-top: 30rpx;
  border-radius: 999rpx;
  font-size: 28rpx;
  line-height: 2.7;
  padding: 0 52rpx;
}
.btn-primary {
  background: #237B65;
  color: #ffffff;
}
.head {
  padding: 12rpx 4rpx 22rpx;
}
.title {
  font-size: 40rpx;
  font-weight: 700;
  color: #223F40;
}
.subtitle {
  display: block;
  margin-top: 10rpx;
  font-size: 26rpx;
  color: #7b869a;
}
.card {
  background: #ffffff;
  border-radius: 24rpx;
  padding: 26rpx;
  margin-bottom: 22rpx;
  box-shadow: 0 8rpx 24rpx rgba(27, 36, 50, 0.05);
}
.empty {
  align-items: center;
  display: flex;
  flex-direction: column;
  padding: 60rpx 30rpx;
}
.empty-title {
  font-size: 32rpx;
  font-weight: 600;
  color: #223F40;
}
.empty-text {
  margin-top: 14rpx;
  font-size: 26rpx;
  color: #69748a;
  text-align: center;
  line-height: 1.7;
}
.summary {
  background: linear-gradient(135deg, #223F40, #2b3a4f);
  border-radius: 24rpx;
  padding: 30rpx 28rpx;
  margin-bottom: 24rpx;
}
.summary-main {
  display: flex;
  align-items: baseline;
}
.summary-value {
  font-size: 64rpx;
  font-weight: 700;
  color: #ffffff;
}
.summary-label {
  margin-left: 14rpx;
  font-size: 26rpx;
  color: #b9c6d6;
}
.summary-split {
  display: flex;
  margin-top: 22rpx;
  padding-top: 22rpx;
  border-top: 1rpx solid rgba(255, 255, 255, 0.12);
}
.summary-item {
  flex: 1;
  align-items: center;
  display: flex;
  flex-direction: column;
}
.summary-item-value {
  font-size: 36rpx;
  font-weight: 600;
  color: #ffffff;
}
.summary-item-label {
  margin-top: 6rpx;
  font-size: 22rpx;
  color: #b9c6d6;
}
.list-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  padding: 0 6rpx 16rpx;
}
.list-title {
  font-size: 30rpx;
  font-weight: 600;
  color: #223F40;
}
.list-meta {
  font-size: 24rpx;
  color: #8a94a6;
}
.album-card {
  display: flex;
  align-items: center;
}
.album-cover {
  width: 150rpx;
  height: 150rpx;
  border-radius: 20rpx;
  overflow: hidden;
  background: #eef3f9;
  align-items: center;
  justify-content: center;
  display: flex;
}
.album-cover-empty {
  background: #f0f4f9;
}
.album-cover-image {
  width: 150rpx;
  height: 150rpx;
}
.album-cover-text {
  font-size: 22rpx;
  color: #97a2b3;
}
.album-info {
  flex: 1;
  margin-left: 22rpx;
}
.album-name {
  font-size: 30rpx;
  font-weight: 600;
  color: #223F40;
}
.album-meta {
  display: block;
  margin-top: 8rpx;
  font-size: 24rpx;
  color: #7b869a;
}
.album-bottom {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-top: 16rpx;
}
.album-count {
  font-size: 24rpx;
  color: #237B65;
}
.album-arrow {
  font-size: 34rpx;
  color: #b6c0cf;
}
.footnote {
  padding: 16rpx 8rpx 0;
}
.footnote-text {
  font-size: 22rpx;
  color: #9aa4b4;
  line-height: 1.7;
}
</style>
