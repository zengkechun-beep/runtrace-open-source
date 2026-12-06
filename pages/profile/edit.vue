<template>
  <view class="page">
    <view v-if="status === 'loading'" class="state">
      <text class="state-title">正在加载资料…</text>
    </view>

    <view v-else-if="status === 'error'" class="state">
      <text class="state-title">加载失败</text>
      <text class="state-message error">{{ errorMessage }}</text>
      <button class="btn-ghost state-btn" @click="reload()">重试</button>
    </view>

    <block v-else>
      <view class="card">
        <text class="section-title">个人资料</text>
        <text class="section-hint">资料只保存在本机，不需要注册登录，也不会上传服务器。</text>

        <view class="field">
          <text class="field-label">昵称 *</text>
          <input
            class="field-input"
            v-model="form.nickname"
            maxlength="64"
            placeholder="例如：Runner Lee"
          />
        </view>

        <view class="field">
          <text class="field-label">跑龄（年）</text>
          <input
            class="field-input"
            v-model="form.running_years"
            type="number"
            placeholder="例如：5"
          />
        </view>

        <view class="field">
          <text class="field-label">个人简介</text>
          <textarea
            class="field-textarea"
            v-model="form.bio"
            maxlength="2000"
            placeholder="记录你的跑步故事，例如：全马 PB 03:40，正在收集广东各市赛事。"
          />
          <text class="field-counter">{{ bioLength }} / 2000</text>
        </view>

        <text v-if="formError" class="form-error">{{ formError }}</text>

        <button class="btn-primary save-btn" :disabled="saving" @click="submit">
          {{ saving ? '正在保存…' : '保存资料' }}
        </button>
      </view>

      <view class="card tip-card">
        <text class="tip-title">关于头像</text>
        <text class="tip-desc">本版本使用昵称首字作为头像，尚未开放上传自定义头像；后续阶段会补充本地头像文件选择。</text>
      </view>
    </block>
  </view>
</template>

<script>
import { ensureRepositories, describePageError } from '../../services/running/db-access.js'
import { loadProfile, profileToForm, saveProfile } from '../../services/running/profile-service.js'

export default {
  data() {
    return {
      status: 'loading',
      errorMessage: '',
      formError: '',
      saving: false,
      repositories: null,
      profile: null,
      form: { nickname: '', running_years: '', bio: '' }
    }
  },
  computed: {
    bioLength() {
      return (this.form.bio || '').length
    }
  },
  onLoad() {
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
        this.profile = await loadProfile(this.repositories.userProfile)
        this.form = profileToForm(this.profile)
        this.status = 'ready'
      } catch (error) {
        this.status = 'error'
        this.errorMessage = describePageError(error, '个人资料加载失败，请稍后重试')
      }
    },
    async submit() {
      if (this.saving) {
        return
      }
      this.formError = ''
      this.saving = true
      try {
        await saveProfile(this.repositories.userProfile, this.profile.id, this.form)
        uni.showToast({ title: '资料已保存', icon: 'none' })
        setTimeout(() => uni.navigateBack(), 600)
      } catch (error) {
        this.formError = describePageError(error, '保存失败，请检查填写内容')
      } finally {
        this.saving = false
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

.card {
  background: #ffffff;
  border-radius: 24rpx;
  padding: 28rpx;
  box-shadow: 0 10rpx 30rpx rgba(31, 41, 55, 0.05);
}

.section-title {
  font-size: 30rpx;
  font-weight: 700;
  color: #223F40;
}

.section-hint {
  display: block;
  margin-top: 10rpx;
  font-size: 22rpx;
  color: #7C8B83;
  line-height: 1.6;
}

.field {
  margin-top: 26rpx;
}

.field-label {
  display: block;
  font-size: 24rpx;
  color: #61736C;
  margin-bottom: 12rpx;
}

.field-input {
  height: 84rpx;
  padding: 0 22rpx;
  border-radius: 18rpx;
  background: #f7f9fc;
  border: 1rpx solid #e5ecf6;
  font-size: 28rpx;
  color: #223F40;
}

.field-textarea {
  width: 100%;
  height: 220rpx;
  padding: 18rpx 22rpx;
  border-radius: 18rpx;
  background: #f7f9fc;
  border: 1rpx solid #e5ecf6;
  font-size: 26rpx;
  color: #223F40;
  box-sizing: border-box;
}

.field-counter {
  display: block;
  margin-top: 8rpx;
  text-align: right;
  font-size: 20rpx;
  color: #7C8B83;
}

.form-error {
  display: block;
  margin-top: 20rpx;
  font-size: 24rpx;
  color: #b42318;
  line-height: 1.6;
}

.save-btn {
  margin-top: 32rpx;
  font-size: 28rpx;
}

.tip-card {
  margin-top: 20rpx;
}

.tip-title {
  font-size: 26rpx;
  font-weight: 600;
  color: #223F40;
}

.tip-desc {
  display: block;
  margin-top: 10rpx;
  font-size: 22rpx;
  color: #61736C;
  line-height: 1.6;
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

.btn-primary {
  color: #ffffff;
  border-radius: 20rpx;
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
