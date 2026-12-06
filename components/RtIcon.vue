<template>
  <view class="rt-icon" :style="iconStyle"></view>
</template>

<script>
import { iconDataUri, ICON_INK } from '../utils/icons.js'

/**
 * 线性图标：用内联 SVG data URI 作为背景渲染。
 * <rt-icon name="search" :size="21" color="#61736C" />
 */
export default {
  name: 'RtIcon',
  props: {
    name: { type: String, required: true },
    size: { type: [Number, String], default: 21 },
    color: { type: String, default: ICON_INK },
    stroke: { type: Number, default: 1.75 },
    opacity: { type: Number, default: 1 }
  },
  computed: {
    iconStyle() {
      const px = typeof this.size === 'number' ? `${this.size}px` : this.size
      return {
        width: px,
        height: px,
        opacity: String(this.opacity),
        backgroundImage: `url("${iconDataUri(this.name, this.color, this.stroke)}")`
      }
    }
  }
}
</script>

<style>
.rt-icon {
  display: inline-block;
  flex-shrink: 0;
  background-repeat: no-repeat;
  background-position: center;
  background-size: 100% 100%;
  vertical-align: middle;
}
</style>
