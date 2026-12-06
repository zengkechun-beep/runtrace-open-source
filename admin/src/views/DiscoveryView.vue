<template>
  <div>
    <div class="card">
      <h1 class="card-title">广东赛事审核</h1>
      <p class="hint">AI 负责搜集与核对广东赛事、项目和来源；你只需检查完整草稿，决定发布或退回。未补齐证据的线索不能发布。</p>
      <details v-if="coverage">
        <summary>广东城市收集进度：{{ coverage.cities_with_records }} / {{ coverage.total_cities }} 个城市已有资料</summary>
        <p class="hint">有记录表示已经收集到赛事，不代表该城市已查全；空白城市仍需 AI 继续查找。</p>
        <table><thead><tr><th>城市</th><th>已发布</th><th>完整待审草稿</th><th>待补齐线索</th></tr></thead>
          <tbody><tr v-for="city in coverage.items" :key="city.city">
            <td>{{ city.city }}</td><td>{{ city.published }}</td><td>{{ city.drafts }}</td><td>{{ city.leads }}</td>
          </tr></tbody>
        </table>
      </details>
      <details>
      <summary class="hint">来源维护（供 AI/维护人员使用，审查时无需填写）</summary>
      <p class="hint">公开 HTTPS 赛事日历页可以定期扫描；扫描只产生线索，仍需 AI 核实和补齐草稿。</p>
      <div class="row">
        <label class="field" style="flex: 1 1 380px">
          <span>赛事日历页面</span>
          <input v-model.trim="source.url" type="url" placeholder="https://官方站点/赛事日历" />
        </label>
        <label class="field">
          <span>来源名称</span>
          <input v-model.trim="source.source_name" placeholder="例如赛事主办方" />
        </label>
        <button class="btn btn-primary" type="button" :disabled="busy || !source.url || !source.source_name" @click="scan">
          {{ busy ? '扫描中…' : '扫描页面' }}
        </button>
        <button class="btn btn-ghost" type="button" :disabled="busy || !source.url || !source.source_name" @click="saveSource">保存为定期来源</button>
      </div>
      <p class="hint">页面需可直接访问 HTML；动态加载的列表、需登录的站点及跨域链接暂不支持。不要把管理密钥填入来源网址。</p>
      <div class="card-head" style="margin-top: 18px">
        <h2 class="card-title">已登记来源</h2>
        <button class="btn btn-ghost btn-sm" type="button" :disabled="busy || !sources.some(item => item.enabled)" @click="scanAll">立即扫描全部</button>
      </div>
      <table>
        <tbody>
          <tr v-for="item in sources" :key="item.id">
            <td><a :href="item.url" target="_blank" rel="noopener noreferrer">{{ item.name }}</a></td>
            <td class="muted">{{ item.last_scanned_at || '尚未扫描' }}</td>
            <td>{{ item.last_error || '—' }}</td>
            <td><button class="btn btn-ghost btn-sm" type="button" :disabled="busy" @click="toggleSource(item)">{{ item.enabled ? '暂停' : '启用' }}</button></td>
          </tr>
          <tr v-if="!sources.length"><td colspan="4" class="muted">还没有登记定期来源。</td></tr>
        </tbody>
      </table>
      </details>
      <div v-if="message" class="alert">{{ message }}</div>
      <div v-if="error" class="alert alert-error">{{ error }}</div>
    </div>

    <div class="card">
      <div class="card-head">
        <h2 class="card-title">待审查草稿与线索（{{ total }}）</h2>
        <button class="btn btn-ghost btn-sm" type="button" :disabled="busy" @click="load">刷新</button>
      </div>
      <table>
        <thead><tr><th>赛事</th><th>日期 / 城市</th><th>来源</th><th>准备情况</th><th>操作</th></tr></thead>
        <tbody>
          <tr v-for="candidate in candidates" :key="candidate.id">
            <td><a :href="candidate.url" target="_blank" rel="noopener noreferrer">{{ candidate.name }}</a></td>
            <td>{{ candidate.start_date || '待核实' }} / {{ candidate.city || '待核实' }}<br /><span class="muted">{{ candidate.proposal ? eventStatusLabel(candidate.proposal.event_status) : '状态待核实' }}</span></td>
            <td>{{ candidate.source_name }}</td>
            <td>{{ candidate.proposal && candidate.evidence?.length ? '完整草稿 · 待你审查' : '线索 · 待 AI 补齐' }}</td>
            <td><button class="btn btn-ghost btn-sm" type="button" @click="select(candidate)">查看</button></td>
          </tr>
          <tr v-if="!candidates.length"><td colspan="5" class="muted">目前没有待审查草稿。</td></tr>
        </tbody>
      </table>
    </div>

    <div v-if="selected" class="card">
      <h2 class="card-title">{{ selected.proposal?.name || selected.name }}</h2>
      <p v-if="!selected.proposal" class="hint">这是尚未完成整理的线索，AI 会补齐赛事项目和来源证据。你现在不需要填写，也不能发布。</p>
      <template v-else>
        <p><strong>举办日期：</strong>{{ selected.proposal.start_date }}　<strong>城市：</strong>{{ selected.proposal.province }} {{ selected.proposal.city }}　<strong>状态：</strong>{{ eventStatusLabel(selected.proposal.event_status) }}</p>
        <p><strong>地点：</strong>{{ selected.proposal.venue || '待核实' }}　<strong>主办方：</strong>{{ selected.proposal.organizer || '待核实' }}</p>
        <p v-if="selected.proposal.description" class="hint">{{ selected.proposal.description }}</p>
        <p v-if="selected.proposal.official_url"><strong>官方链接：</strong><a :href="selected.proposal.official_url" target="_blank" rel="noopener noreferrer">{{ selected.proposal.official_url }}</a></p>
        <p v-else class="hint">没有单独的官网地址：发布时会自动使用下方「来源证据」里的第一条官方链接作为赛事官网。</p>
        <h3>比赛项目</h3>
        <table><thead><tr><th>名称</th><th>距离</th><th>起点</th><th>终点</th><th>名额</th><th>费用</th><th>报名状态</th></tr></thead>
          <tbody><tr v-for="(category, index) in selected.proposal.categories" :key="index">
            <td>{{ category.name }}</td><td>{{ category.distance_km }} km</td>
            <td>{{ category.start_venue || '待核实' }}</td><td>{{ category.finish_venue || '待核实' }}</td>
            <td>{{ category.participant_limit ?? '待核实' }}</td><td>{{ category.registration_fee ?? '待核实' }}</td>
            <td>{{ category.registration_status || '未核实' }}</td>
          </tr></tbody>
        </table>
        <h3>起终点周边（住 / 吃 / 交通 / 逛）</h3>
        <p v-if="!selected.proposal.nearby_places?.length" class="hint">尚无经核实的周边地点；不提供未经核对的商家推荐。</p>
        <table v-else><thead><tr><th>位置</th><th>类型</th><th>名称</th><th>地址 / 距离</th><th>核对说明</th><th>来源</th></tr></thead>
          <tbody><tr v-for="(place, index) in selected.proposal.nearby_places" :key="index">
            <td>{{ place.anchor === 'start' ? '起点' : '终点' }}{{ place.category_name ? ` · ${place.category_name}` : '' }}</td>
            <td>{{ kindLabel(place.kind) }}</td>
            <td>{{ place.name }}</td>
            <td>{{ place.address || '地址待核实' }}{{ place.distance_m == null ? '' : ` · 约${place.distance_m}米` }}</td>
            <td>{{ place.note || '—' }}</td>
            <td><a :href="place.source_url" target="_blank" rel="noopener noreferrer">查看来源</a></td>
          </tr></tbody>
        </table>
        <h3>来源证据</h3>
        <ul><li v-for="(item, index) in selected.evidence || []" :key="index">
          <a :href="item.url" target="_blank" rel="noopener noreferrer">{{ item.kind }}：{{ item.summary }}</a>
        </li></ul>
        <label class="confirm"><input v-model="decision.confirmed" type="checkbox" /> 我已审查完整草稿和来源证据，同意发布到手机</label>
      </template>
      <div class="row" style="margin-top: 12px">
        <button v-if="selected.proposal" class="btn btn-primary" type="button" :disabled="busy || !ready" @click="publish">审查通过并发布</button>
        <input v-model.trim="decision.note" placeholder="退回原因（退回时填写）" style="min-width: 260px" />
        <button class="btn btn-danger" type="button" :disabled="busy || !decision.note" @click="reject">退回</button>
        <button class="btn btn-ghost" type="button" @click="selected = null">取消</button>
      </div>
    </div>

    <div class="card">
      <div class="card-head">
        <h2 class="card-title">已发布赛事的周边资料待审核（{{ nearbyDrafts.length }}）</h2>
        <button class="btn btn-ghost btn-sm" type="button" :disabled="busy" @click="loadNearby">刷新</button>
      </div>
      <p class="hint">AI 补充的起终点酒店和美食在这里单独审查；通过前不会同步到 App，相册仍只保存在用户手机。</p>
      <table><tbody>
        <tr v-for="draft in nearbyDrafts" :key="draft.id">
          <td>{{ draft.event_name }} · {{ draft.city }}</td>
          <td>{{ draft.places.length }} 条周边资料</td>
          <td><button class="btn btn-ghost btn-sm" @click="selectNearby(draft)">查看</button></td>
        </tr>
        <tr v-if="!nearbyDrafts.length"><td colspan="3" class="muted">目前没有待审核的周边资料。</td></tr>
      </tbody></table>
    </div>

    <div v-if="selectedNearby" class="card">
      <h2 class="card-title">{{ selectedNearby.event_name }} · 周边资料</h2>
      <table><thead><tr><th>位置</th><th>类别</th><th>名称</th><th>地址 / 距离</th><th>核对说明</th><th>来源</th></tr></thead>
        <tbody><tr v-for="(place, index) in selectedNearby.places" :key="index">
          <td>{{ place.anchor === 'start' ? '起点' : '终点' }}{{ place.category_name ? ` · ${place.category_name}` : '' }}</td>
          <td>{{ kindLabel(place.kind) }}</td>
          <td>{{ place.name }}</td>
          <td>{{ place.address || '地址待核实' }}{{ place.distance_m == null ? '' : ` · 约${place.distance_m}米` }}</td>
          <td>{{ place.note || '—' }}</td>
          <td><a :href="place.source_url" target="_blank" rel="noopener noreferrer">查看来源</a></td>
        </tr></tbody>
      </table>
      <label class="confirm"><input v-model="nearbyDecision.confirmed" type="checkbox" /> 我已核对各地点和来源，同意更新到赛事</label>
      <div class="row" style="margin-top: 12px">
        <button class="btn btn-primary" type="button" :disabled="busy || !nearbyDecision.confirmed" @click="publishNearby">审查通过并更新</button>
        <input v-model.trim="nearbyDecision.note" placeholder="退回原因（退回时填写）" style="min-width: 260px" />
        <button class="btn btn-danger" type="button" :disabled="busy || !nearbyDecision.note" @click="rejectNearby">退回</button>
        <button class="btn btn-ghost" type="button" @click="selectedNearby = null">取消</button>
      </div>
    </div>
  </div>
</template>

<script>
import {
  getGuangdongCoverage, listCandidates, listNearbyDrafts, listSources, publishNearbyDraft, publishReviewedCandidate,
  registerSource, rejectCandidate, rejectNearbyDraft, scanRegistered, scanSource, setSourceEnabled
} from '../api/discovery.js'

export default {
  name: 'DiscoveryView',
  data() {
    return {
      source: { url: '', source_name: '' }, sources: [], candidates: [], total: 0,
      selected: null, decision: { confirmed: false, note: '' }, busy: false, error: '', message: '',
      nearbyDrafts: [], selectedNearby: null, nearbyDecision: { confirmed: false, note: '' }, coverage: null
    }
  },
  computed: {
    ready() {
      return this.decision.confirmed && this.selected?.proposal && this.selected?.evidence?.length
    }
  },
  mounted() { this.load(); this.loadSources(); this.loadNearby() },
  methods: {
    kindLabel(kind) {
      return { hotel: '住', food: '吃', transport: '交通', sightseeing: '逛' }[kind] || kind
    },
    eventStatusLabel(value) {
      return { upcoming: '待举办', ongoing: '进行中', completed: '已结束',
        postponed: '延期', cancelled: '已取消' }[value] || value
    },
    async load() {
      this.error = ''
      try {
        const result = await listCandidates()
        this.candidates = result.items
        this.total = result.total
        this.coverage = await getGuangdongCoverage()
      } catch (error) { this.error = error.message }
    },
    async loadSources() {
      try { this.sources = await listSources() }
      catch (error) { this.error = error.message }
    },
    async loadNearby() {
      try { this.nearbyDrafts = await listNearbyDrafts() }
      catch (error) { this.error = error.message }
    },
    selectNearby(draft) {
      this.selectedNearby = draft
      this.nearbyDecision = { confirmed: false, note: '' }
      this.message = ''
      this.error = ''
    },
    async publishNearby() {
      this.busy = true; this.error = ''; this.message = ''
      try {
        await publishNearbyDraft(this.selectedNearby.id)
        this.selectedNearby = null
        this.message = '已更新正式赛事的周边信息；手机下次同步时可获取。'
        await this.loadNearby()
      } catch (error) { this.error = error.message }
      finally { this.busy = false }
    },
    async rejectNearby() {
      this.busy = true; this.error = ''; this.message = ''
      try {
        await rejectNearbyDraft(this.selectedNearby.id, this.nearbyDecision.note)
        this.selectedNearby = null
        this.message = '已退回周边资料，不会同步到手机。'
        await this.loadNearby()
      } catch (error) { this.error = error.message }
      finally { this.busy = false }
    },
    select(candidate) {
      this.selected = candidate
      this.decision = { confirmed: false, note: '' }
      this.message = ''
      this.error = ''
    },
    async scan() {
      this.busy = true; this.error = ''; this.message = ''
      try {
        const result = await scanSource(this.source.url, this.source.source_name)
        this.message = `扫描发现 ${result.found} 条，新增待核实候选 ${result.added} 条。`
        this.candidates = result.candidates.items
        this.total = result.candidates.total
      } catch (error) { this.error = error.message }
      finally { this.busy = false }
    },
    async saveSource() {
      this.busy = true; this.error = ''; this.message = ''
      try {
        await registerSource(this.source.url, this.source.source_name)
        await this.loadSources()
        this.message = '来源已保存；可立即扫描，之后服务器会定期检查。'
      } catch (error) { this.error = error.message }
      finally { this.busy = false }
    },
    async toggleSource(item) {
      this.busy = true; this.error = ''
      try { await setSourceEnabled(item.id, !item.enabled); await this.loadSources() }
      catch (error) { this.error = error.message }
      finally { this.busy = false }
    },
    async scanAll() {
      this.busy = true; this.error = ''; this.message = ''
      try {
        const result = await scanRegistered()
        this.message = `已扫描登记来源：发现 ${result.found} 条，新增 ${result.added} 条。`
        this.candidates = result.candidates.items
        this.total = result.candidates.total
        await this.loadSources()
      } catch (error) { this.error = error.message }
      finally { this.busy = false }
    },
    async publish() {
      this.busy = true; this.error = ''; this.message = ''
      try {
        await publishReviewedCandidate(this.selected.id)
        this.message = '已发布到赛事库；手机下次同步时可获取。'
        this.selected = null
        await this.load()
      } catch (error) { this.error = error.message }
      finally { this.busy = false }
    },
    async reject() {
      this.busy = true; this.error = ''; this.message = ''
      try {
        await rejectCandidate(this.selected.id, this.decision.note)
        this.message = '已拒绝；该候选不会发布。'
        this.selected = null
        await this.load()
      } catch (error) { this.error = error.message }
      finally { this.busy = false }
    }
  }
}
</script>

<style scoped>
.confirm { display: flex; align-items: center; gap: 8px; margin-top: 14px; }
.confirm input { width: auto; }
</style>
