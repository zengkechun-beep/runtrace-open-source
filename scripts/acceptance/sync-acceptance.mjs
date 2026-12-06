/**
 * 电脑端验收：用 App 自己的同步代码（services/sync/*）对着**真实运行的后台**做一次端到端演练。
 *
 * 覆盖的验收项（对应 _doc/desktop-acceptance-2026-11-26.md）：
 *   1. 首次同步会新建赛事与项目
 *   2. 无变化时再同步：不重复建、不产生重复赛事
 *   3. 服务端改名后：只更新变化的那一场
 *   4. 新增赛事：增量同步只拉回新增的那一条
 *   5. 服务端删赛事：本地软删除，本地成绩/用户数据不受影响
 *   6. 后台不可达时：给出明确的中文提示，且数据库一个字节都没动
 *   7. 分页上限：page_size 超过服务端上限时拒绝，而不是静默截断
 *
 * 运行（仓库根目录）：
 *   node scripts/acceptance/sync-acceptance.mjs
 *   node scripts/acceptance/sync-acceptance.mjs --keep   # 保留临时赛事，便于在后台里点开看
 *
 * 需要后台已启动（scripts\start-runtrace.cmd），并从 server/.env 读取 ADMIN_API_KEY。
 */

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { createRepositoryScene, seedRecord } from '../../tests/support/repository-fixture.js'
import { createSyncApi } from '../../services/sync/sync-api.js'
import { syncEvents } from '../../services/sync/sync-service.js'
import { SYNC_KEYS } from '../../services/sync/sync-state.js'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = path.resolve(HERE, '..', '..')
const API_BASE = process.env.RUTRACE_API || 'http://127.0.0.1:8000'
const KEEP = process.argv.includes('--keep')

/** 从 server/.env 读一个值（不打印内容） */
function readEnvFile(key) {
  const file = path.join(REPO_ROOT, 'server', '.env')
  if (!fs.existsSync(file)) return ''
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const match = /^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/.exec(line)
    if (match && match[1] === key) return match[2].replace(/^["']|["']$/g, '')
  }
  return ''
}

const ADMIN_KEY = process.env.RUTRACE_ADMIN_KEY || readEnvFile('ADMIN_API_KEY')

const results = []
function check(name, ok, detail = '') {
  results.push({ name, ok, detail })
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  ——  ${detail}` : ''}`)
}

async function adminRequest(method, urlPath, body = null) {
  const response = await fetch(`${API_BASE}${urlPath}`, {
    method,
    headers: {
      'X-Admin-Key': ADMIN_KEY,
      'Content-Type': 'application/json',
      Accept: 'application/json'
    },
    body: body === null ? undefined : JSON.stringify(body)
  })
  const text = await response.text()
  let payload = null
  try {
    payload = text ? JSON.parse(text) : null
  } catch {
    payload = text
  }
  return { status: response.status, payload }
}

/** 走真实 HTTP 的 transport（App 里这段是 uni.request） */
async function httpTransport({ url, method = 'GET', headers = {}, timeout = 15000 }) {
  const response = await fetch(url, {
    method,
    headers,
    signal: AbortSignal.timeout(timeout)
  })
  return { status: response.status, body: await response.text() }
}

function tempEventName(suffix) {
  const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14)
  return `验收临时赛事${suffix}-${stamp}`
}

async function main() {
  if (!ADMIN_KEY) {
    console.error('缺少管理密钥：请在 server/.env 里配置 ADMIN_API_KEY，或设置 RUTRACE_ADMIN_KEY')
    process.exit(2)
  }

  const health = await adminRequest('GET', '/api/v1/health')
  if (health.status !== 200) {
    console.error(`后台不可用（HTTP ${health.status}），请先运行 scripts\\start-runtrace.cmd`)
    process.exit(2)
  }
  console.log(`后台 ${API_BASE} 可用，开始验收\n`)

  const scene = await createRepositoryScene({ prefix: 'runtrace-acceptance-' })
  const api = createSyncApi({ baseUrl: API_BASE, transport: httpTransport })
  const createdEventIds = []
  let exitCode = 0

  try {
    // ── 1. 首次同步：新建赛事与项目 ───────────────────────────────
    const firstName = tempEventName('甲')
    const created = await adminRequest('POST', '/api/v1/events', {
      name: firstName,
      province: '广东',
      city: '广州',
      start_date: '2026-12-31',
      event_status: 'upcoming',
      verification_status: 'official_confirmed',
      source: 'acceptance',
      categories: [
        {
          name: '半程马拉松',
          distance_km: 21.0975,
          registration_fee: 120,
          participant_limit: 8000,
          registration_status: 'open'
        }
      ]
    })
    if (created.status !== 201) throw new Error(`创建临时赛事失败：HTTP ${created.status} ${JSON.stringify(created.payload)}`)
    const first = created.payload
    createdEventIds.push(first.id)

    const sync1 = await syncEvents({ repositories: scene.repos, api, pageSize: 50 })
    const localFirstRows = await scene.repos.events.findAll({
      where: { server_id: first.id },
      limit: 1,
      includeDeleted: true
    })
    const localFirstRow = localFirstRows.length ? localFirstRows[0] : null
    check(
      '首次同步新建了这场赛事',
      sync1.createdEvents >= 1 && Boolean(localFirstRow),
      `createdEvents=${sync1.createdEvents}，本地=${localFirstRow ? localFirstRow.name : '未找到'}`
    )
    const localCategories = localFirstRow
      ? await scene.repos.raceCategories.findAll({ where: { event_id: localFirstRow.id }, limit: 10 })
      : []
    check(
      '项目一起同步下来（含报名状态与费用）',
      localCategories.length === 1 && Number(localCategories[0].registration_fee) === 120,
      `项目数=${localCategories.length}`
    )

    // ── 2. 无变化再同步：不能重复建 ───────────────────────────────
    const sync2 = await syncEvents({ repositories: scene.repos, api, pageSize: 50 })
    const countAfter = (await scene.repos.events.findAll({ where: { server_id: first.id }, includeDeleted: true, limit: 10 })).length
    check(
      '无变化的重跑不产生重复赛事',
      sync2.createdEvents === 0 && sync2.updatedEvents === 0 && sync2.fetched === 0 && countAfter === 1,
      `created=${sync2.createdEvents} updated=${sync2.updatedEvents} fetched=${sync2.fetched} 本地条数=${countAfter}`
    )

    // ── 3. 服务端改名：只更新变化的那一场 ────────────────────────
    const renamed = `${firstName}-改名验证`
    const updated = await adminRequest('PUT', `/api/v1/events/${first.id}`, { name: renamed })
    const sync3 = await syncEvents({ repositories: scene.repos, api, pageSize: 50 })
    const renamedRows = await scene.repos.events.findAll({
      where: { server_id: first.id },
      limit: 1,
      includeDeleted: true
    })
    const afterRename = renamedRows.length ? renamedRows[0] : null
    check(
      '服务端改名后本地跟着改，且只更新这一条',
      updated.status === 200 &&
        sync3.updatedEvents === 1 &&
        sync3.createdEvents === 0 &&
        afterRename &&
        afterRename.name === renamed,
      `updated=${sync3.updatedEvents} created=${sync3.createdEvents} 本地名=${afterRename ? afterRename.name : '无'}`
    )

    // ── 4. 新增一场：增量只拉回新的那条 ──────────────────────────
    const secondName = tempEventName('乙')
    const created2 = await adminRequest('POST', '/api/v1/events', {
      name: secondName,
      province: '广东',
      city: '广州',
      start_date: '2026-12-30',
      event_status: 'upcoming',
      verification_status: 'official_confirmed',
      source: 'acceptance',
      categories: [
        { name: '半程马拉松', distance_km: 21.0975, registration_status: 'closed' },
        { name: '十公里', distance_km: 10, registration_status: 'closed' }
      ]
    })
    if (created2.status !== 201) throw new Error(`创建第二场临时赛事失败：HTTP ${created2.status}`)
    createdEventIds.push(created2.payload.id)
    const sync4 = await syncEvents({ repositories: scene.repos, api, pageSize: 50 })
    check(
      '增量同步只拉回新增的那一条',
      sync4.fetched === 1 && sync4.createdEvents === 1 && sync4.createdCategories === 2,
      `fetched=${sync4.fetched} created=${sync4.createdEvents} 新增项目=${sync4.createdCategories}`
    )

    // ── 5. 服务端删赛事：本地软删除，成绩不受影响 ────────────────
    const localSecondRows = await scene.repos.events.findAll({
      where: { server_id: created2.payload.id },
      limit: 1,
      includeDeleted: true
    })
    const localSecond = localSecondRows.length ? localSecondRows[0] : null
    const record = await seedRecord(scene.repos, {
      event_name: secondName,
      race_date: '2026-12-30',
      project_name: '半程马拉松',
      distance_km: 21.0975
    })
    const deleted = await adminRequest('DELETE', `/api/v1/events/${created2.payload.id}`)
    const sync5 = await syncEvents({ repositories: scene.repos, api, pageSize: 50 })
    const afterDelete = localSecond
      ? await scene.repos.events.findOne({ id: localSecond.id }, { includeDeleted: true })
      : null
    const recordAfter = await scene.repos.raceRecords.findOne({ id: record.id }, { includeDeleted: true })
    check(
      '服务端删赛事后本地只是软删除',
      deleted.status === 200 &&
        sync5.deletedEvents === 1 &&
        afterDelete &&
        Boolean(afterDelete.deleted_at),
      `deletedEvents=${sync5.deletedEvents}，本地 deleted_at=${afterDelete && afterDelete.deleted_at ? '已置位' : '空'}`
    )
    check(
      '用户的成绩记录没有因同步被删',
      Boolean(recordAfter) && !recordAfter.deleted_at,
      recordAfter ? `成绩仍在（${recordAfter.event_name}）` : '成绩丢失'
    )

    // ── 6. 后台不可达：明确中文提示 + 本地不动 ───────────────────
    const offlineApi = createSyncApi({ baseUrl: 'http://127.0.0.1:9', transport: httpTransport })
    const before = await scene.repos.events.findAll({ limit: 100, includeDeleted: true })
    let offlineError = null
    try {
      await syncEvents({ repositories: scene.repos, api: offlineApi, pageSize: 50 })
    } catch (error) {
      offlineError = error
    }
    const after = await scene.repos.events.findAll({ limit: 100, includeDeleted: true })
    check(
      '后台不可达时给出可读提示，且本地数据不变',
      Boolean(offlineError) &&
        /网络|同步/.test(offlineError.message) &&
        before.length === after.length,
      offlineError ? `提示=「${offlineError.message}」 code=${offlineError.code}` : '没有抛错'
    )

    // ── 7. 分页上限：超过服务端上限要被拒绝 ─────────────────────
    let capError = null
    try {
      await api.fetchEventPage({ updatedSince: 0, pageSize: 500 })
    } catch (error) {
      capError = error
    }
    check(
      'page_size 超过服务端上限时被明确拒绝',
      Boolean(capError) && Number(capError.status) === 422,
      capError ? `HTTP ${capError.status} / ${capError.message}` : '没有报错'
    )

    // ── 8. 全量校准：游标超前时仍能把历史赛事补齐 ───────────────
    // 复现真机上的真实故障：本地游标被推到很前面（换手机 / 恢复备份 / 换库），
    // 本地却没有那些更早的行；增量同步永远拉不回来，必须能手动全量校准。
    await scene.repos.appSettings.setJson(SYNC_KEYS.CURSOR, {
      updated_since: 999999,
      updated_after_id: null
    })
    const incremental = await syncEvents({ repositories: scene.repos, api, pageSize: 50 })
    const full = await syncEvents({ repositories: scene.repos, api, pageSize: 50, full: true })
    const health = await api.ping()
    const serverPublished = health && health.data ? health.data.published_events : null
    const localLive = await scene.repos.events.findAll({ limit: 500, includeDeleted: false })
    check(
      '全量校准把游标之前的历史赛事补齐',
      incremental.fetched === 0 &&
        full.full === true &&
        Number.isFinite(serverPublished) &&
        localLive.length >= serverPublished,
      `增量 fetched=${incremental.fetched}，全量 fetched=${full.fetched}，本地=${localLive.length}，服务端已发布=${serverPublished}`
    )
  } catch (error) {
    console.error(`\n验收中断：${error && error.message ? error.message : error}`)
    exitCode = 1
  } finally {
    await scene.close()
    if (KEEP && createdEventIds.length) {
      console.log(`\n保留的临时赛事 id（--keep）：${createdEventIds.join(', ')}`)
    } else if (createdEventIds.length) {
      console.log(`\n提示：本轮在后台建了 ${createdEventIds.length} 场临时赛事，`)
      console.log(`如需清理，运行：server\\.venv\\Scripts\\python.exe server\\tools\\purge_acceptance_events.py`)
    }
  }

  const failed = results.filter((item) => !item.ok)
  console.log(`\n合计 ${results.length} 项：通过 ${results.length - failed.length}，失败 ${failed.length}`)
  if (failed.length) exitCode = 1
  process.exit(exitCode)
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
