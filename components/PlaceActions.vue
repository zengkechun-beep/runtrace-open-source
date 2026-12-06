<template>
  <view class="place-actions">
    <button class="place-btn primary" @click.stop="openMap">打开地图</button>
    <button class="place-btn" @click.stop="copyAddress">复制地址</button>
  </view>
</template>

<script>
import { copyPlaceAddress, openPlaceInMap } from '../services/travel/place-actions.js'

export default {
  props: {
    place: { type: Object, required: true },
    city: { type: String, default: '' }
  },
  methods: {
    openMap() { openPlaceInMap(this.place, { city: this.city }) },
    copyAddress() { copyPlaceAddress(this.place, { city: this.city }) }
  }
}
</script>

<style scoped>
.place-actions { display: flex; flex-wrap: wrap; gap: 12rpx; margin-top: 14rpx; }
.place-btn { margin: 0; padding: 0 24rpx; height: 64rpx; line-height: 64rpx; font-size: 24rpx; color: #496159; background: #F2F6EC; border-radius: 16rpx; }
.place-btn::after { border: none; }
.place-btn.primary { color: #237B65; background: #E9EDE2; }
</style>
