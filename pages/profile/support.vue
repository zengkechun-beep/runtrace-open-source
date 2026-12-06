<template>
  <view class="support-page">
    <view class="intro">
      <text class="eyebrow">RUNTRACE · 跑迹</text>
      <text class="title">支持开发者</text>
      <text class="description">如果跑迹对你有帮助，欢迎请开发者喝杯咖啡，支持后续开发与维护。</text>
    </view>

    <view class="support-card">
      <text class="card-title">随心支持，感谢同行</text>
      <text class="hint">完全自愿，金额自定。所有功能免费使用，无需打赏解锁。</text>
      <image class="payment-code" :src="qrPath" mode="widthFix" @click="previewQr" />
      <text class="image-caption">点击查看原图 · 微信收款码</text>
      <button class="save-button" :disabled="saving" @click="saveQr">{{ saving ? '正在保存…' : '保存收款码到相册' }}</button>
      <text class="hint save-hint">保存后可在微信「扫一扫」中选择相册图片，自行确认付款。跑迹不会自动发起扣款，也不会读取付款结果。</text>
    </view>

    <view class="support-card">
      <text class="card-title">也欢迎一起完善跑迹</text>
      <text class="hint">反馈问题、分享使用建议或贡献代码，同样是对项目的支持。</text>
      <text class="repo-address" selectable>zengkechun-beep / runtrace-open-source</text>
      <button class="repo-button" @click="copyRepository">复制 GitHub 项目地址</button>
      <text class="hint save-hint">提交反馈时请勿附上收款记录、个人成绩备份或未打码的私人照片。</text>
    </view>
  </view>
</template>

<script>
import { SUPPORT_QR_PATH, REPOSITORY_URL, saveSupportQr } from '../../services/support/developer-support.js'

export default {
  data() {
    return { qrPath: SUPPORT_QR_PATH, repositoryUrl: REPOSITORY_URL, saving: false }
  },
  methods: {
    previewQr() {
      uni.previewImage({
        current: this.qrPath,
        urls: [this.qrPath],
        fail: () => uni.showToast({ title: '原图打开失败，请重试', icon: 'none' })
      })
    },
    async saveQr() {
      if (this.saving) return
      this.saving = true
      try {
        await saveSupportQr()
        uni.showToast({ title: '收款码已保存', icon: 'success' })
      } catch (error) {
        uni.showModal({
          title: '未能保存',
          content: error instanceof Error ? error.message : '请检查系统是否允许跑迹保存图片，或点击收款码查看原图后重试。',
          showCancel: false
        })
      } finally {
        this.saving = false
      }
    },
    copyRepository() {
      uni.setClipboardData({
        data: this.repositoryUrl,
        fail: () => uni.showToast({ title: '复制失败，请重试', icon: 'none' })
      })
    }
  }
}
</script>

<style scoped>
.support-page { min-height: 100vh; box-sizing: border-box; padding: 40rpx 28rpx 80rpx; background: #F6F4ED; color: #233C33; }
.intro { padding: 12rpx 10rpx 32rpx; }
.eyebrow { display: block; font-size: 22rpx; letter-spacing: 3rpx; color: #61736C; }
.title { display: block; margin-top: 16rpx; font-size: 44rpx; font-weight: 700; }
.description { display: block; margin-top: 18rpx; font-size: 28rpx; line-height: 1.7; color: #52665C; }
.support-card { margin-bottom: 24rpx; padding: 30rpx; border-radius: 24rpx; background: #FFFEF9; border: 1rpx solid #E4E8DD; }
.card-title { display: block; margin-bottom: 14rpx; font-size: 31rpx; font-weight: 600; }
.hint { display: block; font-size: 25rpx; color: #61736C; line-height: 1.7; }
.payment-code { display: block; width: 100%; margin: 26rpx auto 16rpx; border-radius: 16rpx; }
.image-caption { display: block; text-align: center; font-size: 23rpx; color: #61736C; }
.save-button, .repo-button { margin-top: 24rpx; border-radius: 14rpx; font-size: 28rpx; line-height: 2.9; }
.save-button { background: #237B65; color: #FFF; }
.save-button[disabled] { background: #AAC3B9; color: #FFF; }
.repo-button { background: #EDF2E8; color: #237B65; }
.save-button::after, .repo-button::after { border: none; }
.save-hint { margin-top: 20rpx; font-size: 23rpx; }
.repo-address { display: block; margin-top: 18rpx; font-size: 24rpx; line-height: 1.6; word-break: break-all; color: #237B65; }
</style>
