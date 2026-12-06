<template>
  <view class="page">
    <view v-if="status === 'loading'" class="state">
      <text class="state-title">正在读取本地数据…</text>
    </view>

    <view v-else-if="status === 'error'" class="state">
      <text class="state-title">读取失败</text>
      <text class="state-message error">{{ errorMessage }}</text>
      <button class="btn-ghost state-btn" @click="reload()">重试</button>
    </view>

    <block v-else>
      <view class="card">
        <text class="section-title">本地数据库</text>
        <view class="info-row">
          <text class="info-label">数据库文件</text>
          <text class="info-value">{{ databasePath }}</text>
        </view>
        <view class="info-row">
          <text class="info-label">结构版本</text>
          <text class="info-value">V{{ schemaVersion }}</text>
        </view>
        <view class="info-row">
          <text class="info-label">最后同步赛事</text>
          <text class="info-value">{{ syncText }}</text>
        </view>
      </view>

      <view class="card">
        <text class="section-title">数据概况</text>
        <view class="count-grid">
          <view class="count-cell">
            <text class="count-value">{{ counts.events }}</text>
            <text class="count-label">赛事</text>
          </view>
          <view class="count-cell">
            <text class="count-value">{{ counts.records }}</text>
            <text class="count-label">完赛成绩</text>
          </view>
          <view class="count-cell">
            <text class="count-value">{{ counts.favorites }}</text>
            <text class="count-label">收藏</text>
          </view>
          <view class="count-cell">
            <text class="count-value">{{ counts.relations }}</text>
            <text class="count-label">参赛关系</text>
          </view>
          <view class="count-cell">
            <text class="count-value">{{ counts.photos }}</text>
            <text class="count-label">照片</text>
          </view>
          <view class="count-cell">
            <text class="count-value">{{ counts.certificates }}</text>
            <text class="count-label">证书</text>
          </view>
          <view class="count-cell">
            <text class="count-value">{{ counts.medals }}</text>
            <text class="count-label">奖牌</text>
          </view>
          <view class="count-cell">
            <text class="count-value">{{ counts.albums }}</text>
            <text class="count-label">相册</text>
          </view>
        </view>
      </view>

      <view class="card">
        <text class="section-title">数据完整性自检</text>
        <text class="section-hint">检查外键一致性与数据库完整性，只读，不会修改任何数据。</text>
        <button class="btn-primary check-btn" :disabled="checking" @click="runCheck">
          {{ checking ? '正在检查…' : '开始检查' }}
        </button>
        <view v-if="checkResult" class="check-result" :class="{ bad: !checkResult.ok }">
          <text class="check-line">{{ checkResult.ok ? '检查通过' : '发现问题' }}</text>
          <text class="check-detail">外键违规：{{ checkResult.foreignKeyIssues }} 条</text>
          <text class="check-detail">完整性：{{ checkResult.integrity }}</text>
        </view>
      </view>

      <view class="card">
        <text class="section-title">完整备份</text>
        <text class="section-hint">
          备份会把个人资料、完赛成绩与修改历史、收藏与参赛状态、奖牌与真实奖牌照片、赛事相册照片、完赛证书打包成一个文件，保存在本机。
        </text>
        <view class="info-row">
          <text class="info-label">上次备份时间</text>
          <text class="info-value">{{ lastBackupText }}</text>
        </view>
        <view class="info-row">
          <text class="info-label">备份文件数</text>
          <text class="info-value">{{ archives.length }} 个</text>
        </view>

        <button class="btn-primary action-btn" :disabled="backingUp" @click="runBackup">
          {{ backingUp ? '正在备份…' : '创建完整备份' }}
        </button>

        <view v-if="backupResult" class="result-box">
          <text class="result-title">备份完成</text>
          <text class="result-line">{{ backupResult.fileName }}</text>
          <text class="result-line">大小：{{ formatSize(backupResult.size) }}</text>
          <text class="result-line">记录 {{ backupResult.manifest.counts.records }} 条 · 照片 {{ backupResult.manifest.counts.photos }} 张 · 奖牌 {{ backupResult.manifest.counts.medals }} 枚 · 证书 {{ backupResult.manifest.counts.certificates }} 份</text>
          <button class="btn-ghost action-btn" @click="exportBackup">导出备份文件</button>
        </view>

        <view v-if="backupError" class="result-box bad">
          <text class="result-title">备份失败</text>
          <text class="result-line">{{ backupError }}</text>
        </view>

        <text class="pending-note">
          备份文件保存在应用私有目录内；「导出备份文件」会调用系统分享，可保存到网盘或传给新手机。个人数据不会上传到任何服务器。
        </text>
      </view>

      <view class="card">
        <text class="section-title">从备份恢复</text>
        <text class="section-hint">恢复会用备份中的个人数据替换当前个人数据，操作前会自动保留当前数据库副本。</text>

        <button class="btn-ghost action-btn" :disabled="restoring" @click="refreshArchives">
          {{ restoring ? '处理中…' : '刷新备份文件列表' }}
        </button>

        <view v-if="!archives.length" class="empty-row">
          <text class="empty-text">本机还没有备份文件，请先创建一个完整备份。</text>
        </view>
        <view
          v-for="item in archives"
          :key="item.path"
          class="archive-row"
          :class="{ active: selected && selected.path === item.path }"
          @click="selectArchive(item)"
        >
          <view class="archive-main">
            <text class="archive-name">{{ item.fileName }}</text>
            <text class="archive-meta">{{ formatSize(item.size) }} · {{ formatTime(item.createdAt) }}</text>
          </view>
          <text class="archive-action">{{ selected && selected.path === item.path ? '已选择' : '选择' }}</text>
        </view>

        <view v-if="selected" class="inspect-box" :class="{ bad: inspectError }">
          <text class="result-title">{{ inspectError ? '这份备份不可用' : inspectInfo ? '备份信息' : '正在读取备份信息…' }}</text>
          <text v-if="inspectError" class="result-line">{{ inspectError }}</text>
          <block v-else-if="inspectInfo">
            <text class="result-line">备份时间：{{ formatTime(inspectInfo.manifest.backup_created_at) }}</text>
            <text class="result-line">App 版本：{{ inspectInfo.manifest.app_version }} · 数据库版本：V{{ inspectInfo.manifest.database_version }}</text>
            <text class="result-line">
              成绩 {{ inspectInfo.manifest.counts.records }} · 奖牌 {{ inspectInfo.manifest.counts.medals }} · 相册 {{ inspectInfo.manifest.counts.albums }} · 照片 {{ inspectInfo.manifest.counts.photos }} · 证书 {{ inspectInfo.manifest.counts.certificates }}
            </text>
            <text class="result-line">文件 {{ inspectInfo.manifest.files.length }} 个，校验值全部匹配</text>
            <text class="risk-note">
              恢复会覆盖当前个人数据（成绩、照片、证书、奖牌）。当前数据库会先留底，恢复失败会保留原数据。确认继续？
            </text>
            <button class="btn-danger action-btn" :disabled="restoring" @click="confirmRestore">
              {{ restoring ? '正在恢复…' : '确认恢复这份备份' }}
            </button>
          </block>
        </view>

        <view v-if="restoreResult" class="result-box">
          <text class="result-title">恢复完成</text>
          <text class="result-line">{{ restoreResult }}</text>
        </view>
        <view v-if="restoreError" class="result-box bad">
          <text class="result-title">恢复失败</text>
          <text class="result-line">{{ restoreError }}</text>
        </view>
      </view>

      <view class="footer-space"></view>
    </block>
  </view>
</template>

<script>
import { ensureRepositories, describePageError } from '../../services/running/db-access.js'
import { countFavoriteEvents } from '../../services/profile/event-list-service.js'
import { formatSyncTime, loadSyncState } from '../../services/sync/sync-state.js'
import {
  createFullBackup,
  inspectArchive
} from '../../services/backup/backup-service.js'
import { listBackupArchives, restoreFullBackup } from '../../services/backup/restore-service.js'
import { closeAppDatabase, startDatabase } from '../../db/app-bootstrap.js'

const LAST_BACKUP_KEY = 'backup.last_created_at'

function describeBackupError(error, fallback) {
  if (error && typeof error.message === 'string' && error.message.trim()) {
    return error.message
  }
  return fallback
}

export default {
  data() {
    return {
      status: 'loading',
      errorMessage: '',
      repositories: null,
      databasePath: '',
      schemaVersion: 1,
      lastSyncedAt: null,
      counts: {
        events: 0,
        records: 0,
        favorites: 0,
        relations: 0,
        photos: 0,
        certificates: 0,
        medals: 0,
        albums: 0
      },
      checking: false,
      checkResult: null,
      lastBackupAt: '',
      archives: [],
      selected: null,
      inspectInfo: null,
      inspectError: '',
      backingUp: false,
      backupResult: null,
      backupError: '',
      restoring: false,
      restoreResult: '',
      restoreError: ''
    }
  },
  computed: {
    syncText() {
      return this.lastSyncedAt ? formatSyncTime(this.lastSyncedAt) : '尚未同步'
    },
    lastBackupText() {
      return this.lastBackupAt ? this.formatTime(this.lastBackupAt) : '还没有备份过'
    }
  },
  onShow() {
    this.reload()
  },
  methods: {
    formatSize(size) {
      const value = Number(size) || 0
      if (value >= 1024 * 1024) {
        return `${(value / (1024 * 1024)).toFixed(2)} MB`
      }
      if (value >= 1024) {
        return `${(value / 1024).toFixed(1)} KB`
      }
      return `${value} B`
    },
    formatTime(value) {
      if (!value) {
        return '—'
      }
      const date = new Date(value)
      if (Number.isNaN(date.getTime())) {
        return String(value)
      }
      const pad = (n) => String(n).padStart(2, '0')
      return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
    },
    async reload() {
      this.status = 'loading'
      this.errorMessage = ''
      try {
        if (!this.repositories) {
          this.repositories = await ensureRepositories()
        }
        const repositories = this.repositories
        const db = repositories.events.db
        const [events, records, favorites, relations, photos, certificates, medals, albums, syncState, schemaVersion] =
          await Promise.all([
            repositories.events.count({}),
            repositories.raceRecords.countRuns(),
            countFavoriteEvents(repositories),
            repositories.userEvents.count({}),
            repositories.photos.count({}),
            repositories.certificates.count({}),
            repositories.medals.count({}),
            repositories.albums.count({}),
            loadSyncState(repositories),
            db.getUserVersion()
          ])
        this.counts = { events, records, favorites, relations, photos, certificates, medals, albums }
        this.lastSyncedAt = syncState.lastSyncedAt
        this.schemaVersion = schemaVersion
        this.databasePath = db.path || 'runtrace.db'
        this.lastBackupAt = (await repositories.appSettings.getValue(LAST_BACKUP_KEY)) || ''
        this.status = 'ready'
        await this.refreshArchives()
      } catch (error) {
        this.status = 'error'
        this.errorMessage = describePageError(error, '本地数据读取失败，请稍后重试')
      }
    },
    async runCheck() {
      if (this.checking) {
        return
      }
      this.checking = true
      this.checkResult = null
      try {
        const db = this.repositories.events.db
        const violations = await db.foreignKeyCheck()
        const integrity = await db.quickCheck()
        this.checkResult = {
          ok: violations.length === 0 && integrity === 'ok',
          foreignKeyIssues: violations.length,
          integrity
        }
      } catch (error) {
        this.checkResult = {
          ok: false,
          foreignKeyIssues: -1,
          integrity: describePageError(error, '检查失败')
        }
      } finally {
        this.checking = false
      }
    },
    async refreshArchives() {
      if (!this.repositories) {
        return
      }
      try {
        const fileManager = this.repositories.medals.fileManager
        this.archives = await listBackupArchives({ fileManager })
      } catch (error) {
        this.archives = []
        this.backupError = describeBackupError(error, '读取备份列表失败')
      }
    },
    async runBackup() {
      if (this.backingUp) {
        return
      }
      this.backingUp = true
      this.backupError = ''
      this.backupResult = null
      try {
        const repositories = this.repositories
        const result = await createFullBackup({
          repositories,
          db: repositories.events.db,
          config: repositories.events.db.config
        })
        this.backupResult = result
        this.lastBackupAt = result.manifest.backup_created_at
        await repositories.appSettings.setValue(LAST_BACKUP_KEY, this.lastBackupAt)
        await this.refreshArchives()
        uni.showToast({ title: '备份完成', icon: 'success' })
      } catch (error) {
        this.backupError = describeBackupError(error, '创建备份失败，请稍后重试')
      } finally {
        this.backingUp = false
      }
    },
    exportBackup() {
      const result = this.backupResult
      if (!result || !result.path) {
        return
      }
      // #ifdef APP-PLUS
      try {
        plus.share.sendWithSystem(
          { type: 'file', filePaths: [result.path], content: '跑迹备份文件' },
          () => {},
          (error) => {
            uni.showToast({ title: `分享失败：${error && error.message ? error.message : '未知错误'}`, icon: 'none' })
          }
        )
        return
      } catch (error) {
        // 继续走下面的提示分支
      }
      // #endif
      uni.showModal({
        title: '备份文件位置',
        content: `备份文件保存在应用私有目录：${result.path}。当前环境不支持系统分享，可在文件管理中查看。`,
        showCancel: false
      })
    },
    async selectArchive(item) {
      this.selected = item
      this.inspectInfo = null
      this.inspectError = ''
      this.restoreResult = ''
      this.restoreError = ''
      try {
        const fileManager = this.repositories.medals.fileManager
        const inspection = await inspectArchive({ fileManager, path: item.path })
        if (!inspection.ok) {
          this.inspectError = `备份文件校验未通过：${inspection.problems.slice(0, 3).join('；')}`
          return
        }
        this.inspectInfo = inspection
      } catch (error) {
        this.inspectError = describeBackupError(error, '读取备份信息失败')
      }
    },
    confirmRestore() {
      const info = this.inspectInfo
      if (!info || this.restoring) {
        return
      }
      uni.showModal({
        title: '恢复个人数据',
        content: `将用 ${this.formatTime(info.manifest.backup_created_at)} 的备份替换当前个人数据。当前数据库会先留底，恢复失败会保留原数据。确定继续吗？`,
        confirmText: '确认恢复',
        confirmColor: '#b42318',
        success: (res) => {
          if (res.confirm) {
            this.runRestore()
          }
        }
      })
    },
    async runRestore() {
      if (this.restoring) {
        return
      }
      this.restoring = true
      this.restoreResult = ''
      this.restoreError = ''
      const archivePath = this.selected.path
      try {
        const repositories = this.repositories
        const result = await restoreFullBackup({
          repositories,
          db: repositories.events.db,
          config: repositories.events.db.config,
          archivePath
        })
        // 恢复后旧的数据库连接已关闭，必须重新初始化整个启动器
        await closeAppDatabase()
        await startDatabase()
        this.repositories = null
        this.restoreResult = `已恢复 ${result.manifest.counts.records} 条成绩、${result.manifest.counts.medals} 枚奖牌、${result.manifest.counts.albums} 个相册、${result.manifest.counts.certificates} 份证书`
        uni.showToast({ title: '恢复完成', icon: 'success' })
        setTimeout(() => {
          this.reload()
        }, 600)
      } catch (error) {
        this.restoreError = describeBackupError(error, '恢复失败，当前数据未受影响')
      } finally {
        this.restoring = false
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

.section-hint {
  display: block;
  margin-top: 10rpx;
  font-size: 22rpx;
  color: #7C8B83;
  line-height: 1.6;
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
  word-break: break-all;
}

.count-grid {
  display: flex;
  flex-wrap: wrap;
  margin-top: 16rpx;
}

.count-cell {
  width: 25%;
  padding: 14rpx 0;
  display: flex;
  flex-direction: column;
  align-items: center;
}

.count-value {
  font-size: 34rpx;
  font-weight: 700;
  color: #237B65;
}

.count-label {
  margin-top: 4rpx;
  font-size: 20rpx;
  color: #61736C;
}

.check-btn {
  margin-top: 20rpx;
  font-size: 26rpx;
}

.check-result {
  margin-top: 18rpx;
  padding: 18rpx 20rpx;
  border-radius: 18rpx;
  background: #eaf7f0;
}

.check-result.bad {
  background: #fdecea;
}

.check-line {
  font-size: 26rpx;
  font-weight: 600;
  color: #237B65;
}

.check-result.bad .check-line {
  color: #b42318;
}

.check-detail {
  display: block;
  margin-top: 8rpx;
  font-size: 22rpx;
  color: #4b5563;
}

.pending-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-top: 18rpx;
  padding: 20rpx 0;
  border-bottom: 1rpx solid #F2F6EC;
}

.pending-label {
  font-size: 26rpx;
  color: #7C8B83;
}

.pending-tag {
  font-size: 20rpx;
  color: #B08A4A;
  background: #fdf3e7;
  border-radius: 999rpx;
  padding: 4rpx 16rpx;
}

.pending-note {
  display: block;
  margin-top: 16rpx;
  font-size: 20rpx;
  color: #7C8B83;
  line-height: 1.7;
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

.btn-danger {
  color: #ffffff;
  border-radius: 20rpx;
  font-size: 26rpx;
  background: linear-gradient(135deg, #d94a3d, #b42318);
}

.action-btn {
  margin-top: 20rpx;
  font-size: 26rpx;
}

.result-box {
  margin-top: 18rpx;
  padding: 18rpx 20rpx;
  border-radius: 18rpx;
  background: #eaf7f0;
}

.result-box.bad {
  background: #fdecea;
}

.result-title {
  display: block;
  font-size: 26rpx;
  font-weight: 600;
  color: #223F40;
}

.result-box.bad .result-title {
  color: #b42318;
}

.result-line {
  display: block;
  margin-top: 8rpx;
  font-size: 22rpx;
  color: #4b5563;
  line-height: 1.6;
  word-break: break-all;
}

.risk-note {
  display: block;
  margin-top: 14rpx;
  padding: 14rpx 16rpx;
  border-radius: 14rpx;
  background: #fdf3e7;
  font-size: 22rpx;
  color: #b45309;
  line-height: 1.6;
}

.empty-row {
  margin-top: 18rpx;
  padding: 20rpx 0;
}

.empty-text {
  font-size: 22rpx;
  color: #7C8B83;
  line-height: 1.6;
}

.archive-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-top: 16rpx;
  padding: 20rpx 22rpx;
  border-radius: 18rpx;
  background: #f6f9fd;
  border: 1rpx solid #e6eef9;
}

.archive-row.active {
  background: #eef5ff;
  border-color: #9dc0f0;
}

.archive-main {
  flex: 1;
  display: flex;
  flex-direction: column;
}

.archive-name {
  font-size: 24rpx;
  color: #223F40;
  word-break: break-all;
}

.archive-meta {
  margin-top: 6rpx;
  font-size: 20rpx;
  color: #61736C;
}

.archive-action {
  margin-left: 16rpx;
  font-size: 22rpx;
  color: #237B65;
}

.inspect-box {
  margin-top: 18rpx;
  padding: 18rpx 20rpx;
  border-radius: 18rpx;
  background: #f6f9fd;
}

.inspect-box.bad {
  background: #fdecea;
}

.inspect-box.bad .result-title {
  color: #b42318;
}
</style>
