<template>
  <div>
    <div class="card">
      <h1 class="card-title">AI 研究任务</h1>
      <p class="hint">
        你给一条线索或一个官方网址，后台会抓取页面、让 AI 整理成带逐字引用的完整草稿，通过校验后进入「广东赛事审核」等你审查。
        它只写待审草稿，不会自动发布。
      </p>
      <div v-if="status" class="alert" :class="{ 'alert-error': !status.llm_configured }">
        <template v-if="status.llm_configured">
          已接通 {{ status.model }}；今日任务 {{ status.jobs_24h }} / {{ status.daily_job_limit }}，
          用量 {{ status.tokens_24h }} / {{ status.daily_token_budget }} tokens，排队 {{ status.queued }} 条。
        </template>
        <template v-else>
          还没配置 AI 密钥：请在 <code>server/.env</code> 里填写 <code>DEEPSEEK_API_KEY</code> 后重启后台。现在新建的任务会直接标记为「证据不足」。
        </template>
      </div>
      <div class="row">
        <label class="field" style="flex: 1 1 320px">
          <span>研究什么</span>
          <input v-model.trim="form.target" placeholder="例如 2026 汕尾马拉松" />
        </label>
        <label class="field">
          <span>城市</span>
          <input v-model.trim="form.city" placeholder="汕尾" style="width: 110px" />
        </label>
        <label class="field">
          <span>年份</span>
          <input v-model.number="form.year" type="number" placeholder="2026" style="width: 100px" />
        </label>
        <button class="btn btn-primary" type="button" :disabled="busy || !form.target" @click="start">
          {{ busy ? '研究中…（可能要 1 分钟）' : '开始研究' }}
        </button>
      </div>
      <p class="hint">也可以填已知的官方公告页，让 AI 只读这一页：</p>
      <div class="row">
        <label class="field" style="flex: 1 1 420px">
          <span>官方页面（可选）</span>
          <input v-model.trim="form.seed_url" placeholder="https://…/公告" />
        </label>
      </div>
      <div v-if="message" class="alert">{{ message }}</div>
      <div v-if="error" class="alert alert-error">{{ error }}</div>
    </div>

    <div class="card">
      <div class="card-head">
        <h2 class="card-title">任务记录（{{ total }}）</h2>
        <div class="row" style="gap: 8px">
          <select v-model="filter" class="btn btn-ghost btn-sm" @change="load">
            <option value="">全部</option>
            <option value="queued">排队中</option>
            <option value="running">进行中</option>
            <option value="succeeded">成功</option>
            <option value="blocked">证据不足</option>
            <option value="failed">失败</option>
          </select>
          <button class="btn btn-ghost btn-sm" type="button" :disabled="busy || !status || !status.queued" @click="runAll">
            处理排队（最多 3 条）
          </button>
          <button class="btn btn-ghost btn-sm" type="button" :disabled="busy" @click="load">刷新</button>
        </div>
      </div>
      <table>
        <thead><tr><th>线索</th><th>城市 / 年份</th><th>状态</th><th>结果</th><th>操作</th></tr></thead>
        <tbody>
          <tr v-for="job in jobs" :key="job.id">
            <td>{{ job.target }}<br /><span class="muted">{{ job.kind === 'url' ? '按官方页面' : '按线索搜索' }}</span></td>
            <td>{{ job.city || '—' }} / {{ job.year || '—' }}</td>
            <td>{{ statusLabel(job.status) }}<br /><span class="muted">{{ formatTime(job.created_at) }}</span></td>
            <td>
              <template v-if="job.status === 'succeeded'">已生成待审草稿（{{ job.result?.event_name || '—' }}）</template>
              <template v-else-if="job.error">{{ job.error }}</template>
              <template v-else-if="job.gaps?.length">{{ job.gaps.join('；') }}</template>
              <template v-else>—</template>
            </td>
            <td>
              <button v-if="job.status === 'failed'" class="btn btn-ghost btn-sm" type="button" :disabled="busy" @click="retry(job)">重试</button>
              <button v-else-if="job.status === 'blocked'" class="btn btn-ghost btn-sm" type="button" :disabled="busy" @click="view(job)">看卡在哪</button>
              <button v-else-if="job.status === 'queued'" class="btn btn-ghost btn-sm" type="button" :disabled="busy" @click="run(job)">立即运行</button>
            </td>
          </tr>
          <tr v-if="!jobs.length"><td colspan="5" class="muted">还没有研究任务。</td></tr>
        </tbody>
      </table>
    </div>

    <div v-if="selected" class="card">
      <div class="card-head">
        <h2 class="card-title">{{ selected.target }}</h2>
        <button class="btn btn-ghost btn-sm" type="button" @click="selected = null">关闭</button>
      </div>
      <p><strong>状态：</strong>{{ statusLabel(selected.status) }}　<strong>模型：</strong>{{ selected.model || '—' }}　<strong>用量：</strong>{{ selected.tokens }} tokens</p>
      <p v-if="selected.error" class="alert alert-error">{{ selected.error }}</p>
      <p v-if="selected.gaps?.length"><strong>缺失内容：</strong>{{ selected.gaps.join('；') }}</p>
      <template v-if="selected.page_urls?.length">
        <h3>读过的页面</h3>
        <ul><li v-for="(url, index) in selected.page_urls" :key="index">
          <a :href="url" target="_blank" rel="noopener noreferrer">{{ url }}</a>
        </li></ul>
      </template>
      <pre v-if="selected.result" class="pre">{{ JSON.stringify(selected.result, null, 2) }}</pre>
    </div>
  </div>
</template>

<script>
import {
  createResearchJob, getResearchStatus, listResearchJobs, retryResearchJob,
  runQueuedJobs, runResearchJob
} from '../api/research.js'

const STATUS_LABEL = {
  queued: '排队中',
  running: '研究中',
  succeeded: '已生成草稿',
  blocked: '证据不足',
  failed: '失败'
}

export default {
  name: 'ResearchView',
  data() {
    return {
      status: null,
      jobs: [],
      total: 0,
      filter: '',
      busy: false,
      message: '',
      error: '',
      selected: null,
      form: { target: '', city: '', year: new Date().getFullYear(), seed_url: '' }
    }
  },
  mounted() {
    this.load()
  },
  methods: {
    statusLabel(value) {
      return STATUS_LABEL[value] || value
    },
    // 数据库时间是 UTC，这里换算成本机时间显示，避免"13:38"这种一眼看不懂的时间
    formatTime(value) {
      if (!value) return '—'
      const date = new Date(value)
      if (Number.isNaN(date.getTime())) return value
      const pad = (n) => String(n).padStart(2, '0')
      return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
    },
    async load() {
      this.error = ''
      try {
        this.status = await getResearchStatus()
        const result = await listResearchJobs(this.filter)
        this.jobs = result.items
        this.total = result.total
      } catch (error) { this.error = error.message }
    },
    async start() {
      this.busy = true; this.error = ''; this.message = ''
      try {
        const job = await createResearchJob({
          kind: this.form.seed_url ? 'url' : 'lead',
          target: this.form.target,
          city: this.form.city || null,
          year: this.form.year || null,
          seed_url: this.form.seed_url || null,
          run_now: true
        })
        this.message = describe(job)
        this.selected = job
        this.form.target = ''
        this.form.seed_url = ''
        await this.load()
      } catch (error) { this.error = error.message }
      finally { this.busy = false }
    },
    async run(job) {
      this.busy = true; this.error = ''
      try { this.message = describe(await runResearchJob(job.id)); await this.load() }
      catch (error) { this.error = error.message }
      finally { this.busy = false }
    },
    async retry(job) {
      this.busy = true; this.error = ''
      try { this.message = describe(await retryResearchJob(job.id)); await this.load() }
      catch (error) { this.error = error.message }
      finally { this.busy = false }
    },
    async runAll() {
      this.busy = true; this.error = ''
      try {
        const result = await runQueuedJobs(3)
        this.message = `处理 ${result.processed} 条排队任务。`
        await this.load()
      } catch (error) { this.error = error.message }
      finally { this.busy = false }
    },
    view(job) {
      this.selected = job
    }
  }
}

function describe(job) {
  if (job.status === 'succeeded') return `已生成待审草稿：${job.result?.event_name || job.target}。请到「广东赛事审核」审查。`
  if (job.status === 'blocked') return `证据不足，未生成草稿：${(job.gaps || []).join('；') || job.error || ''}`
  if (job.status === 'failed') return `研究失败：${job.error || '未知原因'}`
  return `任务已${job.status === 'queued' ? '排队' : '提交'}：${job.target}`
}
</script>

<style scoped>
.pre {
  background: #0f172a;
  color: #e2e8f0;
  padding: 12px 14px;
  border-radius: 8px;
  overflow-x: auto;
  font-size: 12px;
  line-height: 1.5;
}
</style>
