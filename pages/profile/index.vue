<template>
  <view class="rt-page mine">
    <view class="rt-statusbar" :style="{ height: statusBarHeight + 'px' }"></view>

    <view v-if="status === 'loading'" class="state">
      <text class="state-text">正在整理你的跑迹…</text>
    </view>

    <view v-else-if="status === 'error'" class="state">
      <text class="state-title">个人中心暂时打不开</text>
      <text class="state-sub">{{ errorMessage }}</text>
      <view class="rt-btn rt-btn--light state-btn" @click="reload">重试</view>
    </view>

    <block v-else>
      <view class="rt-pad">
        <view class="intro">
          <text class="rt-eyebrow">A LITTLE ABOUT YOU</text>
          <text class="rt-title rt-serif page-title">我的</text>
        </view>

        <view class="profile">
          <view class="avatar">
            <text class="avatar-text rt-serif">{{ avatarText }}</text>
          </view>
          <view class="profile-main">
            <text class="profile-name">{{ profile.nickname || '跑者' }}</text>
            <text class="profile-sub">{{ profileSub }}</text>
          </view>
          <text class="profile-edit rt-tap" @click="goEdit">编辑</text>
        </view>

        <view class="counts">
          <view class="count" @click="goFavorite">
            <text class="count-num">{{ counts.favorites }}</text>
            <text class="count-label">收藏赛事</text>
          </view>
          <view class="count" @click="goPlans">
            <text class="count-num">{{ counts.plans }}</text>
            <text class="count-label">报名记录</text>
          </view>
          <view class="count" @click="goRunning">
            <text class="count-num">{{ counts.records }}</text>
            <text class="count-label">完赛成绩</text>
          </view>
        </view>

        <view class="menu">
          <view class="menu-row rt-tap" @click="goFavorite">
            <view class="menu-icon"><rt-icon name="bookmark" :size="19" :color="ICON_INK" /></view>
            <text class="menu-label">我的赛事收藏</text>
            <text class="menu-note">查看</text>
            <rt-icon name="chevron-right" :size="15" :color="ICON_ARROW" />
          </view>
          <view class="menu-row rt-tap" @click="goPlans">
            <view class="menu-icon"><rt-icon name="ticket" :size="19" :color="ICON_INK" /></view>
            <text class="menu-label">我的报名与参赛状态</text>
            <text class="menu-note">{{ counts.plans }} 条</text>
            <rt-icon name="chevron-right" :size="15" :color="ICON_ARROW" />
          </view>
          <view class="menu-row rt-tap" @click="goRunning">
            <view class="menu-icon"><rt-icon name="footprints" :size="19" :color="ICON_INK" /></view>
            <text class="menu-label">我的跑马档案</text>
            <text class="menu-note">{{ counts.records }} 场完赛</text>
            <rt-icon name="chevron-right" :size="15" :color="ICON_ARROW" />
          </view>
          <view class="menu-row rt-tap" @click="goMap">
            <view class="menu-icon"><rt-icon name="map" :size="19" :color="ICON_INK" /></view>
            <text class="menu-label">跑马地图</text>
            <text class="menu-note">{{ counts.cities }} 座城市</text>
            <rt-icon name="chevron-right" :size="15" :color="ICON_ARROW" />
          </view>
          <view class="menu-row rt-tap" @click="goMedals">
            <view class="menu-icon"><rt-icon name="medal" :size="19" :color="ICON_INK" /></view>
            <text class="menu-label">我的奖牌墙</text>
            <text class="menu-note">{{ counts.medals }} 枚</text>
            <rt-icon name="chevron-right" :size="15" :color="ICON_ARROW" />
          </view>
          <view class="menu-row rt-tap" @click="goAlbums">
            <view class="menu-icon"><rt-icon name="images" :size="19" :color="ICON_INK" /></view>
            <text class="menu-label">我的赛事相册</text>
            <text class="menu-note">{{ counts.albums }} 本</text>
            <rt-icon name="chevron-right" :size="15" :color="ICON_ARROW" />
          </view>
        </view>

        <text class="group-title">数据与应用</text>

        <view class="menu menu--group">
          <view class="menu-row rt-tap" @click="goTrash">
            <view class="menu-icon"><rt-icon name="archive" :size="19" :color="ICON_INK" /></view>
            <text class="menu-label">成绩管理</text>
            <text class="menu-note">含已删除成绩</text>
            <rt-icon name="chevron-right" :size="15" :color="ICON_ARROW" />
          </view>
          <view class="menu-row rt-tap" @click="goBackup">
            <view class="menu-icon"><rt-icon name="archive" :size="19" :color="ICON_INK" /></view>
            <text class="menu-label">备份与恢复</text>
            <text class="menu-note">含照片与证书</text>
            <rt-icon name="chevron-right" :size="15" :color="ICON_ARROW" />
          </view>
          <view class="menu-row rt-tap" @click="goAbout">
            <view class="menu-icon"><rt-icon name="sliders" :size="19" :color="ICON_INK" /></view>
            <text class="menu-label">应用设置</text>
            <rt-icon name="chevron-right" :size="15" :color="ICON_ARROW" />
          </view>
          <view class="menu-row rt-tap" @click="goAbout">
            <view class="menu-icon"><rt-icon name="info" :size="19" :color="ICON_INK" /></view>
            <text class="menu-label">关于跑迹</text>
            <text class="menu-note">v{{ appVersion }}</text>
            <rt-icon name="chevron-right" :size="15" :color="ICON_ARROW" />
          </view>
        </view>

        <text class="footnote">个人资料、成绩与照片保存在本机。</text>
        <text class="footnote footnote--second">跑过的路，留给自己慢慢回看。</text>
        <text class="sync-note">{{ syncText }}</text>
      </view>
    </block>
  </view>
</template>

<script>
import { ensureRepositories, describePageError } from '../../services/running/db-access.js'
import { loadProfile } from '../../services/running/profile-service.js'
import { countFavoriteEvents, countPlanEvents } from '../../services/profile/event-list-service.js'
import { formatSyncTime, loadSyncState } from '../../services/sync/sync-state.js'
import RtIcon from '../../components/RtIcon.vue'
import { ICON_INK, ICON_ACCENT, ICON_ARROW } from '../../utils/icons.js'
import loadGuard from '../../mixins/load-guard.js'
import manifest from '../../manifest.json'

export default {
  components: { RtIcon },
  mixins: [loadGuard],
  data() {
    return {
      status: 'loading',
      errorMessage: '',
      repositories: null,
      profile: { nickname: '跑者', running_years: 0, bio: '' },
      counts: { favorites: 0, plans: 0, records: 0, cities: 0, medals: 0, albums: 0 },
      schemaVersion: 1,
      lastSyncedAt: null,
      appVersion: manifest.versionName,
      ICON_INK,
      ICON_ACCENT,
      ICON_ARROW
    }
  },
  computed: {
    profileSub() {
      const bio = typeof this.profile.bio === 'string' ? this.profile.bio.trim() : ''
      if (bio) {
        return bio
      }
      const nickname = typeof this.profile.nickname === 'string' ? this.profile.nickname.trim() : ''
      return nickname ? '故事，从第一场开始。' : '留下名字，也留下第一场故事。'
    },
    avatarText() {
      const name = (this.profile.nickname || '跑者').trim()
      return name.slice(0, 1)
    },
    runningYearsText() {
      const years = Number(this.profile.running_years) || 0
      return years > 0 ? `跑龄 ${years} 年` : '跑龄未填写'
    },
    backupNote() {
      return '含照片与证书'
    },
    syncText() {
      return this.lastSyncedAt ? `上次同步 ${formatSyncTime(this.lastSyncedAt)}` : '尚未同步'
    }
  },
  onLoad() {
    const systemInfo = uni.getSystemInfoSync()
    this.statusBarHeight = systemInfo.statusBarHeight || 20
  },
  onShow() {
    this.reload()
  },
  methods: {
    async reload() {
      // 第十七阶段：onShow 与返回刷新会重复执行这 9 项统计，用令牌丢弃过期结果
      const token = this.beginLoad()
      this.status = 'loading'
      this.errorMessage = ''
      try {
        if (!this.repositories) {
          this.repositories = await ensureRepositories()
        }
        const repositories = this.repositories
        const [profile, favorites, plans, records, cities, medals, albums, syncState, schemaVersion] = await Promise.all([
          loadProfile(repositories.userProfile),
          countFavoriteEvents(repositories),
          countPlanEvents(repositories),
          repositories.raceRecords.countRuns(),
          repositories.raceRecords.countCities(),
          repositories.medals.count(),
          repositories.albums.count(),
          loadSyncState(repositories),
          repositories.events.db.getUserVersion()
        ])
        if (!this.isLoadCurrent(token)) {
          return
        }
        this.profile = profile
        this.counts = { favorites, plans, records, cities, medals, albums }
        this.lastSyncedAt = syncState.lastSyncedAt
        this.schemaVersion = schemaVersion
        this.status = 'ready'
      } catch (error) {
        if (!this.isLoadCurrent(token)) {
          return
        }
        this.status = 'error'
        this.errorMessage = describePageError(error, '个人中心加载失败，请稍后重试')
      }
    },
    goEdit() {
      uni.navigateTo({ url: '/pages/profile/edit' })
    },
    goFavorite() {
      uni.navigateTo({ url: '/pages/events/favorites' })
    },
    goPlans() {
      uni.navigateTo({ url: '/pages/events/plans' })
    },
    goRunning() {
      uni.switchTab({ url: '/pages/running/index' })
    },
    goMap() {
      uni.navigateTo({ url: '/pages/running/map' })
    },
    goMedals() {
      uni.navigateTo({ url: '/pages/running/medals' })
    },
    goAlbums() {
      uni.navigateTo({ url: '/pages/running/albums' })
    },
    goTrash() {
      uni.navigateTo({ url: '/pages/running/record-trash' })
    },
    goBackup() {
      uni.navigateTo({ url: '/pages/profile/backup' })
    },
    goAbout() {
      uni.navigateTo({ url: '/pages/profile/about' })
    }
  }
}
</script>
<style scoped>
.mine {
  min-height: 100vh;
}
.state {
  padding: 220rpx 60rpx 0;
  display: flex;
  flex-direction: column;
  align-items: center;
}
.state-title {
  font-size: 32rpx;
  font-weight: 600;
  color: #223F40;
}
.state-text {
  font-size: 26rpx;
  color: #61736C;
}
.state-sub {
  margin-top: 14rpx;
  font-size: 24rpx;
  line-height: 1.7;
  color: #61736C;
  text-align: center;
}
.state-btn {
  margin-top: 32rpx;
}

.intro {
  padding-top: 26rpx;
}
.page-title {
  display: block;
  margin-top: 10rpx;
  font-size: 62rpx;
}

.profile {
  display: flex;
  align-items: center;
  margin-top: 40rpx;
}
.avatar {
  width: 132rpx;
  height: 132rpx;
  border-radius: 50%;
  background: #223F40;
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}
.avatar-text {
  font-size: 52rpx;
  color: #FFFEF9;
  letter-spacing: 2rpx;
}
.profile-main {
  flex: 1;
  min-width: 0;
  margin-left: 28rpx;
  display: flex;
  flex-direction: column;
}
.profile-name {
  font-size: 36rpx;
  font-weight: 700;
  color: #223F40;
  line-height: 1.3;
}
.profile-sub {
  margin-top: 8rpx;
  font-size: 24rpx;
  line-height: 1.6;
  color: #61736C;
}
.profile-edit {
  font-size: 24rpx;
  color: #61736C;
  padding: 12rpx 0 12rpx 20rpx;
}

.counts {
  display: flex;
  margin-top: 44rpx;
}
.count {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: flex-start;
}
.count-num {
  font-size: 56rpx;
  font-weight: 500;
  line-height: 1.1;
  color: #223F40;
  font-variant-numeric: tabular-nums;
}
.count-label {
  margin-top: 8rpx;
  font-size: 23rpx;
  color: #61736C;
}

.menu {
  margin-top: 44rpx;
  border-top: 1px solid #E0E4D8;
}
.menu--group {
  margin-top: 16rpx;
  border-top: none;
}
.menu-row {
  display: flex;
  align-items: center;
  height: 104rpx;
  border-bottom: 1px solid #E0E4D8;
}
.menu-icon {
  width: 52rpx;
  display: flex;
  align-items: center;
  justify-content: flex-start;
}
.menu-label {
  flex: 1;
  min-width: 0;
  font-size: 27rpx;
  color: #223F40;
}
.menu-note {
  font-size: 22rpx;
  color: #8C9A92;
  margin-right: 8rpx;
}
.group-title {
  display: block;
  margin-top: 48rpx;
  font-size: 23rpx;
  font-weight: 600;
  letter-spacing: 1rpx;
  color: #237B65;
}

.footnote {
  display: block;
  margin-top: 44rpx;
  font-size: 22rpx;
  line-height: 1.8;
  color: #8C9A92;
}
.footnote--second {
  margin-top: 0;
}
.sync-note {
  display: block;
  margin-top: 10rpx;
  font-size: 20rpx;
  color: #A6B1AA;
}
</style>
