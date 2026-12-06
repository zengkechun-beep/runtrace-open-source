<template>
  <div>
    <div class="card">
      <div class="card-head">
        <h1 class="card-title">{{ isCreate ? '新建赛事' : '编辑赛事' }}</h1>
        <button class="btn btn-ghost btn-sm" type="button" @click="$router.push('/events')">
          返回列表
        </button>
        <span v-if="!isCreate" class="muted" style="margin-left: auto">
          sync_version {{ detail.sync_version }} · {{ detail.deleted_at ? '已停用' : '启用中' }}
        </span>
      </div>

      <div v-if="error" class="alert alert-error">{{ error }}</div>
      <div v-if="success" class="alert alert-ok">{{ success }}</div>

      <div class="two-col">
        <label class="field field-full">
          <span>赛事名称 *</span>
          <input v-model="form.name" placeholder="例如 2026 广州马拉松" />
        </label>
        <label class="field">
          <span>省份</span>
          <input v-model="form.province" placeholder="广东" />
        </label>
        <label class="field">
          <span>城市 *</span>
          <input v-model="form.city" placeholder="广州" />
        </label>
        <label class="field">
          <span>举办地点</span>
          <input v-model="form.venue" placeholder="天河体育中心" />
        </label>
        <label class="field">
          <span>主办方</span>
          <input v-model="form.organizer" placeholder="广州市体育局" />
        </label>
        <label class="field">
          <span>举办日期 *</span>
          <input v-model="form.start_date" type="date" />
        </label>
        <label class="field">
          <span>结束日期</span>
          <input v-model="form.end_date" type="date" />
        </label>
        <label class="field">
          <span>赛事报名开始</span>
          <input v-model="form.registration_start" type="datetime-local" />
        </label>
        <label class="field">
          <span>赛事报名截止</span>
          <input v-model="form.registration_end" type="datetime-local" />
        </label>
        <label class="field">
          <span>赛事状态 *</span>
          <select v-model="form.event_status">
            <option v-for="option in EVENT_STATUS_OPTIONS" :key="option.value" :value="option.value">
              {{ option.label }}
            </option>
          </select>
        </label>
        <label class="field">
          <span>核实状态 *</span>
          <select v-model="form.verification_status">
            <option v-for="(label, value) in VERIFICATION_LABELS" :key="value" :value="value">
              {{ label }}
            </option>
          </select>
        </label>
        <label class="field">
          <span>数据来源 *</span>
          <select v-model="form.source">
            <option v-for="option in SOURCE_OPTIONS" :key="option.value" :value="option.value">
              {{ option.label }}
            </option>
          </select>
        </label>
        <label class="field">
          <span>来源名称</span>
          <input v-model="form.source_name" placeholder="例如 广州马拉松官网" />
        </label>
        <label class="field field-full">
          <span>来源链接</span>
          <input v-model="form.source_url" placeholder="https://" />
        </label>
        <label class="field">
          <span>官网</span>
          <input v-model="form.official_url" placeholder="https://" />
        </label>
        <label class="field">
          <span>官方报名链接</span>
          <input v-model="form.registration_url" placeholder="https://" />
        </label>
        <label class="field field-full">
          <span>封面图片地址</span>
          <input v-model="form.cover_image" placeholder="https://" />
        </label>
        <label class="field field-full">
          <span>赛事简介</span>
          <textarea v-model="form.description" placeholder="用于后台与后续 App 展示的赛事简介"></textarea>
        </label>
      </div>

      <div class="row" style="margin-top: 16px">
        <button class="btn btn-primary" type="button" :disabled="saving" @click="save">
          {{ saving ? '保存中…' : isCreate ? '创建赛事' : '保存修改' }}
        </button>
        <span v-if="!isCreate" class="hint">
          最后核实时间：{{ detail.last_verified_at ? formatTime(detail.last_verified_at) : '未核实' }}
          （普通编辑不会刷新该时间）
        </span>
      </div>
    </div>

    <div v-if="!isCreate" class="card">
      <div class="card-head">
        <h2 class="card-title">核实状态</h2>
        <span class="muted">人工核对官方信息后在此确认</span>
      </div>
      <div class="row">
        <label class="field">
          <span>核实结论</span>
          <select v-model="verifyForm.status">
            <option value="official_confirmed">官方确认</option>
            <option value="pending">待核实</option>
            <option value="possibly_outdated">可能过期</option>
          </select>
        </label>
        <label class="field" style="flex: 1 1 320px">
          <span>核实备注（可选）</span>
          <input v-model="verifyForm.note" placeholder="例如：已核对 2026-11-17 官网公告" />
        </label>
        <button class="btn btn-ghost" type="button" :disabled="verifying" @click="submitVerify">
          {{ verifying ? '提交中…' : '记录本次核实' }}
        </button>
      </div>
    </div>

    <div v-if="!isCreate" class="card">
      <div class="card-head">
        <h2 class="card-title">比赛项目</h2>
        <span class="muted">
          共 {{ categories.length }} 项
          <template v-if="deletedCategoryCount">（已停用 {{ deletedCategoryCount }} 项）</template>
        </span>
        <button class="btn btn-primary btn-sm" style="margin-left: auto" type="button" @click="addDraft">
          新增项目
        </button>
      </div>
      <p class="hint">
        停用项目为软删除：服务端保留记录，App 会依据本地是否有收藏/报名/完赛记录决定保留还是清理，因此不会破坏用户数据。
      </p>
      <table>
        <thead>
          <tr>
            <th>项目名称</th>
            <th>距离 (km)</th>
            <th>费用 (元)</th>
            <th>名额</th>
            <th>报名开始</th>
            <th>报名截止</th>
            <th>项目状态</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="category in categories" :key="category.key">
            <td>
              <input v-model="category.name" style="width: 120px" />
              <div v-if="category.deleted_at" class="tag tag-danger" style="margin-top: 4px">已停用</div>
            </td>
            <td><input v-model="category.distance_km" type="number" step="0.001" style="width: 96px" /></td>
            <td><input v-model="category.registration_fee" type="number" step="1" style="width: 88px" /></td>
            <td><input v-model="category.participant_limit" type="number" step="1" style="width: 88px" /></td>
            <td><input v-model="category.registration_start" type="datetime-local" /></td>
            <td><input v-model="category.registration_end" type="datetime-local" /></td>
            <td>
              <select v-model="category.registration_status" style="width: 130px">
                <option v-for="option in REGISTRATION_STATUS_OPTIONS" :key="option.value" :value="option.value">
                  {{ option.label }}
                </option>
              </select>
            </td>
            <td style="text-align: right; white-space: nowrap">
              <button
                class="btn btn-sm btn-ghost"
                type="button"
                :disabled="category.saving || category.deleted_at"
                @click="saveCategory(category)"
              >
                {{ category.isNew ? '创建' : '保存' }}
              </button>
              <button
                v-if="!category.isNew && !category.deleted_at"
                class="btn btn-sm btn-danger"
                style="margin-left: 6px"
                type="button"
                :disabled="category.saving"
                @click="removeCategory(category)"
              >
                停用
              </button>
            </td>
          </tr>
          <tr v-if="categories.length === 0">
            <td colspan="8" class="muted">还没有比赛项目，先新增一个。</td>
          </tr>
        </tbody>
      </table>
    </div>
  </div>
</template>

<script>
import {
  EVENT_STATUS_OPTIONS,
  REGISTRATION_STATUS_OPTIONS,
  SOURCE_OPTIONS,
  VERIFICATION_LABELS,
  createCategory,
  createEvent,
  deleteCategory,
  getEvent,
  listCategories,
  updateCategory,
  updateEvent,
  verifyEvent
} from '../api/events.js'

function emptyForm() {
  return {
    name: '',
    province: '广东',
    city: '',
    venue: '',
    organizer: '',
    start_date: '',
    end_date: '',
    registration_start: '',
    registration_end: '',
    event_status: 'upcoming',
    verification_status: 'pending',
    source: 'manual',
    source_name: '',
    source_url: '',
    official_url: '',
    registration_url: '',
    cover_image: '',
    description: ''
  }
}

function toLocalInput(value) {
  if (!value) return ''
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  const pad = (n) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`
}

function toIso(value) {
  if (!value) return null
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return null
  return date.toISOString()
}

let draftSeed = 0

export default {
  name: 'EventFormView',
  data() {
    return {
      VERIFICATION_LABELS,
      SOURCE_OPTIONS,
      EVENT_STATUS_OPTIONS,
      REGISTRATION_STATUS_OPTIONS,
      form: emptyForm(),
      detail: {},
      categories: [],
      deletedCategoryCount: 0,
      loading: false,
      saving: false,
      verifying: false,
      error: '',
      success: '',
      verifyForm: { status: 'official_confirmed', note: '' }
    }
  },
  computed: {
    isCreate() {
      return !this.$route.params.id
    }
  },
  created() {
    if (!this.isCreate) this.load()
  },
  methods: {
    formatTime(value) {
      if (!value) return '—'
      return String(value).replace('T', ' ').replace(/\..*$/, '').replace('Z', '')
    },
    async load() {
      this.loading = true
      this.error = ''
      try {
        const detail = await getEvent(this.$route.params.id)
        this.detail = detail
        this.form = {
          name: detail.name || '',
          province: detail.province || '',
          city: detail.city || '',
          venue: detail.venue || '',
          organizer: detail.organizer || '',
          start_date: detail.start_date || '',
          end_date: detail.end_date || '',
          registration_start: toLocalInput(detail.registration_start),
          registration_end: toLocalInput(detail.registration_end),
          event_status: detail.event_status || 'upcoming',
          verification_status: detail.verification_status || 'pending',
          source: detail.source || 'manual',
          source_name: detail.source_name || '',
          source_url: detail.source_url || '',
          official_url: detail.official_url || '',
          registration_url: detail.registration_url || '',
          cover_image: detail.cover_image || '',
          description: detail.description || ''
        }
        this.verifyForm.status = detail.verification_status || 'official_confirmed'
        const all = await listCategories(this.$route.params.id)
        this.categories = all.map((item) => this.toCategoryDraft(item))
        this.deletedCategoryCount = all.filter((item) => item.deleted_at).length
      } catch (error) {
        this.error = error.message || '加载赛事失败'
        if (error.status === 401) this.$router.push({ name: 'login' })
      } finally {
        this.loading = false
      }
    },
    toCategoryDraft(item) {
      return {
        key: item.id || `draft-${++draftSeed}`,
        id: item.id,
        isNew: !item.id,
        name: item.name || '',
        distance_km: item.distance_km ?? '',
        registration_fee: item.registration_fee ?? '',
        participant_limit: item.participant_limit ?? '',
        registration_start: toLocalInput(item.registration_start),
        registration_end: toLocalInput(item.registration_end),
        registration_status: item.registration_status || 'not_started',
        deleted_at: item.deleted_at || null,
        saving: false
      }
    },
    buildPayload() {
      const payload = {
        name: this.form.name.trim(),
        province: this.form.province.trim() || null,
        city: this.form.city.trim(),
        venue: this.form.venue.trim() || null,
        organizer: this.form.organizer.trim() || null,
        start_date: this.form.start_date,
        end_date: this.form.end_date || this.form.start_date,
        event_status: this.form.event_status,
        verification_status: this.form.verification_status,
        source: this.form.source,
        source_name: this.form.source_name.trim() || null,
        source_url: this.form.source_url.trim() || null,
        official_url: this.form.official_url.trim() || null,
        registration_url: this.form.registration_url.trim() || null,
        cover_image: this.form.cover_image.trim() || null,
        description: this.form.description.trim() || null,
        registration_start: toIso(this.form.registration_start),
        registration_end: toIso(this.form.registration_end)
      }
      return payload
    },
    async save() {
      this.error = ''
      this.success = ''
      if (!this.form.name.trim()) {
        this.error = '赛事名称不能为空'
        return
      }
      if (!this.form.city.trim()) {
        this.error = '举办城市不能为空'
        return
      }
      if (!this.form.start_date) {
        this.error = '请选择举办日期'
        return
      }
      this.saving = true
      try {
        if (this.isCreate) {
          const created = await createEvent(this.buildPayload())
          this.success = '赛事已创建，接下来可以添加比赛项目'
          this.$router.replace(`/events/${created.id}`)
          await this.load()
        } else {
          await updateEvent(this.$route.params.id, this.buildPayload())
          this.success = '赛事已保存'
          await this.load()
        }
      } catch (error) {
        this.error = error.message || '保存失败'
      } finally {
        this.saving = false
      }
    },
    async submitVerify() {
      this.error = ''
      this.success = ''
      this.verifying = true
      try {
        await verifyEvent(this.$route.params.id, this.verifyForm.status, this.verifyForm.note)
        this.success = '核实状态已更新'
        this.verifyForm.note = ''
        await this.load()
      } catch (error) {
        this.error = error.message || '核实失败'
      } finally {
        this.verifying = false
      }
    },
    addDraft() {
      this.categories.unshift(this.toCategoryDraft({}))
    },
    buildCategoryPayload(category) {
      return {
        name: String(category.name || '').trim(),
        distance_km: Number(category.distance_km),
        registration_fee:
          category.registration_fee === '' || category.registration_fee === null
            ? null
            : Number(category.registration_fee),
        participant_limit:
          category.participant_limit === '' || category.participant_limit === null
            ? null
            : Number(category.participant_limit),
        registration_start: toIso(category.registration_start),
        registration_end: toIso(category.registration_end),
        registration_status: category.registration_status || 'not_started'
      }
    },
    async saveCategory(category) {
      this.error = ''
      this.success = ''
      if (!String(category.name || '').trim()) {
        this.error = '项目名称不能为空'
        return
      }
      if (!Number.isFinite(Number(category.distance_km)) || Number(category.distance_km) < 0) {
        this.error = '项目距离必须是非负数字'
        return
      }
      category.saving = true
      try {
        if (category.isNew) {
          await createCategory(this.$route.params.id, this.buildCategoryPayload(category))
          this.success = '项目已创建'
        } else {
          await updateCategory(category.id, this.buildCategoryPayload(category))
          this.success = '项目已保存'
        }
        await this.load()
      } catch (error) {
        this.error = error.message || '项目保存失败'
        category.saving = false
      }
    },
    async removeCategory(category) {
      if (!window.confirm(`确认停用项目「${category.name}」？停用后 App 将不再展示该项目，但用户已有记录会保留。`)) {
        return
      }
      category.saving = true
      try {
        await deleteCategory(category.id)
        this.success = '项目已停用'
        await this.load()
      } catch (error) {
        this.error = error.message || '停用失败'
        category.saving = false
      }
    }
  }
}
</script>
