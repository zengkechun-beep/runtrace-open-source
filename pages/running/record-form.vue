<template>
  <view class="page">
    <view v-if="status === 'loading'" class="state">
      <text class="state-text">正在加载表单…</text>
    </view>

    <view v-else-if="status === 'error'" class="state">
      <text class="state-title">加载失败</text>
      <text class="state-message">{{ errorMessage }}</text>
      <button class="btn btn-primary" @click="init">重试</button>
    </view>

    <template v-else>
      <view class="card">
        <view class="card-head">
          <text class="card-title">{{ isEditing ? '编辑完赛成绩' : '新增完赛成绩' }}</text>
          <text class="mode-switch" @click="toggleMode">{{ mode === 'event' ? '改为手动录入' : '从赛事库选择' }}</text>
        </view>

        <view v-if="mode === 'event'" class="field">
          <text class="field-label">选择赛事</text>
          <picker
            v-if="eventOptions.length > 0"
            mode="selector"
            :range="eventLabels"
            :value="eventIndex"
            @change="onEventChange"
          >
            <view class="picker-box">{{ eventIndex >= 0 ? eventLabels[eventIndex] : '请选择本地赛事' }}</view>
          </picker>
          <view v-else class="picker-empty">
            <text class="picker-empty-text">本地赛事库还没有数据，可直接手动录入</text>
          </view>
        </view>

        <view v-if="mode === 'event' && categoryOptions.length > 0" class="field">
          <text class="field-label">比赛项目</text>
          <picker mode="selector" :range="categoryLabels" :value="categoryIndex" @change="onCategoryChange">
            <view class="picker-box">
              {{ categoryIndex >= 0 ? categoryLabels[categoryIndex] : '请选择比赛项目' }}
            </view>
          </picker>
        </view>

        <view class="field">
          <text class="field-label">赛事名称 *</text>
          <input v-model="form.event_name" class="field-input" placeholder="例如 2026 北京马拉松" maxlength="200" />
        </view>

        <view class="field">
          <text class="field-label">比赛日期 *</text>
          <picker mode="date" :value="form.race_date" @change="onDateChange">
            <view class="picker-box">{{ form.race_date || '请选择比赛日期' }}</view>
          </picker>
        </view>

        <view class="field-row">
          <view class="field field-half">
            <text class="field-label">赛事省份</text>
            <input v-model="form.province" class="field-input" placeholder="例如 北京" maxlength="64" />
          </view>
          <view class="field field-half">
            <text class="field-label">赛事城市 *</text>
            <input v-model="form.city" class="field-input" placeholder="例如 北京" maxlength="64" />
          </view>
        </view>

        <view class="field-row">
          <view class="field field-half">
            <text class="field-label">参赛项目 *</text>
            <input v-model="form.project_name" class="field-input" placeholder="马拉松 / 半程马拉松" maxlength="64" />
          </view>
          <view class="field field-half">
            <text class="field-label">比赛距离 (km) *</text>
            <input v-model="form.distance_km" class="field-input" type="digit" placeholder="42.195" />
          </view>
        </view>

        <view class="field">
          <text class="field-label">完赛成绩 *</text>
          <input v-model="form.finish_time" class="field-input" placeholder="03:45:20，格式 HH:MM:SS" maxlength="8" />
        </view>

        <view class="field-row">
          <view class="field field-half">
            <text class="field-label">净计时</text>
            <input v-model="form.net_time" class="field-input" placeholder="03:44:10" maxlength="8" />
          </view>
          <view class="field field-half">
            <text class="field-label">枪声成绩</text>
            <input v-model="form.gun_time" class="field-input" placeholder="03:45:20" maxlength="8" />
          </view>
        </view>

        <view class="field-row">
          <view class="field field-half">
            <text class="field-label">总排名</text>
            <input v-model="form.overall_rank" class="field-input" type="number" placeholder="例如 1288" />
          </view>
          <view class="field field-half">
            <text class="field-label">性别排名</text>
            <input v-model="form.gender_rank" class="field-input" type="number" placeholder="例如 356" />
          </view>
        </view>

        <view class="field">
          <text class="field-label">号码布</text>
          <input v-model="form.bib_number" class="field-input" placeholder="例如 A12345" maxlength="32" />
        </view>

        <view class="field">
          <text class="field-label">备注</text>
          <textarea v-model="form.notes" class="field-textarea" placeholder="赛道、天气、配速感受…" maxlength="2000" />
        </view>

        <text v-if="formError" class="form-error">{{ formError }}</text>

        <button class="btn btn-primary" :disabled="saving" @click="submit">
          {{ saving ? '保存中…' : isEditing ? '保存修改' : '保存成绩' }}
        </button>
        <button class="btn btn-ghost" @click="goBack">取消</button>
      </view>
    </template>
  </view>
</template>

<script>
import { ensureRepositories, describePageError } from '../../services/running/db-access.js'
import {
  createEmptyForm,
  formatDistance,
  recordToForm
} from '../../services/running/record-form.js'
import { createRecord, updateRecord } from '../../services/running/record-service.js'

export default {
  data() {
    return {
      status: 'loading',
      errorMessage: '',
      formError: '',
      saving: false,
      isEditing: false,
      recordId: '',
      mode: 'manual',
      form: createEmptyForm(),
      eventOptions: [],
      eventIndex: -1,
      categoryOptions: [],
      categoryIndex: -1,
      repositories: null
    }
  },
  computed: {
    eventLabels() {
      return this.eventOptions.map((event) => `${event.name}（${event.start_date} · ${event.city || '未填写'}）`)
    },
    categoryLabels() {
      return this.categoryOptions.map(
        (category) => `${category.name}（${formatDistance(category.distance_km)} km）`
      )
    }
  },
  onLoad(options = {}) {
    this.recordId = options.id ? String(options.id) : ''
    this.isEditing = Boolean(this.recordId)
    this.init(options)
  },
  methods: {
    async init(options = {}) {
      this.status = 'loading'
      this.errorMessage = ''
      try {
        this.repositories = await ensureRepositories()

        if (this.isEditing) {
          const record = await this.repositories.raceRecords.requireRecord(this.recordId)
          this.form = recordToForm(record)
          this.mode = record.event_id ? 'event' : 'manual'
        } else {
          this.form = createEmptyForm()
          if (options.eventId) {
            this.form.event_id = String(options.eventId)
          }
          if (options.categoryId) {
            this.form.category_id = String(options.categoryId)
          }
          this.mode = options.eventId ? 'event' : 'manual'
        }

        await this.loadEvents()
        if (this.form.event_id) {
          await this.selectEventById(this.form.event_id)
        }
        this.status = 'ready'
      } catch (error) {
        this.errorMessage = describePageError(error, '无法加载成绩表单')
        this.status = 'error'
      }
    },
    async loadEvents() {
      const events = await this.repositories.events.listEvents({ limit: 50 })
      this.eventOptions = events
        .slice()
        .sort((left, right) => String(right.start_date).localeCompare(String(left.start_date)))
    },
    async selectEventById(eventId) {
      const index = this.eventOptions.findIndex((event) => event.id === eventId)
      if (index >= 0) {
        this.eventIndex = index
      }
      await this.loadCategories(eventId)
      const categoryIndex = this.categoryOptions.findIndex(
        (category) => category.id === this.form.category_id
      )
      this.categoryIndex = categoryIndex
    },
    async loadCategories(eventId) {
      if (!eventId) {
        this.categoryOptions = []
        this.categoryIndex = -1
        return
      }
      this.categoryOptions = await this.repositories.raceCategories.findByEvent(eventId)
    },
    async onEventChange(event) {
      const index = Number(event.detail.value)
      const selected = this.eventOptions[index]
      if (!selected) {
        return
      }
      this.eventIndex = index
      this.form.event_id = selected.id
      this.form.event_name = selected.name
      this.form.province = selected.province || ''
      this.form.city = selected.city || ''
      this.form.race_date = selected.start_date || ''
      this.categoryIndex = -1
      this.form.category_id = ''
      this.form.project_name = ''
      this.form.distance_km = ''
      try {
        await this.loadCategories(selected.id)
      } catch (error) {
        uni.showToast({ title: describePageError(error, '比赛项目加载失败'), icon: 'none' })
      }
    },
    onCategoryChange(event) {
      const index = Number(event.detail.value)
      const selected = this.categoryOptions[index]
      if (!selected) {
        return
      }
      this.categoryIndex = index
      this.form.category_id = selected.id
      this.form.project_name = selected.name
      this.form.distance_km = formatDistance(selected.distance_km)
    },
    onDateChange(event) {
      this.form.race_date = event.detail.value
    },
    toggleMode() {
      if (this.mode === 'event') {
        this.mode = 'manual'
        this.form.event_id = ''
        this.form.category_id = ''
        this.eventIndex = -1
        this.categoryIndex = -1
        this.categoryOptions = []
        return
      }
      this.mode = 'event'
    },
    async submit() {
      if (this.saving) {
        return
      }
      this.saving = true
      this.formError = ''
      try {
        if (this.isEditing) {
          await updateRecord(this.repositories, this.recordId, this.form)
          uni.showToast({ title: '已保存修改', icon: 'success' })
          setTimeout(() => this.goBack(), 400)
          return
        }
        const created = await createRecord(this.repositories, this.form)
        uni.showToast({ title: '已保存', icon: 'success' })
        const id = created && created.id ? created.id : ''
        setTimeout(() => {
          if (id) {
            uni.redirectTo({ url: `/pages/running/record-detail?id=${id}` })
          } else {
            this.goBack()
          }
        }, 400)
      } catch (error) {
        this.formError = describePageError(error, '保存失败，请检查填写内容')
      } finally {
        this.saving = false
      }
    },
    goBack() {
      const pages = getCurrentPages()
      if (pages.length > 1) {
        uni.navigateBack()
        return
      }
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
  box-shadow: 0 4rpx 16rpx rgba(15, 23, 42, 0.05);
}

.card-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 20rpx;
}

.card-title {
  font-size: 32rpx;
  font-weight: 600;
  color: #223F40;
}

.mode-switch {
  font-size: 24rpx;
  color: #237B65;
}

.field {
  margin-bottom: 20rpx;
}

.field-row {
  display: flex;
  justify-content: space-between;
}

.field-half {
  width: 48%;
}

.field-label {
  display: block;
  font-size: 24rpx;
  color: #61736C;
  margin-bottom: 8rpx;
}

.field-input {
  height: 76rpx;
  padding: 0 20rpx;
  border: 1rpx solid #e3e8ef;
  border-radius: 16rpx;
  font-size: 28rpx;
  color: #223F40;
  background-color: #fbfdff;
  box-sizing: border-box;
}

.field-textarea {
  width: 100%;
  height: 140rpx;
  padding: 16rpx 20rpx;
  border: 1rpx solid #e3e8ef;
  border-radius: 16rpx;
  font-size: 28rpx;
  color: #223F40;
  background-color: #fbfdff;
  box-sizing: border-box;
}

.picker-box {
  height: 76rpx;
  line-height: 76rpx;
  padding: 0 20rpx;
  border: 1rpx solid #e3e8ef;
  border-radius: 16rpx;
  font-size: 28rpx;
  color: #223F40;
  background-color: #fbfdff;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}

.picker-empty {
  padding: 16rpx 0;
}

.picker-empty-text {
  font-size: 24rpx;
  color: #7C8B83;
}

.form-error {
  display: block;
  font-size: 24rpx;
  color: #b42318;
  margin-bottom: 16rpx;
  line-height: 1.6;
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
