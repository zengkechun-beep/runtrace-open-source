<template>
  <div class="shell">
    <header class="topbar">
      <div class="brand">
        <span class="brand-mark">跑</span>
        <div>
          <strong>跑迹 RunTrace</strong>
          <small>赛事管理后台</small>
        </div>
      </div>
      <nav v-if="hasKey" class="nav">
        <RouterLink to="/events" class="nav-link">赛事列表</RouterLink>
        <RouterLink to="/import" class="nav-link">Excel 导入</RouterLink>
        <RouterLink to="/discovery" class="nav-link">广东赛事审核</RouterLink>
        <RouterLink to="/research" class="nav-link">AI 研究任务</RouterLink>
      </nav>
      <div v-if="hasKey" class="topbar-right">
        <span class="key-state">已使用管理密钥</span>
        <button class="btn btn-ghost btn-sm" type="button" @click="logout">退出</button>
      </div>
    </header>
    <main class="content">
      <RouterView />
    </main>
  </div>
</template>

<script>
import { clearAdminKey, getAdminKey } from './api/client.js'

export default {
  name: 'AdminApp',
  data() {
    return { hasKey: Boolean(getAdminKey()) }
  },
  watch: {
    $route: {
      immediate: true,
      handler() {
        this.hasKey = Boolean(getAdminKey())
      }
    }
  },
  methods: {
    logout() {
      clearAdminKey()
      this.hasKey = false
      this.$router.push({ name: 'login' })
    }
  }
}
</script>
