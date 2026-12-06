<template>
  <view class="rt-page archive">
    <view class="rt-statusbar" :style="{ height: statusBarHeight + 'px' }"></view>

    <view v-if="status === 'loading'" class="state">
      <text class="state-text">正在翻开你的跑迹…</text>
    </view>

    <view v-else-if="status === 'error'" class="state">
      <text class="state-title">跑迹暂时打不开</text>
      <text class="state-sub">{{ errorMessage }}</text>
      <view class="rt-btn rt-btn--light state-btn" @click="reload">重试</view>
    </view>

    <block v-else>
      <view class="rt-pad">
        <!-- 页头 -->
        <view class="head">
          <text class="brand-name">跑迹</text>
          <view class="add-btn rt-tap" @click="goAdd">
            <rt-icon name="plus" :size="16" :color="ICON_INK" />
            <text class="add-btn-text">添加成绩</text>
          </view>
        </view>

        <!-- 情绪标题 -->
        <view class="intro">
          <text class="rt-eyebrow">每一场，都是故事的一页</text>
          <text class="rt-title rt-serif intro-title">把奔跑，</text>
          <text class="rt-title rt-serif intro-title">留成故事。</text>
          <text class="intro-sub">{{ introLine }}</text>
        </view>

        <!-- 统计 -->
        <view class="stats">
          <view class="stat">
            <view class="stat-line">
              <text class="stat-num">{{ stats.totalRuns }}</text>
              <text class="stat-unit">场</text>
            </view>
            <text class="stat-label">累计完赛</text>
          </view>
          <view class="stat">
            <view class="stat-line">
              <text class="stat-num">{{ stats.totalDistance }}</text>
              <text class="stat-unit">km</text>
            </view>
            <text class="stat-label">跑过的距离</text>
          </view>
          <view class="stat">
            <view class="stat-line">
              <text class="stat-num">{{ stats.cityCount }}</text>
              <text class="stat-unit">座</text>
            </view>
            <text class="stat-label">抵达的城市</text>
          </view>
        </view>

        <!-- 切换 -->
        <view class="tabs">
          <view
            v-for="tab in tabs"
            :key="tab.key"
            class="tab rt-tap"
            :class="{ active: activeTab === tab.key }"
            @click="activeTab = tab.key"
          >
            <text class="tab-text" :class="{ active: activeTab === tab.key }">{{ tab.label }}</text>
            <view v-if="activeTab === tab.key" class="tab-line"></view>
          </view>
        </view>

        <!-- 完赛记录 -->
        <block v-if="activeTab === 'records'">
          <view v-if="!currentGroup" class="empty-block">
            <text class="empty-title">第一段跑迹，等你写下</text>
            <text class="empty-sub">添加第一场完赛成绩，这里会长出你的第一座城市。</text>
            <view class="rt-btn rt-btn--light empty-btn" @click="goAdd">添加完赛成绩</view>
          </view>

          <block v-else>
            <view class="year-head">
              <text class="year">{{ currentGroup.year }}</text>
              <text class="year-note">{{ yearNote }}</text>
            </view>

            <view v-for="card in decoratedRecords" :key="card.id" class="chapter-card">
              <!-- 封面 -->
              <view class="cover rt-tap" @click="toggleExpand(card.id)">
                <view class="cover-art">
                  <view class="cover-arc cover-arc-1"></view>
                  <view class="cover-arc cover-arc-2"></view>
                </view>
                <view class="cover-top">
                  <text class="cover-kicker">城市足迹 / CITY CHAPTER</text>
                  <view class="chapter-no">
                    <text class="chapter-no-text">{{ card.chapter }}</text>
                    <view class="chapter-no-line"></view>
                  </view>
                </view>
                <text class="cover-city rt-serif">{{ card.city }}</text>
                <text class="cover-pinyin">{{ card.pinyin }}</text>
                <view class="cover-bottom">
                  <text class="cover-date">{{ card.dateText }}</text>
                  <view class="cover-badge">
                    <text class="cover-badge-text">已抵达 · FINISHED</text>
                  </view>
                </view>
              </view>

              <!-- 数据 -->
              <view class="card-body">
                <view class="card-meta-row">
                  <text class="card-meta">{{ card.projectText }} · {{ card.distanceText }} km</text>
                  <view v-if="card.pbLabel" class="pb-badge">
                    <rt-icon name="medal" :size="12" :color="ICON_GOLD" />
                    <text class="pb-text">{{ card.pbLabel }}</text>
                  </view>
                </view>
                <text class="card-time rt-num">{{ card.timeText }}</text>
                <text class="card-event">{{ card.eventName }}</text>
                <text class="card-location">{{ card.location }}</text>

                <view class="card-dash"></view>
                <text v-if="card.memory" class="card-memory">{{ card.memory }}</text>
                <text v-else class="card-memory card-memory--empty">给这场奔跑，留下一句话。</text>

                <view class="card-actions">
                  <view class="memory-btn rt-tap" @click="startEditMemory(card.record)">
                    <rt-icon name="pencil" :size="15" :color="ICON_ACCENT" />
                    <text class="memory-btn-text">{{ card.memory ? '修改回忆' : '写点回忆' }}</text>
                  </view>
                  <view class="open-btn rt-tap" @click="toggleExpand(card.id)">
                    <text class="open-btn-text">{{ card.expanded ? '收起这一场' : '翻开这一场' }}</text>
                    <rt-icon name="arrow-up-right" :size="14" :color="ICON_INK" />
                  </view>
                </view>
              </view>

              <!-- 展开：这一场的成绩 -->
              <view v-if="card.expanded" class="detail-block">
                <view class="detail-head">
                  <text class="detail-title">这一场的成绩</text>
                  <text class="detail-close rt-tap" @click="toggleExpand(card.id)">收起</text>
                </view>
                <view v-for="row in card.detailRows" :key="row.label" class="detail-row">
                  <text class="detail-label">{{ row.label }}</text>
                  <text class="detail-value rt-num">{{ row.value }}</text>
                </view>
                <text class="detail-note">配速由完赛用时与比赛距离计算。</text>
              </view>

              <!-- 照片入口 -->
              <view class="photo-block rt-tap" @click="onPhotoTap(card)">
                <block v-if="card.photo && card.photo.coverPath && !brokenImages[card.id]">
                  <image class="photo-thumb" :src="card.photo.coverPath" mode="aspectFill" @error="brokenImages[card.id] = true" />
                  <view class="photo-text">
                    <text class="photo-title">这一页的照片</text>
                    <text class="photo-sub">{{ card.photo.photoCount }} 张 · 点开看看或再添一张</text>
                  </view>
                  <rt-icon name="arrow-up-right" :size="16" :color="ICON_ACCENT" />
                </block>
                <block v-else>
                  <view class="photo-icon">
                    <rt-icon name="camera" :size="19" :color="ICON_ACCENT" />
                  </view>
                  <view class="photo-text">
                    <text class="photo-title">给这一页，添一张照片</text>
                    <text class="photo-sub">一张冲线照，或一段沿途风景</text>
                  </view>
                  <rt-icon name="plus" :size="19" :color="ICON_ACCENT" />
                </block>
              </view>
            </view>

            <view class="next-line">
              <view class="next-rule"></view>
              <text class="next-text">下一页，等下一次出发</text>
              <view class="next-rule"></view>
            </view>
          </block>

          <view class="foot-links">
            <view class="foot-link rt-tap" @click="goList">
              <text class="foot-link-text">全部成绩</text>
              <rt-icon name="arrow-up-right" :size="13" :color="ICON_MUTED" />
            </view>
            <view class="foot-link rt-tap" @click="yearSheet = true">
              <text class="foot-link-text">年度统计</text>
              <rt-icon name="arrow-up-right" :size="13" :color="ICON_MUTED" />
            </view>
          </view>
          <view class="foot-links foot-links--minor">
            <text class="foot-minor rt-tap" @click="goTrash">成绩管理</text>
            <text class="foot-minor rt-tap" @click="goAlbums">全部相册</text>
          </view>
        </block>

        <!-- 奖牌墙 -->
        <block v-else-if="activeTab === 'medals'">
          <view v-if="!medals.length" class="empty-block">
            <text class="empty-title">把第一枚奖牌，收进跑迹</text>
            <text class="empty-sub">每次完赛都会自动生成一枚电子奖牌，可以换成你拍的真实奖牌照片。</text>
            <view class="rt-btn rt-btn--light empty-btn" @click="goAdd">添加完赛成绩</view>
          </view>

          <block v-else>
            <view class="medal-head">
              <text class="medal-title">{{ medals.length === 1 ? '我的第一枚' : '我的奖牌墙' }}</text>
              <text class="medal-count">{{ medals.length }} 枚完赛纪念</text>
            </view>

            <view v-for="medal in medals" :key="medal.recordId" class="medal-card">
              <text class="medal-kicker">EVERY FINISH COUNTS</text>
              <view class="medal-face" :class="{ 'medal-face--photo': medal.hasRealPhoto && !brokenImages['medal-' + medal.recordId] }">
                <image
                  v-if="medal.hasRealPhoto && !brokenImages['medal-' + medal.recordId]"
                  class="medal-img"
                  :src="medal.realMedalPhotoPath"
                  mode="aspectFill"
                  @error="brokenImages['medal-' + medal.recordId] = true"
                />
                <view v-else class="medal-fallback">
                  <rt-icon name="award" :size="86" :color="ICON_GOLD" :stroke="1.1" />
                </view>
              </view>
              <text class="medal-word rt-serif">跑过，就有光。</text>
              <text v-if="!medal.hasRealPhoto || brokenImages['medal-' + medal.recordId]" class="medal-note">
                纪念章示意 · 可在成绩详情里换成真实奖牌照片
              </text>
              <text class="medal-event">{{ medal.eventName || '未命名赛事' }}</text>
              <text class="medal-meta">{{ medal.dateText }} · {{ medal.projectName }}</text>
              <text class="medal-time rt-num">{{ medal.timeText }}</text>
              <view class="rt-btn medal-btn" @click="goRecord(medal.recordId)">回看这场比赛</view>
            </view>
          </block>
        </block>

        <!-- 城市足迹 -->
        <block v-else>
          <view v-if="!chapters.length" class="empty-block">
            <text class="empty-title">从第一座城开始</text>
            <text class="empty-sub">完成一场比赛，这座城市就会被盖上一枚印章。</text>
            <view class="rt-btn rt-btn--light empty-btn" @click="goAdd">添加完赛成绩</view>
          </view>

          <block v-else>
            <view class="medal-head">
              <text class="medal-title">跑过一座城</text>
              <text class="medal-count">从这里开始</text>
            </view>

            <view class="city-list">
              <view v-for="chapter in chapters" :key="chapter.city" class="city-row rt-tap" @click="openCityRuns(chapter.city)">
                <view class="stamp">
                  <text class="stamp-city rt-serif">{{ chapter.city }}</text>
                  <text class="stamp-en">{{ chapter.pinyin }} · {{ chapter.year }}</text>
                </view>
                <view class="city-info">
                  <text class="city-title rt-serif">第{{ chapter.ordinal }}座，{{ chapter.city }}。</text>
                  <text class="city-meta">{{ chapter.runCount }} 场完赛 · {{ chapter.distanceText }} km</text>
                  <text class="city-meta">初次抵达于 {{ chapter.firstDateText }}</text>
                </view>
                <rt-icon name="chevron-right" :size="15" :color="ICON_ARROW" class="city-chevron" />
              </view>
            </view>

            <view class="city-links">
              <view class="city-link rt-tap" @click="goMap">
                <text class="city-link-text">查看跑马地图</text>
                <rt-icon name="arrow-up-right" :size="13" :color="ICON_ACCENT" />
              </view>
            </view>
          </block>
        </block>
      </view>
    </block>

    <!-- 写回忆 -->
    <view v-if="editingRecordId" class="sheet-mask" @click="closeMemory">
      <view class="sheet" @click.stop>
        <text class="sheet-title">给这场奔跑，留下一句话</text>
        <text class="sheet-sub">只保存在本机，之后也可以随时改。</text>
        <textarea
          class="memory-input"
          v-model="memoryDraft"
          maxlength="2000"
          placeholder="天气、配速、冲线那一刻，或者只是当时的心情。"
          placeholder-class="memory-ph"
          :adjust-position="true"
          :show-confirm-bar="false"
        />
        <view class="sheet-actions">
          <view class="rt-btn rt-btn--ghost sheet-btn" @click="closeMemory">先不写</view>
          <view class="rt-btn sheet-btn" :class="{ disabled: savingMemory }" @click="saveMemory">
            {{ savingMemory ? '保存中…' : '保存回忆' }}
          </view>
        </view>
        <view class="sheet-safe"></view>
      </view>
    </view>

    <!-- 年度统计 -->
    <view v-if="yearSheet" class="sheet-mask" @click="yearSheet = false">
      <view class="sheet" @click.stop>
        <view class="sheet-head">
          <text class="sheet-title">年度统计</text>
          <text class="sheet-close rt-tap" @click="yearSheet = false">关闭</text>
        </view>
        <view v-if="!yearGroups.length" class="sheet-empty">
          <text class="sheet-empty-text">还没有完赛成绩，添加后就能看到逐年统计。</text>
        </view>
        <view v-for="group in yearGroups" :key="group.year" class="year-row">
          <text class="year-row-year rt-num">{{ group.year }}</text>
          <text class="year-row-value">{{ group.runs }} 场 · {{ group.distanceText }} km</text>
        </view>
        <view class="sheet-safe"></view>
      </view>
    </view>
  </view>
</template>

<script>
import RtIcon from '../../components/RtIcon.vue'
import { ensureRepositories, describePageError } from '../../services/running/db-access.js'
import { computeStats } from '../../services/running/stats-service.js'
import {
  listRecords,
  updateRecord
} from '../../services/running/record-service.js'
import { formatDistance, formatDuration, recordToForm } from '../../services/running/record-form.js'
import { buildCityChapters, chapterOfRecord } from '../../services/running/city-chapters.js'
import { groupRecordsByYear, pickPersonalBests } from '../../services/running/footprint-service.js'
import { loadMedalWall } from '../../services/running/medal-service.js'
import { loadAlbumList, ensureAlbumForRecord, saveAlbumPhoto, albumUploadDirectory } from '../../services/running/album-service.js'
import { stagePickedPhoto } from '../../services/running/medal-photo.js'
import {
  cityPinyin,
  formatChapter,
  formatCityOrdinal,
  formatEnglishDate,
  formatPace,
  formatSlashDate,
  projectFullLabel
} from '../../services/home/home-present.js'
import loadGuard from '../../mixins/load-guard.js'
import { ICON_INK, ICON_MUTED, ICON_ACCENT, ICON_GOLD, ICON_ARROW } from '../../utils/icons.js'

const RECORD_LIMIT = 200

export default {
  components: { RtIcon },
  mixins: [loadGuard],
  data() {
    return {
      statusBarHeight: 20,
      status: 'loading',
      errorMessage: '',
      repositories: null,
      activeTab: 'records',
      tabs: [
        { key: 'records', label: '完赛记录' },
        { key: 'medals', label: '奖牌墙' },
        { key: 'cities', label: '城市足迹' }
      ],
      stats: { totalRuns: '0', totalDistance: '0', cityCount: '0' },
      records: [],
      yearGroups: [],
      chapters: [],
      bests: { halfId: '', fullId: '' },
      medals: [],
      albumMap: {},
      brokenImages: {},
      expanded: {},
      editingRecordId: '',
      memoryDraft: '',
      savingMemory: false,
      photoBusy: false,
      yearSheet: false,
      ICON_INK,
      ICON_MUTED,
      ICON_ACCENT,
      ICON_ARROW,
      ICON_GOLD
    }
  },
  computed: {
    introLine() {
      if (this.chapters.length) {
        return `从${this.chapters[0].city}出发，慢慢收集更多城市。`
      }
      return '从第一场开始，把奔跑留成故事。'
    },
    currentGroup() {
      return this.yearGroups[0] || null
    },
    yearNote() {
      if (!this.currentGroup) {
        return ''
      }
      if (this.stats.totalRuns === '1' && this.yearGroups.length === 1) {
        return '第一场，值得记住'
      }
      return `${this.currentGroup.runs} 场，继续出发`
    },
    decoratedRecords() {
      const group = this.currentGroup
      if (!group) {
        return []
      }
      return group.records.map((record) => {
        const meta = chapterOfRecord(this.records, record)
        const project = projectFullLabel(record.project_name)
        const distance = formatDistance(record.distance_km)
        const seconds = Number(record.finish_time_seconds)
        const distanceKm = Number(record.distance_km)
        const pace = formatPace(seconds, distanceKm)
        return {
          id: record.id,
          record,
          city: record.city || '未知城市',
          pinyin: cityPinyin(record.city),
          chapter: meta.chapter,
          dateText: formatEnglishDate(record.race_date),
          projectText: project,
          distanceText: distance || '—',
          timeText: formatDuration(record.finish_time_seconds) || '—',
          eventName: record.event_name || '未命名赛事',
          location: (() => {
      const place = [record.province, record.city].filter(Boolean)
      const unique = place.filter((item, index) => place.indexOf(item) === index)
      return [formatSlashDate(record.race_date), ...unique].join(' · ')
    })(),
          memory: record.notes || '',
          pbLabel: record.id === this.bests.halfId ? '半马最佳' : record.id === this.bests.fullId ? '全马最佳' : '',
          expanded: Boolean(this.expanded[record.id]),
          photo: this.albumMap[record.id] || null,
          detailRows: [
            { label: '完赛用时', value: formatDuration(record.finish_time_seconds) || '—' },
            { label: '比赛距离', value: distance ? `${distance} km` : '—' },
            { label: '平均配速', value: pace.text ? `${pace.text}/km` : '—' }
          ]
        }
      })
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
      const token = this.beginLoad()
      this.status = 'loading'
      this.errorMessage = ''
      try {
        const repositories = await ensureRepositories()
        this.repositories = repositories
        const [statsResult, records, medalWall, albumList] = await Promise.all([
          computeStats({ repositories }),
          listRecords(repositories, { limit: RECORD_LIMIT }),
          loadMedalWall(repositories).catch(() => ({ medals: [], total: 0 })),
          loadAlbumList(repositories).catch(() => ({ albums: [] }))
        ])
        if (!this.isLoadCurrent(token)) {
          return
        }
        this.stats = {
          totalRuns: String(statsResult.totalRuns || 0),
          totalDistance: formatStatDistanceValue(statsResult.totalDistanceKilometers),
          cityCount: String(statsResult.cityCount || 0)
        }
        this.records = records
        this.yearGroups = groupRecordsByYear(records)
        this.chapters = buildCityChapters(records).map((chapter) => ({
          ...chapter,
          pinyin: cityPinyin(chapter.city),
          ordinal: formatCityOrdinal(chapter.chapterIndex),
          firstDateText: formatSlashDate(chapter.firstDate)
        }))
        this.bests = pickPersonalBests(records)
        this.medals = medalWall.medals || []
        const albumMap = {}
        for (const album of albumList.albums || []) {
          if (album.recordId) {
            albumMap[album.recordId] = album
          }
        }
        this.albumMap = albumMap
        this.status = 'ready'
      } catch (error) {
        if (!this.isLoadCurrent(token)) {
          return
        }
        this.errorMessage = describePageError(error, '无法读取本地跑马档案')
        this.status = 'error'
      }
    },
    toggleExpand(id) {
      this.expanded = { ...this.expanded, [id]: !this.expanded[id] }
    },
    startEditMemory(record) {
      this.editingRecordId = record.id
      this.memoryDraft = record.notes || ''
    },
    closeMemory() {
      if (this.savingMemory) {
        return
      }
      this.editingRecordId = ''
      this.memoryDraft = ''
    },
    async saveMemory() {
      if (this.savingMemory || !this.editingRecordId || !this.repositories) {
        return
      }
      const target = this.records.find((record) => record.id === this.editingRecordId)
      if (!target) {
        return
      }
      this.savingMemory = true
      try {
        const form = { ...recordToForm(target), notes: this.memoryDraft.trim() }
        await updateRecord(this.repositories, target.id, form)
        target.notes = form.notes
        this.records = [...this.records]
        this.editingRecordId = ''
        this.memoryDraft = ''
        uni.showToast({ title: '回忆已保存', icon: 'success' })
      } catch (error) {
        uni.showToast({ title: describePageError(error, '回忆保存失败'), icon: 'none' })
      } finally {
        this.savingMemory = false
      }
    },
    onPhotoTap(card) {
      if (card.photo && card.photo.coverPath) {
        this.openAlbum(card.photo)
        return
      }
      this.choosePhoto(card.record)
    },
    openAlbum(album) {
      uni.navigateTo({ url: `/pages/running/album-detail?id=${album.id}` })
    },
    choosePhoto(record) {
      if (this.photoBusy || !this.repositories) {
        return
      }
      uni.chooseImage({
        count: 1,
        sizeType: ['compressed'],
        sourceType: ['album', 'camera'],
        success: (result) => {
          const paths = result.tempFilePaths || []
          if (paths.length) {
            this.applyPhoto(record, paths[0])
          }
        },
        fail: () => {
          uni.showToast({ title: '没有选择照片，可稍后再添', icon: 'none' })
        }
      })
    },
    async applyPhoto(record, sourcePath) {
      this.photoBusy = true
      uni.showLoading({ title: '正在保存照片', mask: true })
      try {
        const fileManager = this.repositories.photos.fileManager
        const album = await ensureAlbumForRecord(this.repositories, record)
        const staged = await stagePickedPhoto(sourcePath, {
          fileManager,
          directory: albumUploadDirectory(fileManager),
          message: '请选择一张照片'
        })
        await saveAlbumPhoto(this.repositories, {
          albumId: album.id,
          sourcePath: staged.path,
          deleteSource: staged.staged
        })
        const albumList = await loadAlbumList(this.repositories)
        const albumMap = {}
        for (const item of albumList.albums || []) {
          if (item.recordId) {
            albumMap[item.recordId] = item
          }
        }
        this.albumMap = albumMap
        uni.showToast({ title: '照片已放进这一页', icon: 'success' })
      } catch (error) {
        uni.showToast({ title: describePageError(error, '照片保存失败'), icon: 'none' })
      } finally {
        uni.hideLoading()
        this.photoBusy = false
      }
    },
    goAdd() {
      uni.navigateTo({ url: '/pages/running/record-form' })
    },
    goList() {
      uni.navigateTo({ url: '/pages/running/record-list' })
    },
    goTrash() {
      uni.navigateTo({ url: '/pages/running/record-trash' })
    },
    goAlbums() {
      uni.navigateTo({ url: '/pages/running/albums' })
    },
    goMap() {
      uni.navigateTo({ url: '/pages/running/map' })
    },
    goRecord(id) {
      if (!id) {
        return
      }
      uni.navigateTo({ url: `/pages/running/record-detail?id=${id}` })
    },
    openCityRuns(city) {
      uni.navigateTo({ url: `/pages/running/record-list?city=${encodeURIComponent(city)}` })
    }
  }
}

function formatStatDistanceValue(value) {
  const number = Number(value)
  if (!Number.isFinite(number)) {
    return '0'
  }
  return String(Math.round(number * 10) / 10)
}
</script>

<style scoped>
.archive {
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

.head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding-top: 26rpx;
}
.brand-name {
  font-size: 44rpx;
  font-weight: 700;
  letter-spacing: 2rpx;
  color: #223F40;
}
.add-btn {
  display: flex;
  align-items: center;
  height: 74rpx;
  padding: 0 24rpx;
  border: 1px solid #C9D3C4;
  border-radius: 16rpx;
  background: #FFFEF9;
}
.add-btn-text {
  margin-left: 8rpx;
  font-size: 25rpx;
  color: #223F40;
}

.intro {
  padding-top: 36rpx;
}
.intro-title {
  display: block;
  margin-top: 6rpx;
  font-size: 62rpx;
  line-height: 1.4;
}
.intro-sub {
  display: block;
  margin-top: 20rpx;
  font-size: 27rpx;
  line-height: 1.7;
  color: #61736C;
}

.stats {
  display: flex;
  margin-top: 40rpx;
}
.stat {
  flex: 1;
}
.stat-line {
  display: flex;
  align-items: baseline;
}
.stat-num {
  font-size: 56rpx;
  font-weight: 500;
  line-height: 1.1;
  color: #223F40;
  font-variant-numeric: tabular-nums;
}
.stat-unit {
  margin-left: 6rpx;
  font-size: 22rpx;
  color: #61736C;
}
.stat-label {
  display: block;
  margin-top: 8rpx;
  font-size: 23rpx;
  color: #61736C;
}

.tabs {
  display: flex;
  margin-top: 40rpx;
  border-bottom: 1px solid #E0E4D8;
}
.tab {
  margin-right: 44rpx;
  padding-bottom: 16rpx;
  position: relative;
}
.tab-text {
  font-size: 28rpx;
  color: #61736C;
}
.tab-text.active {
  color: #223F40;
  font-weight: 600;
}
.tab-line {
  position: absolute;
  left: 0;
  right: 0;
  bottom: -1px;
  height: 3px;
  background: #237B65;
  border-radius: 2px;
}

/* 记录 */
.year-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  margin-top: 34rpx;
}
.year {
  font-size: 32rpx;
  font-weight: 700;
  color: #223F40;
  font-variant-numeric: tabular-nums;
}
.year-note {
  font-size: 22rpx;
  color: #61736C;
}

.chapter-card {
  margin-top: 26rpx;
  background: #FFFEF9;
  border: 1px solid #E0E4D8;
  border-radius: 33rpx;
  overflow: hidden;
}
.cover {
  position: relative;
  padding: 30rpx 32rpx 30rpx;
  background: #223F40;
  overflow: hidden;
}
.cover-art {
  position: absolute;
  right: -130rpx;
  bottom: -190rpx;
  width: 560rpx;
  height: 560rpx;
  pointer-events: none;
}
.cover-arc {
  position: absolute;
  border: 2rpx solid rgba(210, 223, 204, 0.2);
  border-radius: 50%;
}
.cover-arc-1 {
  right: 0;
  top: 0;
  width: 540rpx;
  height: 540rpx;
}
.cover-arc-2 {
  right: 70rpx;
  top: 70rpx;
  width: 400rpx;
  height: 400rpx;
  border-color: rgba(210, 223, 204, 0.14);
}
.cover-top {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  position: relative;
}
.cover-kicker {
  font-size: 20rpx;
  letter-spacing: 2rpx;
  color: #D2DFCC;
}
.chapter-no {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
}
.chapter-no-text {
  font-size: 38rpx;
  font-style: italic;
  font-weight: 500;
  color: #FFFEF9;
  line-height: 1;
}
.chapter-no-line {
  width: 48rpx;
  height: 1px;
  margin-top: 8rpx;
  background: rgba(255, 254, 249, 0.5);
}
.cover-city {
  position: relative;
  display: block;
  margin-top: 26rpx;
  font-size: 96rpx;
  line-height: 1.1;
  color: #FFFEF9;
  letter-spacing: 6rpx;
}
.cover-pinyin {
  position: relative;
  display: block;
  margin-top: 12rpx;
  font-size: 20rpx;
  letter-spacing: 8rpx;
  color: #D2DFCC;
}
.cover-bottom {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-top: 30rpx;
}
.cover-date {
  font-size: 22rpx;
  letter-spacing: 2rpx;
  color: #FFFEF9;
}
.cover-badge {
  padding: 8rpx 16rpx;
  border: 1px solid rgba(255, 254, 249, 0.55);
  border-radius: 8rpx;
  transform: rotate(-2deg);
}
.cover-badge-text {
  font-size: 19rpx;
  color: #FFFEF9;
}

.card-body {
  padding: 28rpx 32rpx 26rpx;
}
.card-meta-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
}
.card-meta {
  font-size: 23rpx;
  color: #61736C;
}
.pb-badge {
  display: flex;
  align-items: center;
  padding: 8rpx 14rpx;
  background: #F4EDDD;
  border-radius: 10rpx;
}
.pb-text {
  margin-left: 6rpx;
  font-size: 20rpx;
  color: #946B35;
}
.card-time {
  display: block;
  margin-top: 14rpx;
  font-size: 82rpx;
  line-height: 1.15;
  font-weight: 500;
  color: #223F40;
  letter-spacing: 1rpx;
}
.card-event {
  display: block;
  margin-top: 12rpx;
  font-size: 27rpx;
  font-weight: 700;
  color: #223F40;
  line-height: 1.5;
}
.card-location {
  display: block;
  margin-top: 8rpx;
  font-size: 22rpx;
  color: #61736C;
}
.card-dash {
  margin: 24rpx 0 18rpx;
  border-top: 1px dashed #D8DDCD;
}
.card-memory {
  display: block;
  font-size: 24rpx;
  line-height: 1.8;
  color: #3F524B;
}
.card-memory--empty {
  color: #97A69F;
  font-style: italic;
}
.card-actions {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-top: 24rpx;
}
.memory-btn {
  display: flex;
  align-items: center;
  padding: 8rpx 0;
}
.memory-btn-text {
  margin-left: 8rpx;
  font-size: 24rpx;
  color: #237B65;
}
.open-btn {
  display: flex;
  align-items: center;
  height: 66rpx;
  padding: 0 20rpx;
  border: 1px solid #C9D3C4;
  border-radius: 14rpx;
}
.open-btn-text {
  margin-right: 8rpx;
  font-size: 23rpx;
  color: #223F40;
}

.detail-block {
  margin: 0 32rpx 26rpx;
  padding: 26rpx 26rpx 22rpx;
  background: #E9EDE2;
  border-radius: 20rpx;
}
.detail-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 14rpx;
}
.detail-title {
  font-size: 26rpx;
  font-weight: 600;
  color: #223F40;
}
.detail-close {
  font-size: 22rpx;
  color: #237B65;
}
.detail-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 9rpx 0;
}
.detail-label {
  font-size: 23rpx;
  color: #61736C;
}
.detail-value {
  font-size: 24rpx;
  color: #223F40;
}
.detail-note {
  display: block;
  margin-top: 10rpx;
  font-size: 20rpx;
  color: #7C8B83;
}

.photo-block {
  display: flex;
  align-items: center;
  margin: 0 32rpx 30rpx;
  padding: 24rpx 24rpx;
  background: #E9EDE2;
  border-radius: 20rpx;
}
.photo-icon {
  width: 56rpx;
  height: 56rpx;
  border-radius: 28rpx;
  display: flex;
  align-items: center;
  justify-content: center;
  background: rgba(35, 123, 101, 0.08);
}
.photo-thumb {
  width: 84rpx;
  height: 84rpx;
  border-radius: 10rpx;
  flex-shrink: 0;
}
.photo-text {
  flex: 1;
  min-width: 0;
  margin: 0 16rpx;
  display: flex;
  flex-direction: column;
}
.photo-title {
  font-size: 25rpx;
  font-weight: 600;
  color: #223F40;
}
.photo-sub {
  margin-top: 4rpx;
  font-size: 21rpx;
  color: #61736C;
}

.next-line {
  display: flex;
  align-items: center;
  margin: 42rpx 0 6rpx;
}
.next-rule {
  flex: 1;
  height: 1px;
  background: #D8DDCD;
}
.next-text {
  margin: 0 20rpx;
  font-size: 21rpx;
  color: #8C9A92;
}

.foot-links {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-top: 30rpx;
}
.foot-link {
  display: flex;
  align-items: center;
}
.foot-link-text {
  margin-right: 6rpx;
  font-size: 24rpx;
  color: #223F40;
}
.foot-links--minor {
  margin-top: 18rpx;
}
.foot-minor {
  font-size: 21rpx;
  color: #8C9A92;
}

/* 奖牌 */
.medal-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  margin-top: 34rpx;
}
.medal-title {
  font-size: 32rpx;
  font-weight: 700;
  color: #223F40;
}
.medal-count {
  font-size: 22rpx;
  color: #61736C;
}
.medal-card {
  margin-top: 24rpx;
  padding: 36rpx 30rpx 32rpx;
  background: #FFFEF9;
  border: 1px solid #E0E4D8;
  border-radius: 33rpx;
  display: flex;
  flex-direction: column;
  align-items: center;
}
.medal-kicker {
  font-size: 20rpx;
  letter-spacing: 3rpx;
  font-weight: 600;
  color: #237B65;
}
.medal-face {
  width: 230rpx;
  height: 230rpx;
  margin-top: 26rpx;
  border-radius: 50%;
  background: radial-gradient(circle at 38% 32%, #F2E3B8 0%, #E4CB92 46%, #CBA76A 100%);
  box-shadow: inset 0 0 0 10rpx rgba(255, 255, 255, 0.28), 0 10rpx 24rpx rgba(148, 107, 53, 0.18);
  display: flex;
  align-items: center;
  justify-content: center;
  overflow: hidden;
}
.medal-face--photo {
  background: #F4EDDD;
  box-shadow: none;
}
.medal-img {
  width: 100%;
  height: 100%;
}
.medal-fallback {
  display: flex;
  align-items: center;
  justify-content: center;
}
.medal-word {
  margin-top: 26rpx;
  font-size: 40rpx;
  color: #223F40;
}
.medal-note {
  margin-top: 12rpx;
  font-size: 21rpx;
  color: #8C9A92;
  text-align: center;
}
.medal-event {
  margin-top: 22rpx;
  font-size: 27rpx;
  font-weight: 700;
  color: #223F40;
  text-align: center;
  line-height: 1.5;
}
.medal-meta {
  margin-top: 8rpx;
  font-size: 22rpx;
  color: #61736C;
}
.medal-time {
  margin-top: 12rpx;
  font-size: 54rpx;
  font-weight: 500;
  color: #223F40;
  font-variant-numeric: tabular-nums;
}
.medal-btn {
  margin-top: 26rpx;
  height: 78rpx;
  padding: 0 40rpx;
  font-size: 25rpx;
}

/* 城市 */
.city-list {
  margin-top: 6rpx;
}
.city-row {
  display: flex;
  align-items: center;
  padding: 34rpx 0;
  border-bottom: 1px solid #E0E4D8;
}
.city-chevron {
  margin-left: 12rpx;
  flex-shrink: 0;
}
.city-row:last-child {
  border-bottom: none;
}
.stamp {
  width: 168rpx;
  height: 168rpx;
  border-radius: 50%;
  border: 2px dashed #237B65;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  transform: rotate(-4deg);
}
.stamp-city {
  font-size: 44rpx;
  color: #237B65;
  letter-spacing: 2rpx;
  line-height: 1.2;
}
.stamp-en {
  margin-top: 6rpx;
  font-size: 15rpx;
  letter-spacing: 1rpx;
  color: #237B65;
}
.city-info {
  flex: 1;
  min-width: 0;
  margin-left: 28rpx;
}
.city-title {
  display: block;
  font-size: 34rpx;
  color: #223F40;
  line-height: 1.4;
}
.city-meta {
  display: block;
  margin-top: 8rpx;
  font-size: 22rpx;
  color: #61736C;
}
.city-links {
  margin-top: 10rpx;
}
.city-link {
  display: flex;
  align-items: center;
  padding: 16rpx 0;
}
.city-link-text {
  margin-right: 8rpx;
  font-size: 24rpx;
  color: #237B65;
}

/* 空态 */
.empty-block {
  padding: 70rpx 0 20rpx;
}
.empty-title {
  display: block;
  font-size: 30rpx;
  font-weight: 600;
  color: #223F40;
}
.empty-sub {
  display: block;
  margin-top: 10rpx;
  font-size: 24rpx;
  line-height: 1.7;
  color: #61736C;
}
.empty-btn {
  margin-top: 26rpx;
  height: 78rpx;
  font-size: 25rpx;
}

/* 浮层 */
.sheet-mask {
  position: fixed;
  left: 0;
  right: 0;
  top: 0;
  bottom: 0;
  background: rgba(34, 63, 64, 0.42);
  z-index: 99;
  display: flex;
  align-items: flex-end;
}
.sheet {
  width: 100%;
  background: #FFFEF9;
  border-radius: 36rpx 36rpx 0 0;
  padding: 34rpx 42rpx 0;
  box-sizing: border-box;
}
.sheet-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding-bottom: 16rpx;
}
.sheet-title {
  display: block;
  font-size: 32rpx;
  font-weight: 600;
  color: #223F40;
}
.sheet-sub {
  display: block;
  margin-top: 8rpx;
  font-size: 22rpx;
  color: #61736C;
}
.sheet-close {
  font-size: 24rpx;
  color: #237B65;
}
.memory-input {
  width: 100%;
  height: 220rpx;
  margin-top: 20rpx;
  padding: 20rpx;
  box-sizing: border-box;
  background: #F6F4ED;
  border: 1px solid #E0E4D8;
  border-radius: 16rpx;
  font-size: 26rpx;
  line-height: 1.7;
  color: #223F40;
}
.memory-ph {
  color: #97A69F;
}
.sheet-actions {
  display: flex;
  margin-top: 24rpx;
}
.sheet-btn {
  flex: 1;
  height: 82rpx;
  font-size: 26rpx;
  border-radius: 16rpx;
}
.sheet-btn + .sheet-btn {
  margin-left: 16rpx;
}
.sheet-btn.disabled {
  opacity: 0.6;
}
.sheet-empty {
  padding: 30rpx 0;
}
.sheet-empty-text {
  font-size: 24rpx;
  color: #61736C;
}
.year-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 22rpx 0;
  border-bottom: 1px solid #E0E4D8;
}
.year-row-year {
  font-size: 28rpx;
  font-weight: 600;
  color: #223F40;
}
.year-row-value {
  font-size: 24rpx;
  color: #61736C;
}
.sheet-safe {
  height: calc(24rpx + env(safe-area-inset-bottom));
}
</style>
