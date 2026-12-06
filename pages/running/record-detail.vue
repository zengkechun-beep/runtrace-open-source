<template>
  <view class="page">
    <view v-if="status === 'loading'" class="state">
      <text class="state-text">正在加载成绩详情…</text>
    </view>

    <view v-else-if="status === 'error'" class="state">
      <text class="state-title">加载失败</text>
      <text class="state-message">{{ errorMessage }}</text>
      <button class="btn btn-primary" @click="reload">重试</button>
    </view>

    <template v-else>
      <view class="card hero">
        <text class="hero-name">{{ record.event_name }}</text>
        <text class="hero-meta">{{ record.race_date }} · {{ record.city || '未填写城市' }}</text>
        <text class="hero-time">{{ formatTime(record.finish_time_seconds) }}</text>
        <text class="hero-project">{{ record.project_name }} · {{ formatDistance(record.distance_km) }} km</text>
      </view>

      <view class="card medal" v-if="medalCard">
        <view class="card-head">
          <text class="card-title">电子奖牌</text>
          <text class="medal-code">{{ medalCard.code }}</text>
        </view>

        <view class="medal-body">
          <view class="medal-visual" :style="medalVisualStyle">
            <view class="medal-inner">
              <text class="medal-motif">{{ medalCard.motif.glyph }}</text>
              <text class="medal-project">{{ medalCard.projectName }}</text>
            </view>
          </view>
          <view class="medal-text">
            <text class="medal-name">{{ medalCard.eventNameShort }}</text>
            <text class="medal-meta">{{ medalCard.dateText }} · {{ medalCard.cityText }}</text>
            <text class="medal-meta">{{ medalCard.projectName }} · {{ medalCard.distanceText }}</text>
            <text class="medal-time">{{ medalCard.timeText }}</text>
          </view>
        </view>

        <view class="photo-block">
          <view class="photo-head">
            <text class="photo-title">真实奖牌照片</text>
            <text class="photo-hint">仅保存在本机</text>
          </view>

          <block v-if="medalCard.hasRealPhoto">
            <image
              class="photo-thumb"
              :src="medalCard.realMedalPhotoPath"
              mode="aspectFill"
              @click="previewPhoto"
            />
            <view class="photo-actions">
              <text class="link" @click="choosePhoto">替换照片</text>
              <text class="link link-danger" @click="confirmRemovePhoto">删除照片</text>
            </view>
          </block>

          <block v-else>
            <text class="photo-empty">还没有上传真实奖牌照片</text>
            <button class="btn btn-ghost" :disabled="photoBusy" @click="choosePhoto">
              {{ photoBusy ? '处理中…' : '上传奖牌照片' }}
            </button>
          </block>

          <text class="photo-tip">照片只用于个人纪念，不代表平台核验了成绩或奖牌真实性。</text>
        </view>
      </view>

      <view class="card certificate">
        <view class="card-head">
          <text class="card-title">完赛证书</text>
          <text class="cert-count">{{ certificates.length }} 份</text>
        </view>

        <view v-if="!hasCertificates" class="cert-empty">
          <text class="cert-empty-title">还没有上传完赛证书</text>
          <text class="cert-empty-text">可以保存赛事官方证书截图，或为纸质证书拍张照片。</text>
          <button class="btn btn-ghost" :disabled="certBusy" @click="chooseCertificate">
            {{ certBusy ? '处理中…' : '上传完赛证书' }}
          </button>
        </view>

        <view v-else>
          <view v-for="item in certificates" :key="item.id" class="cert-item">
            <image class="cert-thumb" :src="item.path" mode="aspectFill" @click="previewCertificate(item)" />
            <view class="cert-main">
              <text class="cert-type">{{ item.typeLabel }}</text>
              <text class="cert-meta">{{ item.fileName }} · {{ item.sizeText || '大小未知' }}</text>
              <text class="cert-meta">{{ item.createdText }}</text>
            </view>
            <view class="cert-actions">
              <text class="link" @click.stop="previewCertificate(item)">查看</text>
              <text class="link link-danger" @click.stop="confirmRemoveCertificate(item)">删除</text>
            </view>
          </view>
          <button class="btn btn-ghost" :disabled="certBusy" @click="chooseCertificate">
            {{ certBusy ? '处理中…' : '再上传一份证书' }}
          </button>
        </view>

        <text class="photo-tip">证书由你自行保存，不代表平台核验了成绩或证书真实性。</text>
      </view>

      <view class="card album-entry" v-if="medalCard">
        <view class="album-entry-main">
          <text class="card-title">赛事相册</text>
          <text class="album-entry-text">这场比赛的照片都在相册里，可随时添加或删除。</text>
        </view>
        <text class="link" @click="goAlbums">查看相册</text>
      </view>

      <view class="card">
        <text class="card-title">成绩信息</text>
        <view v-for="item in detailRows" :key="item.field" class="row">
          <text class="row-label">{{ item.label }}</text>
          <text class="row-value">{{ item.value }}</text>
        </view>
      </view>

      <view class="card">
        <view class="card-head">
          <text class="card-title">修改历史</text>
          <text class="history-count">{{ history.length }} 次</text>
        </view>
        <view v-if="history.length === 0" class="empty-inline">
          <text class="empty-text">这条成绩还没有修改记录</text>
        </view>
        <view v-for="item in history" :key="item.id" class="history">
          <text class="history-time">{{ formatDateTime(item.modifiedAt) }}</text>
          <view v-if="item.changes.length === 0" class="history-empty">
            <text class="history-change">本次修改未涉及可展示字段</text>
          </view>
          <view v-for="change in item.changes" :key="change.field" class="history-change-row">
            <text class="history-field">{{ change.label }}</text>
            <text class="history-before">{{ change.before }}</text>
            <text class="history-arrow">→</text>
            <text class="history-after">{{ change.after }}</text>
          </view>
        </view>
      </view>

      <view class="actions">
        <button class="btn btn-primary" @click="goEdit">编辑成绩</button>
        <button class="btn btn-ghost" @click="goShareCard">生成分享卡</button>
        <button class="btn btn-danger" :disabled="deleting" @click="confirmDelete">
          {{ deleting ? '删除中…' : '删除成绩' }}
        </button>
        <text class="actions-link" @click="goList">返回成绩列表</text>
      </view>
    </template>
  </view>
</template>

<script>
import { ensureRepositories, describePageError } from '../../services/running/db-access.js'
import { deleteRecord, formatFieldValue, loadRecordDetail } from '../../services/running/record-service.js'
import { formatDistance, formatDuration } from '../../services/running/record-form.js'
import { loadMedalDetail, removeMedalPhoto, saveMedalPhoto } from '../../services/running/medal-service.js'
import { stagePickedPhoto } from '../../services/running/medal-photo.js'
import {
  certificateUploadDirectory,
  loadCertificateBlock,
  removeCertificate,
  uploadCertificate
} from '../../services/running/certificate-service.js'
import loadGuard from '../../mixins/load-guard.js'

const DETAIL_FIELDS = [
  ['event_name', '赛事名称'],
  ['race_date', '比赛日期'],
  ['province', '省份'],
  ['city', '城市'],
  ['project_name', '参赛项目'],
  ['distance_km', '比赛距离'],
  ['finish_time_seconds', '完赛成绩'],
  ['net_time_seconds', '净计时'],
  ['gun_time_seconds', '枪声成绩'],
  ['overall_rank', '总排名'],
  ['gender_rank', '性别排名'],
  ['bib_number', '号码布'],
  ['notes', '备注']
]

export default {
  mixins: [loadGuard],
  data() {
    return {
      status: 'loading',
      errorMessage: '',
      deleting: false,
      photoBusy: false,
      recordId: '',
      record: {},
      history: [],
      medalCard: null,
      certBusy: false,
      certificates: [],
      hasCertificates: false,
      repositories: null
    }
  },
  computed: {
    medalVisualStyle() {
      const palette = this.medalCard && this.medalCard.palette
      if (!palette) {
        return {}
      }
      return {
        backgroundImage: `linear-gradient(140deg, ${palette.from}, ${palette.to})`,
        borderColor: palette.accent
      }
    },
    detailRows() {
      return DETAIL_FIELDS.map(([field, label]) => ({
        field,
        label,
        value: formatFieldValue(field, this.record[field])
      }))
    }
  },
  onLoad(options = {}) {
    this.recordId = options.id ? String(options.id) : ''
  },
  onShow() {
    this.reload()
  },
  methods: {
    formatTime(seconds) {
      return formatDuration(seconds) || '—'
    },
    formatDistance(km) {
      return formatDistance(km) || '—'
    },
    formatDateTime(value) {
      if (!value) {
        return '—'
      }
      return String(value).replace('T', ' ').replace('Z', '')
    },
    async reload() {
      if (!this.recordId) {
        this.errorMessage = '缺少成绩 ID'
        this.status = 'error'
        return
      }
      // 第十七阶段：详情页一次加载成绩/奖牌/证书三块数据，返回刷新时用令牌丢弃过期结果
      const token = this.beginLoad()
      this.status = 'loading'
      this.errorMessage = ''
      try {
        this.repositories = await ensureRepositories()
        const detail = await loadRecordDetail(this.repositories, this.recordId)
        if (!this.isLoadCurrent(token)) {
          return
        }
        this.record = detail.record
        this.history = detail.history
        const medal = await loadMedalDetail(this.repositories, this.recordId)
        const block = await loadCertificateBlock(this.repositories, this.recordId)
        if (!this.isLoadCurrent(token)) {
          return
        }
        this.medalCard = medal.card
        this.certificates = block.certificates
        this.hasCertificates = block.hasCertificates
        this.status = 'ready'
      } catch (error) {
        if (!this.isLoadCurrent(token)) {
          return
        }
        this.errorMessage = describePageError(error, '无法读取成绩详情')
        this.status = 'error'
      }
    },
    previewPhoto() {
      const path = this.medalCard && this.medalCard.realMedalPhotoPath
      if (!path) {
        return
      }
      uni.previewImage({
        urls: [path],
        current: path,
        fail: () => {
          uni.showToast({ title: '照片无法打开，可能已被移动', icon: 'none' })
        }
      })
    },
    choosePhoto() {
      if (this.photoBusy) {
        return
      }
      uni.chooseImage({
        count: 1,
        sizeType: ['compressed'],
        sourceType: ['album', 'camera'],
        success: (result) => {
          const paths = Array.isArray(result.tempFilePaths) ? result.tempFilePaths : []
          if (paths.length === 0) {
            return
          }
          this.applyPhoto(paths[0])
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
    async applyPhoto(sourcePath) {
      this.photoBusy = true
      try {
        const fileManager = this.repositories.medals.fileManager
        const staged = await stagePickedPhoto(sourcePath, { fileManager })
        const saved = await saveMedalPhoto(this.repositories, {
          recordId: this.recordId,
          sourcePath: staged.path,
          deleteSource: staged.staged
        })
        this.medalCard = saved.card
        uni.showToast({ title: '照片已保存', icon: 'success' })
      } catch (error) {
        uni.showToast({ title: describePageError(error, '照片保存失败'), icon: 'none' })
      } finally {
        this.photoBusy = false
      }
    },
    confirmRemovePhoto() {
      if (this.photoBusy) {
        return
      }
      uni.showModal({
        title: '删除奖牌照片',
        content: '只删除照片文件，不会影响这条完赛成绩。确定删除吗？',
        confirmText: '删除',
        confirmColor: '#b42318',
        success: (result) => {
          if (result.confirm) {
            this.removePhoto()
          }
        }
      })
    },
    async removePhoto() {
      this.photoBusy = true
      try {
        const removed = await removeMedalPhoto(this.repositories, { recordId: this.recordId })
        this.medalCard = removed.card
        uni.showToast({ title: removed.removed ? '已删除照片' : '没有照片可删除', icon: 'none' })
      } catch (error) {
        uni.showToast({ title: describePageError(error, '照片删除失败'), icon: 'none' })
      } finally {
        this.photoBusy = false
      }
    },
    chooseCertificate() {
      if (this.certBusy) {
        return
      }
      uni.chooseImage({
        count: 1,
        sizeType: ['compressed'],
        sourceType: ['album', 'camera'],
        success: (result) => {
          const paths = Array.isArray(result.tempFilePaths) ? result.tempFilePaths : []
          if (paths.length > 0) {
            this.applyCertificate(paths[0])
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
    async applyCertificate(sourcePath) {
      this.certBusy = true
      try {
        const fileManager = this.repositories.certificates.fileManager
        const staged = await stagePickedPhoto(sourcePath, {
          fileManager,
          directory: certificateUploadDirectory(fileManager),
          message: '请选择一张证书图片'
        })
        const saved = await uploadCertificate(this.repositories, {
          recordId: this.recordId,
          sourcePath: staged.path,
          certificateType: 'photo',
          deleteSource: staged.staged
        })
        this.certificates = saved.block.certificates
        this.hasCertificates = saved.block.hasCertificates
        uni.showToast({ title: '证书已保存', icon: 'success' })
      } catch (error) {
        uni.showToast({ title: describePageError(error, '证书保存失败'), icon: 'none' })
      } finally {
        this.certBusy = false
      }
    },
    previewCertificate(item) {
      if (!item || !item.path) {
        return
      }
      uni.previewImage({
        urls: [item.path],
        current: item.path,
        fail: () => {
          uni.showToast({ title: '证书无法打开，可能已被移动', icon: 'none' })
        }
      })
    },
    confirmRemoveCertificate(item) {
      if (this.certBusy) {
        return
      }
      uni.showModal({
        title: '删除证书',
        content: '只删除这份本地证书图片，不会影响完赛成绩。确定删除吗？',
        confirmText: '删除',
        confirmColor: '#b42318',
        success: (result) => {
          if (result.confirm) {
            this.dropCertificate(item)
          }
        }
      })
    },
    async dropCertificate(item) {
      this.certBusy = true
      try {
        const removed = await removeCertificate(this.repositories, { certificateId: item.id })
        this.certificates = removed.block.certificates
        this.hasCertificates = removed.block.hasCertificates
        uni.showToast({ title: '已删除证书', icon: 'success' })
      } catch (error) {
        uni.showToast({ title: describePageError(error, '证书删除失败'), icon: 'none' })
      } finally {
        this.certBusy = false
      }
    },
    goAlbums() {
      uni.navigateTo({ url: '/pages/running/albums' })
    },
    goEdit() {
      uni.navigateTo({ url: `/pages/running/record-form?id=${this.recordId}` })
    },
    goShareCard() {
      uni.navigateTo({ url: `/pages/running/share-card?id=${this.recordId}` })
    },
    goList() {
      uni.redirectTo({ url: '/pages/running/record-list' })
    },
    confirmDelete() {
      if (this.deleting) {
        return
      }
      uni.showModal({
        title: '删除成绩',
        content: '删除后成绩会进入「已删除成绩」，可以随时恢复。确定删除吗？',
        confirmText: '删除',
        confirmColor: '#b42318',
        success: (result) => {
          if (result.confirm) {
            this.remove()
          }
        }
      })
    },
    async remove() {
      this.deleting = true
      try {
        await deleteRecord(this.repositories, this.recordId)
        uni.showToast({ title: '已删除', icon: 'success' })
        setTimeout(() => {
          uni.redirectTo({ url: '/pages/running/record-list' })
        }, 400)
      } catch (error) {
        uni.showToast({ title: describePageError(error, '删除失败'), icon: 'none' })
      } finally {
        this.deleting = false
      }
    }
  }
}
</script>

<style scoped>
.page {
  min-height: 100vh;
  padding: 42rpx 42rpx 60rpx;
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
  background-color: #FFFEF9;
  border-radius: 33rpx;
  padding: 28rpx;
  margin-bottom: 24rpx;
  border: 1px solid #E0E4D8;
}

.hero {
  background: #223F40;
}

.hero-name {
  display: block;
  font-size: 34rpx;
  font-weight: 600;
  color: #ffffff;
}

.hero-meta {
  display: block;
  margin-top: 10rpx;
  font-size: 24rpx;
  color: rgba(255, 255, 255, 0.7);
}

.hero-time {
  display: block;
  margin-top: 20rpx;
  font-size: 84rpx;
  font-weight: 700;
  color: #CFE3C8;
  font-variant-numeric: tabular-nums;
}

.hero-project {
  display: block;
  margin-top: 8rpx;
  font-size: 24rpx;
  color: rgba(255, 255, 255, 0.75);
}

.card-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 12rpx;
}

.card-title {
  font-size: 30rpx;
  font-weight: 600;
  color: #223F40;
}

.medal-code {
  font-size: 20rpx;
  color: #7C8B83;
  letter-spacing: 1rpx;
}

.medal-body {
  display: flex;
  align-items: center;
  padding: 8rpx 0 20rpx;
}

.medal-visual {
  width: 168rpx;
  height: 168rpx;
  border-radius: 84rpx;
  border: 4rpx solid #ffffff;
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  box-shadow: 0 10rpx 24rpx rgba(31, 41, 55, 0.16);
}

.medal-inner {
  width: 132rpx;
  height: 132rpx;
  border-radius: 66rpx;
  border: 2rpx solid rgba(255, 255, 255, 0.55);
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
}

.medal-motif {
  font-size: 40rpx;
  font-weight: 700;
  color: #ffffff;
  line-height: 1.2;
}

.medal-project {
  margin-top: 2rpx;
  max-width: 116rpx;
  font-size: 18rpx;
  color: rgba(255, 255, 255, 0.9);
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}

.medal-text {
  flex: 1;
  margin-left: 24rpx;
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

.medal-time {
  display: block;
  margin-top: 12rpx;
  font-size: 32rpx;
  font-weight: 700;
  color: #237B65;
}

.photo-block {
  border-top: 1rpx solid #F2F6EC;
  padding-top: 20rpx;
}

.photo-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
}

.photo-title {
  font-size: 26rpx;
  font-weight: 600;
  color: #223F40;
}

.photo-hint {
  font-size: 22rpx;
  color: #7C8B83;
}

.photo-thumb {
  width: 100%;
  height: 320rpx;
  margin-top: 16rpx;
  border-radius: 18rpx;
  background-color: #F2F6EC;
}

.photo-actions {
  display: flex;
  margin-top: 16rpx;
}

.photo-actions .link {
  margin-right: 32rpx;
}

.link {
  font-size: 26rpx;
  color: #237B65;
}

.link-danger {
  color: #b42318;
}

.photo-empty {
  display: block;
  margin-top: 12rpx;
  font-size: 24rpx;
  color: #7C8B83;
}

.photo-tip {
  display: block;
  margin-top: 12rpx;
  font-size: 22rpx;
  color: #7C8B83;
  line-height: 1.6;
}

.history-count {
  font-size: 24rpx;
  color: #7C8B83;
}

.row {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  padding: 18rpx 0;
  border-top: 1rpx solid #F2F6EC;
}

.row-label {
  font-size: 26rpx;
  color: #61736C;
  width: 180rpx;
  flex-shrink: 0;
}

.row-value {
  flex: 1;
  font-size: 26rpx;
  color: #223F40;
  text-align: right;
  line-height: 1.6;
  word-break: break-all;
}

.empty-inline {
  padding: 20rpx 0;
}

.empty-text {
  font-size: 26rpx;
  color: #7C8B83;
}

.history {
  padding: 20rpx 0;
  border-top: 1rpx solid #F2F6EC;
}

.history-time {
  display: block;
  font-size: 22rpx;
  color: #7C8B83;
  margin-bottom: 10rpx;
}

.history-empty {
  padding: 4rpx 0;
}

.history-change-row {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  margin-bottom: 8rpx;
}

.history-field {
  font-size: 24rpx;
  color: #61736C;
  width: 150rpx;
}

.history-before {
  font-size: 24rpx;
  color: #b42318;
  text-decoration: line-through;
  max-width: 220rpx;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.history-arrow {
  font-size: 24rpx;
  color: #7C8B83;
  margin: 0 10rpx;
}

.history-after {
  font-size: 24rpx;
  color: #237B65;
  max-width: 240rpx;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.history-change {
  font-size: 24rpx;
  color: #61736C;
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

.btn-danger {
  background-color: #FBF1EE;
  color: #b42318;
  border: 1rpx solid #E7CFC6;
}

.btn-ghost {
  margin-top: 16rpx;
  background-color: #F2F6EC;
  color: #237B65;
  border: 1rpx solid #E0E4D8;
  margin-bottom: 0;
}

.actions-link {
  text-align: center;
  font-size: 26rpx;
  color: #61736C;
  padding: 8rpx 0;
}

/* 第十四阶段：完赛证书与赛事相册入口 */
.cert-count {
  font-size: 24rpx;
  color: #7C8B83;
}

.cert-empty {
  padding-top: 8rpx;
}

.cert-empty-title {
  display: block;
  font-size: 28rpx;
  color: #223F40;
  margin-bottom: 8rpx;
}

.cert-empty-text {
  display: block;
  font-size: 24rpx;
  color: #7C8B83;
  line-height: 1.6;
  margin-bottom: 16rpx;
}

.cert-item {
  padding: 16rpx 0;
  border-bottom: 1rpx solid #F2F6EC;
}

.cert-thumb {
  display: block;
  width: 100%;
  height: 320rpx;
  border-radius: 16rpx;
  background-color: #F2F6EC;
  margin-bottom: 12rpx;
}

.cert-type {
  display: block;
  font-size: 28rpx;
  color: #223F40;
  font-weight: 600;
}

.cert-meta {
  display: block;
  font-size: 22rpx;
  color: #7C8B83;
  margin-top: 6rpx;
  word-break: break-all;
}

.cert-actions {
  display: flex;
  flex-direction: row;
  margin-top: 10rpx;
}

.cert-actions .link {
  margin-right: 32rpx;
}

.album-entry {
  display: flex;
  flex-direction: row;
  align-items: center;
  justify-content: space-between;
}

.album-entry-main {
  flex: 1;
  padding-right: 16rpx;
}

.album-entry-text {
  display: block;
  font-size: 24rpx;
  color: #7C8B83;
  margin-top: 8rpx;
  line-height: 1.5;
}
</style>
