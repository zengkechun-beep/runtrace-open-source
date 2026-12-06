<template>
  <div>
    <div class="card">
      <div class="card-head">
        <h1 class="card-title">赛事列表</h1>
        <button class="btn btn-primary btn-sm" type="button" @click="$router.push('/events/new')">
          新建赛事
        </button>
        <button class="btn btn-ghost btn-sm" type="button" @click="$router.push('/import')">
          Excel 批量导入
        </button>
        <span class="muted" style="margin-left: auto">共 {{ total }} 场</span>
      </div>

      <div class="row" style="margin-bottom: 12px">
        <label class="field">
          <span>名称关键词</span>
          <input v-model="filters.keyword" placeholder="赛事名称" @keyup.enter="search" />
        </label>
        <label class="field">
          <span>城市</span>
          <input v-model="filters.city" placeholder="例如 广州" @keyup.enter="search" />
        </label>
        <label class="field">
          <span>核实状态</span>
          <select v-model="filters.verification_status">
            <option value="">全部</option>
            <option v-for="(label, value) in VERIFICATION_LABELS" :key="value" :value="value">
              {{ label }}
            </option>
          </select>
        </label>
        <label class="field">
          <span>数据来源</span>
          <select v-model="filters.source">
            <option value="">全部</option>
            <option v-for="option in SOURCE_OPTIONS" :key="option.value" :value="option.value">
              {{ option.label }}
            </option>
          </select>
        </label>
        <label class="field">
          <span>开始日期从</span>
          <input v-model="filters.date_from" type="date" />
        </label>
        <label class="field">
          <span>开始日期到</span>
          <input v-model="filters.date_to" type="date" />
        </label>
        <label class="field" style="max-width: 120px">
          <span>包含已停用</span>
          <select v-model="filters.include_deleted">
            <option value="">否</option>
            <option value="true">是</option>
          </select>
        </label>
        <button class="btn btn-primary" type="button" :disabled="loading" @click="search">筛选</button>
        <button class="btn btn-ghost" type="button" @click="reset">重置</button>
      </div>

      <div v-if="error" class="alert alert-error">{{ error }}</div>

      <table>
        <thead>
          <tr>
            <th>赛事名称</th>
            <th>城市</th>
            <th>举办日期</th>
            <th>项目</th>
            <th>核实状态</th>
            <th>数据来源</th>
            <th>最后更新</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="event in events" :key="event.id">
            <td>
              <strong>{{ event.name }}</strong>
              <div v-if="event.deleted_at" class="tag tag-danger" style="margin-top: 4px">已停用</div>
            </td>
            <td>{{ event.city }}</td>
            <td>{{ event.start_date }}</td>
            <td>
              <span class="tag">{{ event.category_count }} 个</span>
              <div class="hint" v-if="event.project_labels && event.project_labels.length">
                {{ event.project_labels.join(' / ') }}
              </div>
            </td>
            <td>
              <span class="tag" :class="verificationClass(event.verification_status)">
                {{ labelOf(VERIFICATION_LABELS, event.verification_status) }}
              </span>
            </td>
            <td>{{ labelOf(SOURCE_LABELS, event.source) }}</td>
            <td class="muted">{{ formatTime(event.updated_at) }}</td>
            <td style="text-align: right">
              <button class="btn btn-ghost btn-sm" type="button" @click="openEvent(event.id)">
                管理
              </button>
            </td>
          </tr>
          <tr v-if="!loading && events.length === 0">
            <td colspan="8" class="muted">还没有符合条件的赛事。</td>
          </tr>
        </tbody>
      </table>

      <div class="pager">
        <button class="btn btn-sm" type="button" :disabled="page <= 1 || loading" @click="go(page - 1)">
          上一页
        </button>
        <span>第 {{ page }} 页 · 每页 {{ pageSize }}</span>
        <button class="btn btn-sm" type="button" :disabled="!hasMore || loading" @click="go(page + 1)">
          下一页
        </button>
        <button v-if="loading" class="btn btn-sm" type="button" disabled>加载中…</button>
      </div>
    </div>
  </div>
</template>

<script>
import {
  EVENT_STATUS_LABELS,
  SOURCE_LABELS,
  SOURCE_OPTIONS,
  VERIFICATION_LABELS,
  labelOf,
  listEvents
} from '../api/events.js'

export default {
  name: 'EventListView',
  data() {
    return {
      VERIFICATION_LABELS,
      SOURCE_LABELS,
      SOURCE_OPTIONS,
      EVENT_STATUS_LABELS,
      events: [],
      total: 0,
      page: 1,
      pageSize: 10,
      hasMore: false,
      loading: false,
      error: '',
      filters: {
        keyword: '',
        city: '',
        verification_status: '',
        source: '',
        date_from: '',
        date_to: '',
        include_deleted: ''
      }
    }
  },
  created() {
    this.load()
  },
  methods: {
    labelOf,
    verificationClass(status) {
      if (status === 'official_confirmed') return 'tag-ok'
      if (status === 'possibly_outdated') return 'tag-danger'
      return 'tag-warn'
    },
    formatTime(value) {
      if (!value) return '—'
      return String(value).replace('T', ' ').replace(/\..*$/, '').replace('Z', '')
    },
    async load() {
      this.loading = true
      this.error = ''
      try {
        const params = { page: this.page, page_size: this.pageSize }
        Object.entries(this.filters).forEach(([key, value]) => {
          if (value) params[key] = value
        })
        const body = await listEvents(params)
        this.events = body.items
        this.total = body.total
        this.hasMore = body.has_more
        this.pageSize = body.page_size
      } catch (error) {
        this.error = error.message || '加载失败'
        if (error.status === 401) this.$router.push({ name: 'login' })
      } finally {
        this.loading = false
      }
    },
    search() {
      this.page = 1
      this.load()
    },
    reset() {
      this.filters = {
        keyword: '',
        city: '',
        verification_status: '',
        source: '',
        date_from: '',
        date_to: '',
        include_deleted: ''
      }
      this.search()
    },
    go(page) {
      if (page < 1) return
      this.page = page
      this.load()
    },
    openEvent(id) {
      this.$router.push(`/events/${id}`)
    }
  }
}
</script>
