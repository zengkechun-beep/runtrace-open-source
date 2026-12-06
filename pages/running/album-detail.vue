<template>
  <view class="page">
    <view class="state" v-if="status === 'loading'">
      <text class="state-title">正在读取相册</text>
      <text class="state-message">照片来自本机私有目录</text>
    </view>

    <view class="state" v-else-if="status === 'error'">
      <text class="state-title">加载失败</text>
      <text class="state-message">{{ errorMessage }}</text>
      <button class="btn btn-primary" @click="reload">重试</button>
    </view>

    <block v-else>
      <view class="card hero">
        <text class="hero-name">{{ card.name }}</text>
        <text class="hero-meta">{{ card.dateText || '日期待补充' }} · {{ card.cityText || '城市待补充' }}</text>
        <text class="hero-count">{{ photos.length }} 张照片 · 仅保存在本机</text>
      </view>

      <view class="toolbar">
        <button class="btn btn-primary" :disabled="busy" @click="addPhotos">
          {{ busy ? '处理中…' : '添加照片' }}
        </button>
        <text class="toolbar-link" v-if="card.recordPath" @click="goRecord">查看完赛成绩</text>
      </view>

      <view class="card empty" v-if="photos.length === 0">
        <text class="empty-title">这个相册还没有照片</text>
        <text class="empty-text">把赛事现场、赛道、冲线或奖牌照片放进这里，方便以后回看。</text>
        <button class="btn btn-primary" :disabled="busy" @click="addPhotos">添加第一张照片</button>
      </view>

      <block v-else>
        <view class="grid">
          <view v-for="photo in photos" :key="photo.id" class="grid-item">
            <image class="grid-image" :src="photo.path" mode="aspectFill" @click="preview(photo)" />
            <text class="grid-delete" @click="confirmRemove(photo)">删除</text>
          </view>
        </view>

        <view class="footnote">
          <text class="footnote-text">删除照片只删除这份本地副本，不会删除赛事信息、完赛成绩或相册本身。</text>
        </view>
      </block>
    </block>
  </view>
</template>

<script>
import { describePageError, ensureRepositories } from '../../services/running/db-access.js'
import {
  albumUploadDirectory,
  loadAlbumDetail,
  removeAlbumPhoto,
  saveAlbumPhoto
} from '../../services/running/album-service.js'
import { stagePickedPhoto } from '../../services/running/medal-photo.js'
import loadGuard from '../../mixins/load-guard.js'

const RECORD_DETAIL_URL = '/pages/running/record-detail'

export default {
  mixins: [loadGuard],
  data() {
    return {
      status: 'loading',
      errorMessage: '',
      albumId: '',
      busy: false,
      card: { id: '', name: '', dateText: '', cityText: '', photoCount: 0, recordPath: '' },
      photos: [],
      repositories: null
    }
  },
  onLoad(options) {
    this.albumId = options && options.id ? String(options.id) : ''
    this.reload()
  },
  onShow() {
    if (this.status === 'ready') {
      this.refresh()
    }
  },
  methods: {
    async reload() {
      if (!this.albumId) {
        this.status = 'error'
        this.errorMessage = '缺少相册 ID'
        return
      }
      // 第十七阶段：上传/删除照片后 refresh 与 onShow 会并发，用令牌丢弃过期结果
      const token = this.beginLoad()
      this.status = 'loading'
      this.errorMessage = ''
      try {
        this.repositories = await ensureRepositories()
        const detail = await loadAlbumDetail(this.repositories, this.albumId)
        if (!this.isLoadCurrent(token)) {
          return
        }
        this.card = detail.card
        this.photos = detail.photos
        this.status = 'ready'
      } catch (error) {
        if (!this.isLoadCurrent(token)) {
          return
        }
        this.status = 'error'
        this.errorMessage = describePageError(error, '相册加载失败，请稍后重试')
      }
    },
    async refresh() {
      const token = this.beginLoad()
      try {
        const detail = await loadAlbumDetail(this.repositories, this.albumId)
        if (!this.isLoadCurrent(token)) {
          return
        }
        this.card = detail.card
        this.photos = detail.photos
      } catch (error) {
        if (!this.isLoadCurrent(token)) {
          return
        }
        this.errorMessage = describePageError(error, '相册刷新失败')
      }
    },
    preview(photo) {
      const urls = this.photos.map((item) => item.path)
      uni.previewImage({
        urls,
        current: photo.path,
        fail: () => {
          uni.showToast({ title: '照片无法打开，可能已被移动', icon: 'none' })
        }
      })
    },
    addPhotos() {
      if (this.busy) {
        return
      }
      uni.chooseImage({
        count: 9,
        sizeType: ['compressed'],
        sourceType: ['album', 'camera'],
        success: (result) => {
          const paths = Array.isArray(result.tempFilePaths) ? result.tempFilePaths : []
          if (paths.length > 0) {
            this.applyPhotos(paths)
          }
        },
        fail: (error) => {
          const message = error && error.errMsg ? String(error.errMsg) : ''
          if (message.indexOf('cancel') >= 0) {
            return
          }
          uni.showToast({ title: '无法打开相册，请检查相册权限', icon: 'none' })
        }
      })
    },
    async applyPhotos(sourcePaths) {
      this.busy = true
      let saved = 0
      try {
        const fileManager = this.repositories.photos.fileManager
        const directory = albumUploadDirectory(fileManager)
        for (const sourcePath of sourcePaths) {
          const staged = await stagePickedPhoto(sourcePath, {
            fileManager,
            directory,
            message: '请选择一张照片'
          })
          await saveAlbumPhoto(this.repositories, {
            albumId: this.albumId,
            sourcePath: staged.path,
            deleteSource: staged.staged
          })
          saved += 1
        }
        await this.refresh()
        uni.showToast({ title: `已添加 ${saved} 张照片`, icon: 'success' })
      } catch (error) {
        await this.refresh()
        uni.showToast({
          title: saved > 0
            ? `已添加 ${saved} 张，其余失败：${describePageError(error, '照片保存失败')}`
            : describePageError(error, '照片保存失败'),
          icon: 'none'
        })
      } finally {
        this.busy = false
      }
    },
    confirmRemove(photo) {
      if (this.busy) {
        return
      }
      uni.showModal({
        title: '删除照片',
        content: '只删除这份本地照片副本，不会影响赛事与完赛成绩。确定删除吗？',
        confirmText: '删除',
        confirmColor: '#b42318',
        success: (result) => {
          if (result.confirm) {
            this.removePhoto(photo)
          }
        }
      })
    },
    async removePhoto(photo) {
      this.busy = true
      try {
        await removeAlbumPhoto(this.repositories, { photoId: photo.id })
        await this.refresh()
        uni.showToast({ title: '已删除照片', icon: 'success' })
      } catch (error) {
        await this.refresh()
        uni.showToast({ title: describePageError(error, '照片删除失败'), icon: 'none' })
      } finally {
        this.busy = false
      }
    },
    goRecord() {
      if (!this.card.recordPath) {
        return
      }
      uni.navigateTo({ url: this.card.recordPath })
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
  border-radius: 999rpx;
  font-size: 28rpx;
  line-height: 2.7;
  padding: 0 44rpx;
}
.btn-primary {
  background: #237B65;
  color: #ffffff;
}
.card {
  background: #ffffff;
  border-radius: 24rpx;
  padding: 26rpx;
  margin-bottom: 22rpx;
  box-shadow: 0 8rpx 24rpx rgba(27, 36, 50, 0.05);
}
.hero {
  background: linear-gradient(135deg, #223F40, #2b3a4f);
}
.hero-name {
  font-size: 34rpx;
  font-weight: 700;
  color: #ffffff;
}
.hero-meta {
  display: block;
  margin-top: 12rpx;
  font-size: 26rpx;
  color: #b9c6d6;
}
.hero-count {
  display: block;
  margin-top: 18rpx;
  font-size: 26rpx;
  color: #8fd6ae;
}
.toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 0 6rpx 20rpx;
}
.toolbar-link {
  font-size: 26rpx;
  color: #237B65;
}
.empty {
  align-items: center;
  display: flex;
  flex-direction: column;
  padding: 56rpx 30rpx;
}
.empty-title {
  font-size: 30rpx;
  font-weight: 600;
  color: #223F40;
}
.empty-text {
  margin: 14rpx 0 26rpx;
  font-size: 26rpx;
  color: #69748a;
  text-align: center;
  line-height: 1.7;
}
.grid {
  display: flex;
  flex-wrap: wrap;
  margin: -8rpx;
}
.grid-item {
  width: 33.33%;
  padding: 8rpx;
  box-sizing: border-box;
  position: relative;
}
.grid-image {
  width: 100%;
  height: 220rpx;
  border-radius: 16rpx;
  background: #eef3f9;
}
.grid-delete {
  font-size: 22rpx;
  color: #b42318;
  padding: 8rpx 0 4rpx;
  text-align: center;
}
.footnote {
  padding: 20rpx 8rpx 0;
}
.footnote-text {
  font-size: 22rpx;
  color: #9aa4b4;
  line-height: 1.7;
}
</style>
