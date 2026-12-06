<template>
  <view class="event-item rt-tap" @click="$emit('open', event.id)">
    <view class="date-tile">
      <text class="date-month">{{ month }}</text>
      <text class="date-day rt-num">{{ day }}</text>
    </view>
    <view class="event-main">
      <text class="event-name">{{ event.name }}</text>
      <text class="event-meta">{{ event.dateText }} · {{ event.city || '城市待定' }}</text>
      <view class="tag-row">
        <text v-for="tag in event.projectTags" :key="tag.key + tag.label" class="tag">{{ tag.label }}</text>
        <text v-if="!event.projectTags || !event.projectTags.length" class="tag">项目待补充</text>
      </view>
      <view class="event-status">
        <text :class="['registration', { open: event.registrationSummary === '报名中' }]">{{ event.registrationSummary }}</text>
        <text v-if="event.participationLabel" class="participation">{{ event.participationLabel }}</text>
        <text v-if="warningLabel" class="verification">{{ warningLabel }}</text>
      </view>
    </view>
    <view
      v-if="favoriteAction"
      class="favorite"
      :aria-label="(event.isFavorite ? '取消收藏' : '收藏') + event.name"
      @click.stop="$emit('favorite', event)"
    >
      <rt-icon name="bookmark" :size="21" :color="event.isFavorite ? ICON_ACCENT : ICON_MUTED" />
    </view>
    <rt-icon v-else-if="event.isFavorite" class="saved-mark" name="bookmark" :size="19" :color="ICON_ACCENT" />
  </view>
</template>

<script>
import RtIcon from './RtIcon.vue'
import { ICON_MUTED, ICON_ACCENT } from '../utils/icons.js'
import { VERIFICATION_LABELS } from '../services/events/event-service.js'

// 官方确认是常态，列表里不再重复；只有「待核实 / 可能过期」这类提醒才占一行。
const WARNING_LABELS = [VERIFICATION_LABELS.pending, VERIFICATION_LABELS.possibly_outdated]

export default {
  name: 'EventListItem',
  components: { RtIcon },
  props: { event: { type: Object, required: true }, favoriteAction: { type: Boolean, default: false } },
  emits: ['open', 'favorite'],
  data() {
    return { ICON_MUTED, ICON_ACCENT }
  },
  computed: {
    warningLabel() {
      return WARNING_LABELS.indexOf(this.event.verificationLabel) >= 0 ? this.event.verificationLabel : ''
    },
    month() {
      const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(this.event.startDate || '')
      return match ? Number(match[2]) + '月' : '日期'
    },
    day() {
      const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(this.event.startDate || '')
      return match ? match[3] : '待定'
    }
  }
}
</script>

<style scoped>
.event-item {
  display: flex;
  align-items: flex-start;
  padding: 30rpx 0 28rpx;
  border-bottom: 1px solid #E0E4D8;
}
.date-tile {
  width: 88rpx;
  flex-shrink: 0;
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  padding-top: 2rpx;
}
.date-month {
  font-size: 21rpx;
  line-height: 1.4;
  color: #61736C;
  letter-spacing: 1rpx;
}
.date-day {
  font-size: 44rpx;
  font-weight: 600;
  line-height: 1.15;
  color: #237B65;
  letter-spacing: 0;
}
.event-main {
  min-width: 0;
  flex: 1;
  padding-left: 18rpx;
}
.event-name {
  display: block;
  font-size: 30rpx;
  font-weight: 600;
  color: #223F40;
  line-height: 1.45;
  overflow-wrap: break-word;
}
.event-meta {
  display: block;
  margin-top: 8rpx;
  font-size: 23rpx;
  line-height: 1.6;
  color: #61736C;
}
.tag-row {
  display: flex;
  flex-wrap: wrap;
  gap: 10rpx;
  margin-top: 14rpx;
}
.tag {
  padding: 4rpx 12rpx;
  border-radius: 8rpx;
  font-size: 21rpx;
  line-height: 1.5;
  color: #237B65;
  background: #E9EDE2;
}
.event-status {
  display: flex;
  flex-wrap: wrap;
  gap: 12rpx;
  margin-top: 12rpx;
  font-size: 23rpx;
  line-height: 1.6;
}
.registration {
  color: #61736C;
}
.registration.open {
  color: #237B65;
  font-weight: 500;
}
.participation {
  color: #237B65;
}
.verification {
  color: #61736C;
}
.favorite {
  flex-shrink: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  margin: 0 0 0 8rpx;
  padding: 0;
  width: 76rpx;
  height: 76rpx;
  background: transparent;
  border-radius: 50%;
}
.favorite::after {
  border: 0;
}
.saved-mark {
  margin: 10rpx 0 0 12rpx;
  flex-shrink: 0;
}
</style>
