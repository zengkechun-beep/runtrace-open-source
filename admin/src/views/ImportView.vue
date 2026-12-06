<template>
  <div>
    <div class="card">
      <div class="card-head">
        <h1 class="card-title">Excel 批量导入</h1>
        <button class="btn btn-ghost btn-sm" style="margin-left: auto" type="button" @click="downloadTemplate">
          下载导入模板
        </button>
      </div>
      <p class="hint">
        导入分两步：先上传文件做预检查（不写入正式数据），确认预览结果后才真正导入。同一个预检查结果只能导入一次，
        token 过期或已使用都需要重新上传。
      </p>

      <div v-if="error" class="alert alert-error">{{ error }}</div>
      <div v-if="info" class="alert alert-info">{{ info }}</div>

      <div class="row">
        <label class="field" style="flex: 1 1 320px">
          <span>选择 .xlsx 文件</span>
          <input type="file" accept=".xlsx" @change="onFileChange" />
        </label>
        <button class="btn btn-primary" type="button" :disabled="!file || prechecking" @click="runPrecheck">
          {{ prechecking ? '预检查中…' : '上传并预检查' }}
        </button>
      </div>
    </div>

    <div v-if="preview" class="card">
      <div class="card-head">
        <h2 class="card-title">预检查结果</h2>
        <span class="tag" :class="preview.ok ? 'tag-ok' : 'tag-danger'">
          {{ preview.ok ? '可以导入' : '存在错误，需修正后重新上传' }}
        </span>
      </div>

      <div class="two-col">
        <div>赛事总数：<strong>{{ preview.summary.event_rows }}</strong></div>
        <div>项目总数：<strong>{{ preview.summary.category_rows }}</strong></div>
        <div>可新增赛事：<strong>{{ preview.summary.importable_events }}</strong></div>
        <div>可新增项目：<strong>{{ preview.summary.importable_categories }}</strong></div>
        <div>疑似重复：<strong>{{ preview.summary.duplicate_events }}</strong></div>
        <div>
          错误：<strong>{{ preview.summary.error_count }}</strong> · 警告：<strong>{{ preview.summary.warning_count }}</strong>
        </div>
      </div>

      <div v-if="preview.duplicates.length" class="card" style="margin-top: 14px; background: #fdf3e3">
        <strong>疑似重复赛事（不会自动导入，请人工处理）</strong>
        <ul class="hint">
          <li v-for="(item, index) in preview.duplicates" :key="index">
            第 {{ item.row }} 行「{{ item.name }}」（{{ item.city }} · {{ item.event_date }}）与现有赛事
            <span v-for="(existing, i) in item.matches" :key="existing.id">
              {{ i ? '、' : '' }}{{ existing.name }}（{{ existing.city }} · {{ existing.start_date }}）
            </span>
          </li>
        </ul>
      </div>

      <div v-if="preview.issues.length" style="margin-top: 14px">
        <strong>问题清单</strong>
        <table>
          <thead>
            <tr>
              <th style="width: 90px">级别</th>
              <th style="width: 90px">工作表</th>
              <th style="width: 70px">行</th>
              <th style="width: 140px">字段</th>
              <th>说明</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="(issue, index) in preview.issues" :key="index">
              <td>
                <span class="tag" :class="issue.level === 'error' ? 'tag-danger' : 'tag-warn'">
                  {{ issue.level === 'error' ? '错误' : '警告' }}
                </span>
              </td>
              <td>{{ issue.sheet || '—' }}</td>
              <td>{{ issue.row || '—' }}</td>
              <td>{{ issue.field || '—' }}</td>
              <td>{{ issue.message }}</td>
            </tr>
          </tbody>
        </table>
        <button class="btn btn-ghost btn-sm" style="margin-top: 10px" type="button" @click="downloadIssuesReport">
          下载错误报告
        </button>
      </div>

      <div class="row" style="margin-top: 16px">
        <button class="btn btn-primary" type="button" :disabled="!preview.ok || importing || consumed" @click="runImport">
          {{ importing ? '导入中…' : '确认导入' }}
        </button>
        <span class="hint">token 有效期 15 分钟，导入成功后立即失效。</span>
      </div>
    </div>

    <div v-if="result" class="card">
      <div class="card-head">
        <h2 class="card-title">导入结果</h2>
      </div>
      <div class="two-col">
        <div>新增赛事：<strong>{{ result.created_events }}</strong></div>
        <div>新增项目：<strong>{{ result.created_categories }}</strong></div>
        <div>跳过赛事（疑似重复）：<strong>{{ result.skipped_events }}</strong></div>
        <div>失败：<strong>{{ result.failed_events }}</strong></div>
      </div>
      <div v-if="result.issues && result.issues.length" style="margin-top: 12px">
        <strong>失败明细</strong>
        <table>
          <thead>
            <tr>
              <th style="width: 90px">行</th>
              <th style="width: 140px">字段</th>
              <th>说明</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="(issue, index) in result.issues" :key="index">
              <td>{{ issue.row || '—' }}</td>
              <td>{{ issue.field || '—' }}</td>
              <td>{{ issue.message }}</td>
            </tr>
          </tbody>
        </table>
        <button class="btn btn-ghost btn-sm" style="margin-top: 10px" type="button" @click="downloadErrorReport">
          下载错误报告
        </button>
      </div>
    </div>
  </div>
</template>

<script>
import { confirmImport, precheckImport } from '../api/events.js'
import { getAdminKey } from '../api/client.js'

export default {
  name: 'ImportView',
  data() {
    return {
      file: null,
      prechecking: false,
      importing: false,
      consumed: false,
      preview: null,
      result: null,
      error: '',
      info: ''
    }
  },
  methods: {
    async downloadTemplate() {
      this.error = ''
      this.info = ''
      try {
        const key = getAdminKey()
        const response = await fetch('/api/v1/admin/import/template', {
          headers: key ? { 'X-Admin-Key': key } : {}
        })
        if (!response.ok) throw new Error(`下载模板失败（HTTP ${response.status}）`)
        const blob = await response.blob()
        const url = URL.createObjectURL(blob)
        const link = document.createElement('a')
        link.href = url
        link.download = 'runtrace-event-import-template.xlsx'
        link.click()
        URL.revokeObjectURL(url)
        this.info = '模板已开始下载'
      } catch (error) {
        this.error = error.message || '下载模板失败'
      }
    },
    saveJsonAs(payload, filename) {
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' })
      const url = URL.createObjectURL(blob)
      const link = document.createElement('a')
      link.href = url
      link.download = filename
      link.click()
      URL.revokeObjectURL(url)
    },
    onFileChange(event) {
      const files = event.target.files
      this.file = files && files.length ? files[0] : null
      this.preview = null
      this.result = null
      this.consumed = false
      this.info = ''
    },
    async runPrecheck() {
      if (!this.file) return
      this.error = ''
      this.info = ''
      this.preview = null
      this.result = null
      this.prechecking = true
      try {
        this.preview = await precheckImport(this.file)
        this.info = '预检查完成，结果仅暂存在服务端内存，未写入正式数据'
      } catch (error) {
        this.error = error.message || '预检查失败'
      } finally {
        this.prechecking = false
      }
    },
    async runImport() {
      if (!this.preview || !this.preview.token) return
      this.error = ''
      this.info = ''
      this.importing = true
      try {
        this.result = await confirmImport(this.preview.token)
        this.consumed = true
        this.info = '导入已完成，token 已失效'
      } catch (error) {
        this.error = error.message || '导入失败'
        if (error.code === 'IMPORT_TOKEN_CONSUMED' || error.code === 'IMPORT_TOKEN_EXPIRED') {
          this.consumed = true
        }
      } finally {
        this.importing = false
      }
    },
    downloadErrorReport() {
      if (!this.result) return
      this.saveJsonAs(this.result, 'runtrace-import-result.json')
    },
    downloadIssuesReport() {
      if (!this.preview) return
      const payload = {
        filename: this.preview.filename,
        checked_at: new Date().toISOString(),
        summary: this.preview.summary,
        issues: this.preview.issues,
        duplicates: this.preview.duplicates
      }
      this.saveJsonAs(payload, 'runtrace-import-issues.json')
    }
  }
}
</script>
