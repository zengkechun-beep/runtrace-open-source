<template>
  <view class="page">
    <view v-if="status === 'loading'" class="state">
      <text class="state-title">正在读取设置…</text>
    </view>

    <view v-else-if="status === 'error'" class="state">
      <text class="state-title">读取失败</text>
      <text class="state-message error">{{ errorMessage }}</text>
      <button class="btn-ghost state-btn" @click="reload()">重试</button>
    </view>

    <block v-else>
      <view class="card">
        <text class="section-title">应用设置</text>

        <view class="setting-row">
          <view class="setting-main">
            <text class="setting-label">首页默认城市</text>
            <text class="setting-hint">用于首页城市标签与「定位」失败时的兜底</text>
          </view>
          <picker mode="selector" :range="cities" :value="cityIndex" @change="onCityChange">
            <view class="setting-value">{{ city }}</view>
          </picker>
        </view>

        <view class="setting-row column">
          <view class="setting-main">
            <text class="setting-label">自定义赛事服务（可选）</text>
            <text class="setting-hint">仅用于拉取公共赛事资料，不涉及任何个人数据</text>
          </view>
          <input
            class="setting-input"
            v-model="apiBase"
            placeholder="留空即可使用公共赛事快照"
            @blur="saveApiBase"
          />
          <view class="setting-actions">
            <text class="setting-actions-hint">{{ apiBaseHint }}</text>
            <text class="link" @click="resetApiBase">恢复默认</text>
          </view>
        </view>

        <view class="setting-row column">
          <view class="setting-main">
            <text class="setting-label">赛事快照地址（可选）</text>
            <text class="setting-hint">默认直接获取公共赛事资料，无需运行电脑或配置服务器</text>
          </view>
          <input
            class="setting-input"
            v-model="snapshotUrl"
            placeholder="https://example.com/snapshot-latest.json"
            @blur="saveSnapshotUrl"
          />
          <view class="setting-actions">
            <text class="setting-actions-hint">{{ snapshotUrlHint }}</text>
            <text v-if="snapshotUrl" class="link" @click="clearSnapshotUrl">清空</text>
          </view>
        </view>

        <text v-if="saveError" class="save-error">{{ saveError }}</text>
      </view>

      <view class="card">
        <text class="section-title">提醒与日历</text>

        <view class="setting-row">
          <view class="setting-main">
            <text class="setting-label">赛前与报名提醒</text>
            <text class="setting-hint">报名开始当天、报名截止前 3 天、开赛前一天，各用系统通知提醒一次。若系统里关闭了「跑迹」的通知权限，提醒会被静默丢弃，需要到系统设置里重新允许。</text>
          </view>
          <switch :checked="reminderEnabled" color="#237B65" @change="onToggleReminder" />
        </view>

        <view class="setting-row">
          <view class="setting-main">
            <text class="setting-label">导出赛历</text>
            <text class="setting-hint">把我收藏和报了名的赛事，连同报名截止日一起导进手机日历</text>
          </view>
          <button class="mini-btn" :disabled="exporting" @click="onExportCalendar">
            {{ exporting ? '导出中' : '导出' }}
          </button>
        </view>

        <text v-if="exportHint" class="setting-actions-hint">{{ exportHint }}</text>
      </view>

      <view class="card">
        <text class="section-title">数据管理</text>

        <view class="setting-row">
          <view class="setting-main">
            <text class="setting-label">全量校准赛事资料</text>
            <text class="setting-hint">重新拉取全部赛事，修正缓存里过期或缺失的报名状态。比赛多时会多花一点时间。</text>
          </view>
          <button class="mini-btn" :disabled="calibrating" @click="onFullSync">
            {{ calibrating ? '校准中' : '校准' }}
          </button>
        </view>

        <view class="setting-row">
          <view class="setting-main">
            <text class="setting-label">成绩管理</text>
            <text class="setting-hint">已删除的成绩会保留一段时间，可以在这里恢复或彻底删除。</text>
          </view>
          <text class="link" @click="goTrash">查看</text>
        </view>

        <text class="setting-actions-hint">{{ syncHint }}</text>
      </view>

      <view class="card">
        <text class="section-title">关于跑迹 RunTrace</text>
        <text class="about-desc">面向马拉松爱好者的本地跑马档案与赛事助手：查赛事、记成绩、管照片与证书、收集电子奖牌。</text>

        <view class="info-row">
          <text class="info-label">应用版本</text>
          <text class="info-value">{{ appVersion }}</text>
        </view>
        <view class="info-row">
          <text class="info-label">数据库版本</text>
          <text class="info-value">V{{ schemaVersion }}</text>
        </view>
        <view class="info-row">
          <text class="info-label">数据存储</text>
          <text class="info-value">本机 SQLite（不上传个人数据）</text>
        </view>
        <view class="info-row">
          <text class="info-label">技术栈</text>
          <text class="info-value">uni-app · Vue 3 · SQLite</text>
        </view>
        <view class="privacy-link" @click="openSupport">
          <text class="privacy-link-text">支持开发者 · GitHub 开源项目</text>
          <text class="privacy-link-arrow">›</text>
        </view>
      </view>

      <view class="card">
        <text class="section-title">隐私说明</text>
        <text class="privacy-line">· 个人资料、完赛成绩、照片、证书与奖牌只保存在本机数据库与本地文件中。</text>
        <text class="privacy-line">· 只有公共赛事资料会从赛事服务同步缓存；同步不读取、不上传任何个人数据。</text>
        <text class="privacy-line">· 本版本没有账号系统、没有云同步，卸载应用会一并删除本机数据。</text>
        <view class="privacy-link" @click="openPrivacy">
          <text class="privacy-link-text">查看完整隐私政策</text>
          <text class="privacy-link-arrow">›</text>
        </view>
      </view>

      <view class="card">
        <text class="section-title">尚未开放</text>
        <view class="pending-row">
          <text class="pending-label">账号注册与登录</text>
          <text class="pending-tag">未开放</text>
        </view>
        <view class="pending-row">
          <text class="pending-label">个人数据云同步</text>
          <text class="pending-tag">未开放</text>
        </view>
        <view class="pending-row">
          <text class="pending-label">照片与证书云备份</text>
          <text class="pending-tag">未开放</text>
        </view>
      </view>

      <view class="footer-space"></view>
    </block>
  </view>
</template>

<script>
import { ensureRepositories, describePageError } from '../../services/running/db-access.js'
import { GUANGDONG_CITIES } from '../../services/events/event-service.js'
import { updatePublicEvents } from '../../services/sync/public-events.js'
import { SNAPSHOT_URL_KEY } from '../../services/sync/snapshot-service.js'
import { SNAPSHOT_DEFAULT_URL } from '../../services/sync/snapshot-api.js'
import { isReminderEnabled, NOTIFY_ENABLED_KEY } from '../../services/notify/reminder-service.js'
import { exportCalendar } from '../../services/calendar/calendar-service.js'
import { formatSyncTime, loadSyncState } from '../../services/sync/sync-state.js'
import manifest from '../../manifest.json'

const CITY_KEY = 'home.city'
const API_BASE_KEY = 'sync.api_base'

export default {
  data() {
    return {
      status: 'loading',
      errorMessage: '',
      saveError: '',
      repositories: null,
      cities: GUANGDONG_CITIES,
      city: '广州',
      apiBase: '',
      snapshotUrl: '',
      reminderEnabled: true,
      exporting: false,
      exportHint: '',
      schemaVersion: 1,
      calibrating: false,
      lastSyncedAt: '',
      syncText: '尚未同步',
      appVersion: manifest.versionName
    }
  },
  computed: {
    cityIndex() {
      const index = this.cities.indexOf(this.city)
      return index >= 0 ? index : 0
    },
    apiBaseHint() {
      return this.apiBase ? '使用自定义服务，不可达时尝试快照' : '无需填写：默认直接使用公共赛事快照'
    },
    syncHint() {
      return this.syncText ? `赛事资料：${this.syncText}` : '赛事资料：尚未同步'
    },
    snapshotUrlHint() {
      return this.snapshotUrl
        ? '点击更新资料时使用此地址'
        : `默认：${SNAPSHOT_DEFAULT_URL}`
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
        const repositories = this.repositories
        const [city, apiBase, snapshotUrl, schemaVersion] = await Promise.all([
          repositories.appSettings.getValue(CITY_KEY),
          repositories.appSettings.getValue(API_BASE_KEY),
          repositories.appSettings.getValue(SNAPSHOT_URL_KEY),
          repositories.events.db.getUserVersion()
        ])
        this.city = (city || '广州').trim()
        this.apiBase = apiBase || ''
        this.snapshotUrl = snapshotUrl || ''
        this.reminderEnabled = await isReminderEnabled(repositories)
        this.schemaVersion = schemaVersion
        const syncState = await loadSyncState(repositories)
        this.lastSyncedAt = syncState.lastSyncedAt
        this.syncText = formatSyncTime(syncState.lastSyncedAt)
        this.status = 'ready'
      } catch (error) {
        this.status = 'error'
        this.errorMessage = describePageError(error, '设置读取失败，请稍后重试')
      }
    },
    async onFullSync() {
      if (this.calibrating) {
        return
      }
      this.calibrating = true
      try {
        const repositories = this.repositories || (await ensureRepositories())
        this.repositories = repositories
        const summary = await updatePublicEvents({ repositories, full: true })
        const syncState = await loadSyncState(repositories)
        this.lastSyncedAt = syncState.lastSyncedAt
        this.syncText = formatSyncTime(syncState.lastSyncedAt)
        uni.showToast({ title: '已重新校准 ' + summary.fetched + ' 场赛事', icon: 'none' })
      } catch (error) {
        uni.showToast({ title: describePageError(error, '校准失败，请检查网络后重试'), icon: 'none' })
      } finally {
        this.calibrating = false
      }
    },
    goTrash() {
      uni.navigateTo({ url: '/pages/running/record-trash' })
    },
    async onCityChange(event) {
      const index = Number(event.detail.value)
      const city = this.cities[index] || '广州'
      this.city = city
      await this.save(CITY_KEY, city)
    },
    async saveApiBase() {
      const value = (this.apiBase || '').trim()
      if (value && !/^https?:\/\//i.test(value)) {
        this.saveError = '同步地址必须以 http:// 或 https:// 开头'
        return
      }
      await this.save(API_BASE_KEY, value)
    },
    async resetApiBase() {
      this.apiBase = ''
      await this.save(API_BASE_KEY, '')
    },
    async saveSnapshotUrl() {
      const value = (this.snapshotUrl || '').trim()
      if (value && !/^https?:\/\//i.test(value)) {
        this.saveError = '快照地址必须以 http:// 或 https:// 开头'
        return
      }
      if (value === (await this.repositories.appSettings.getValue(SNAPSHOT_URL_KEY) || '')) {
        return
      }
      await this.save(SNAPSHOT_URL_KEY, value)
    },
    async clearSnapshotUrl() {
      this.snapshotUrl = ''
      await this.save(SNAPSHOT_URL_KEY, '')
    },
    openPrivacy() {
      uni.navigateTo({ url: '/pages/privacy/privacy' })
    },
    openSupport() {
      uni.navigateTo({ url: '/pages/profile/support' })
    },
    async onToggleReminder(event) {
      const enabled = !!(event && event.detail ? event.detail.value : true)
      this.reminderEnabled = enabled
      await this.save(NOTIFY_ENABLED_KEY, enabled ? '1' : '0')
    },
    async onExportCalendar() {
      if (this.exporting) {
        return
      }
      this.exporting = true
      this.exportHint = ''
      try {
        const result = await exportCalendar({ repositories: this.repositories })
        if (result.eventCount === 0) {
          this.exportHint = '还没有收藏或报名任何赛事，先添加几场再导出'
        } else if (result.mode === 'file') {
          this.exportHint = `已导出 ${result.eventCount} 场：${result.path}`
        } else {
          this.exportHint = `已复制 ${result.eventCount} 场赛历到剪贴板，粘贴到日历应用即可导入`
        }
        uni.showToast({ title: result.eventCount === 0 ? '暂无可导出的赛事' : '赛历已导出', icon: 'none' })
      } catch (error) {
        this.exportHint = describePageError(error, '导出赛历失败')
      } finally {
        this.exporting = false
      }
    },
    async save(key, value) {
      this.saveError = ''
      try {
        if (!value) {
          await this.repositories.appSettings.deleteSetting(key)
        } else {
          await this.repositories.appSettings.setValue(key, value)
        }
        uni.showToast({ title: '设置已保存', icon: 'none' })
      } catch (error) {
        this.saveError = describePageError(error, '设置保存失败')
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
  margin-bottom: 20rpx;
}

.section-title {
  font-size: 28rpx;
  font-weight: 700;
  color: #223F40;
}

.setting-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-top: 22rpx;
  padding-bottom: 20rpx;
  border-bottom: 1rpx solid #F2F6EC;
}

.setting-row.column {
  flex-direction: column;
  align-items: stretch;
}

.setting-main {
  flex: 1;
  display: flex;
  flex-direction: column;
}

.setting-label {
  font-size: 26rpx;
  color: #223F40;
}

.setting-hint {
  margin-top: 6rpx;
  font-size: 20rpx;
  color: #7C8B83;
}

.setting-value {
  font-size: 26rpx;
  color: #237B65;
  padding: 8rpx 16rpx;
  background: #eef4fd;
  border-radius: 14rpx;
}

.setting-input {
  margin-top: 16rpx;
  height: 78rpx;
  padding: 0 20rpx;
  border-radius: 16rpx;
  background: #f7f9fc;
  border: 1rpx solid #e5ecf6;
  font-size: 26rpx;
  color: #223F40;
}

.setting-actions {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-top: 12rpx;
}

.setting-actions-hint {
  font-size: 20rpx;
  color: #7C8B83;
}

.link {
  font-size: 22rpx;
  color: #237B65;
}

.save-error {
  display: block;
  margin-top: 16rpx;
  font-size: 22rpx;
  color: #b42318;
}

.mini-btn {
  margin: 0;
  padding: 0 28rpx;
  height: 62rpx;
  line-height: 62rpx;
  font-size: 24rpx;
  color: #ffffff;
  background: #237B65;
  border-radius: 999rpx;
}

.mini-btn[disabled] {
  opacity: 0.6;
}

.about-desc {
  display: block;
  margin-top: 12rpx;
  font-size: 24rpx;
  color: #4b5563;
  line-height: 1.7;
}

.info-row {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  margin-top: 16rpx;
}

.info-label {
  font-size: 24rpx;
  color: #61736C;
  flex-shrink: 0;
}

.info-value {
  margin-left: 20rpx;
  font-size: 22rpx;
  color: #223F40;
  text-align: right;
}

.privacy-line {
  display: block;
  margin-top: 12rpx;
  font-size: 22rpx;
  color: #4b5563;
  line-height: 1.7;
}

.privacy-link {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-top: 20rpx;
  padding-top: 20rpx;
  border-top: 1rpx solid #eef1f3;
}

.privacy-link-text {
  font-size: 26rpx;
  color: #237B65;
}

.privacy-link-arrow {
  font-size: 30rpx;
  color: #7C8B83;
}

.pending-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-top: 14rpx;
  padding: 16rpx 0;
  border-bottom: 1rpx solid #F2F6EC;
}

.pending-row:last-child {
  border-bottom: none;
}

.pending-label {
  font-size: 24rpx;
  color: #7C8B83;
}

.pending-tag {
  font-size: 20rpx;
  color: #B08A4A;
  background: #fdf3e7;
  border-radius: 999rpx;
  padding: 4rpx 16rpx;
}

.footer-space {
  height: 20rpx;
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

.btn-ghost {
  color: #237B65;
  border-radius: 20rpx;
  font-size: 26rpx;
  background: #ffffff;
  border: 1rpx solid #E0E4D8;
}
</style>
