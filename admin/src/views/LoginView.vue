<template>
  <div class="login-wrap">
    <div class="card">
      <div class="card-head">
        <h1 class="card-title">赛事管理后台登录</h1>
      </div>
      <p class="hint">
        请输入服务端环境变量中配置的管理密钥（ADMIN_API_KEY）。密钥只保存在当前标签页的
        sessionStorage 中，关闭标签页即清除，不会写入构建产物。
      </p>
      <div v-if="error" class="alert alert-error">{{ error }}</div>
      <div class="field field-full" style="margin: 14px 0">
        <span>管理密钥</span>
        <input
          v-model="key"
          type="password"
          placeholder="X-Admin-Key"
          autocomplete="off"
          @keyup.enter="submit"
        />
      </div>
      <button class="btn btn-primary" type="button" :disabled="loading" @click="submit">
        {{ loading ? '验证中…' : '进入后台' }}
      </button>
    </div>
  </div>
</template>

<script>
import { setAdminKey } from '../api/client.js'
import { listEvents } from '../api/events.js'

export default {
  name: 'LoginView',
  data() {
    return { key: '', loading: false, error: '' }
  },
  methods: {
    async submit() {
      this.error = ''
      const trimmed = String(this.key || '').trim()
      if (!trimmed) {
        this.error = '请先输入管理密钥'
        return
      }
      this.loading = true
      setAdminKey(trimmed)
      try {
        // 用一次只读请求验证密钥是否有效
        await listEvents({ page: 1, page_size: 1 })
        const redirect = this.$route.query.redirect
        this.$router.replace(typeof redirect === 'string' && redirect ? redirect : '/events')
      } catch (error) {
        this.error = error.message || '密钥验证失败'
      } finally {
        this.loading = false
      }
    }
  }
}
</script>
