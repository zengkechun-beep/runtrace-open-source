/**
 * 静态预览渲染：把 uni-app 页面按真实模板 + 真实 CSS + 夹具数据渲染成 HTML，
 * 用于没有模拟器时的视觉核对（320 / 390 / 430 三档）。
 *
 * 用法：
 *   node scripts/preview-render.mjs --page home --width 390 --out work/ui-impl/preview/home-390.html
 *   node scripts/preview-render.mjs --page running --tab medals --width 390 --out xxx.html
 */
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath, pathToFileURL } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(HERE, '..')
const TOOLCHAIN = process.env.RT_TOOLCHAIN || 'D:/HBuilderX/plugins/uniapp-cli-vite/'
const requireTool = createRequire(TOOLCHAIN)
const Vue = requireTool('vue')
const { createSSRApp } = Vue
const { renderToString } = requireTool('vue/server-renderer')
const { compile } = requireTool('@vue/compiler-dom')

const { iconDataUri } = await import(pathToFileURL(path.join(ROOT, 'utils/icons.js')).href)
const { groupRecordsByYear } = await import(pathToFileURL(path.join(ROOT, 'services/running/footprint-service.js')).href)
const { buildCityChapters } = await import(pathToFileURL(path.join(ROOT, 'services/running/city-chapters.js')).href)
const { cityPinyin, formatSlashDate, formatCityOrdinal } = await import(
  pathToFileURL(path.join(ROOT, 'services/home/home-present.js')).href
)

const TMP = path.join(ROOT, '.preview-tmp')
fs.mkdirSync(TMP, { recursive: true })

const TAG_MAP = [
  ['</block>', '</template>'],
  ['<block', '<template'],
  ['</view>', '</div>'],
  ['<view', '<div'],
  ['</text>', '</span>'],
  ['<text', '<span'],
  ['</scroll-view>', '</div>'],
  ['<scroll-view', '<div'],
  ['</picker>', '</div>'],
  ['<picker', '<div'],
  ['</navigator>', '</div>'],
  ['<navigator', '<div'],
  ['</image>', '</img>'],
  ['<image', '<img'],
  ['</switch>', '</input>'],
  ['<switch', '<input type="checkbox"']
]

const EVENT_ATTR = /\s@[\w.-]+(="[^"]*")?/g
const VON_ATTR = /\sv-on:[\w.-]+(="[^"]*")?/g

function readSfc(file) {
  const source = fs.readFileSync(file, 'utf8')
  const tplOpen = source.indexOf('<template>')
  const scriptOpen = source.indexOf('<script>')
  const end = scriptOpen >= 0 ? scriptOpen : source.length
  const tpl = source.slice(tplOpen + '<template>'.length, source.lastIndexOf('</template>', end))
  const script = scriptOpen >= 0
    ? source.slice(scriptOpen + '<script>'.length, source.indexOf('</script>', scriptOpen))
    : 'export default {}'
  const styles = []
  let cursor = source.indexOf('<style')
  while (cursor >= 0) {
    const open = source.indexOf('>', cursor) + 1
    const close = source.indexOf('</style>', open)
    styles.push(source.slice(open, close))
    cursor = source.indexOf('<style', close)
  }
  return { tpl, script, styles }
}

function normalizeTemplate(tpl) {
  let out = tpl
  for (const [from, to] of TAG_MAP) {
    out = out.split(from).join(to)
  }
  out = out.replace(EVENT_ATTR, '').replace(VON_ATTR, '')
  return out
}

const materialized = new Map()

/** 把 .vue 组件编译成可在 node 里 import 的临时 ESM 模块，返回模块路径 */
function materializeVue(file) {
  const abs = path.resolve(file)
  if (materialized.has(abs)) {
    return materialized.get(abs)
  }
  const outFile = path.join(TMP, `${path.basename(abs, '.vue')}-${materialized.size}.mjs`)
  materialized.set(abs, outFile)

  const { tpl, script } = readSfc(abs)
  const renderCode = compile(normalizeTemplate(tpl), {
    mode: 'function',
    prefixIdentifiers: true,
    onError(error) {
      throw new Error(`${path.relative(ROOT, abs)} 模板编译失败：${error.message}`)
    }
  }).code

  const renamed = script.replace(/\bfrom\s+['"](\.[^'"]+)['"]/g, (whole, spec) => {
    const target = path.resolve(path.dirname(abs), spec)
    if (spec.endsWith('.vue')) {
      const child = materializeVue(target)
      const rel = path.relative(path.dirname(outFile), child).split(path.sep).join('/')
      return `from ${JSON.stringify(rel.startsWith('.') ? rel : `./${rel}`)}`
    }
    return `from ${JSON.stringify(pathToFileURL(target).href)}`
  })

  const body = [
    `import { createRequire } from 'node:module'`,
    `const __require = createRequire(${JSON.stringify(TOOLCHAIN)})`,
    `const __Vue = __require('vue')`,
    renamed.replace(/export\s+default\s+/, 'const __component = '),
    `const __render = new Function('Vue', ${JSON.stringify(renderCode)})(__Vue)`,
    `__component.render = __render`,
    `export default __component`
  ].join('\n')

  fs.writeFileSync(outFile, body, 'utf8')
  return outFile
}

const PAGES = {
  home: () => ({
    file: 'pages/index/index.vue',
    data: () => ({
      statusBarHeight: 22,
      bootStatus: 'ready',
      status: 'ready',
      city: '佛山',
      today: '2026-11-30',
      lastSyncedAt: '2026-12-02T01:00:00.000Z',
      home: {
        recommended: EVENTS,
        cityEntries: [],
        statsView: { totalRuns: '1', totalDistance: '21.1', cityCount: '1', marathonCount: '0', halfCount: '1', bestMarathon: '', bestHalf: '01:34:30' },
        recentRecords: [
          { id: 7, eventName: '2026佛山市环两江稻田马拉松', projectName: '半程马拉松', timeText: '01:34:30', dateText: '2026.11.22', city: '佛山', distanceText: '21.095 km' }
        ],
        footprint: { cities: [{ city: '佛山', count: 1 }], totalCities: 1, totalRecords: 1 },
        hasRecords: true,
        hasEvents: true
      }
    })
  }),
  events: () => ({
    file: 'pages/events/index.vue',
    data: () => ({
      statusBarHeight: 22,
      status: 'ready',
      total: EVENTS.length,
      events: EVENTS,
      cities: [{ value: 'all', label: '全部城市' }, { value: '湛江', label: '湛江' }],
      lastSyncedAt: '2026-12-02T01:00:00.000Z'
    })
  }),
  running: (tab) => ({
    file: 'pages/running/index.vue',
    data: () => {
      const records = [RECORD]
      return {
        statusBarHeight: 22,
        status: 'ready',
        activeTab: tab || 'records',
        stats: { totalRuns: '1', totalDistance: '21.1', cityCount: '1' },
        records,
        yearGroups: groupRecordsByYear(records),
        chapters: buildCityChapters(records).map((chapter) => ({
          ...chapter,
          pinyin: cityPinyin(chapter.city),
          firstDateText: formatSlashDate(chapter.firstDate),
          ordinal: formatCityOrdinal(chapter.chapterIndex)
        })),
        bests: { halfId: 7, fullId: '' },
        medals: [
          {
            recordId: 7,
            code: 'FS-2026-001',
            eventName: '2026佛山市环两江稻田马拉松',
            eventNameShort: '佛山环两江稻田马拉松',
            projectName: '半程马拉松',
            dateText: '2026.11.22',
            timeText: '01:34:30',
            distanceText: '21.095 km',
            hasRealPhoto: false,
            realMedalPhotoPath: ''
          }
        ],
        albumMap: { 7: { id: 3, photoCount: 1, coverPath: '', photos: [] } }
      }
    }
  }),
  profile: () => ({
    file: 'pages/profile/index.vue',
    data: () => ({
      statusBarHeight: 22,
      status: 'ready',
      profile: { nickname: '跑者', bio: '', runningYears: 0 },
      counts: { favorites: 1, plans: 0, records: 1, cities: 1, medals: 1, albums: 1 },
      lastSyncedAt: '2026-12-02T01:00:00.000Z',
      syncText: '2026-12-02 09:00'
    })
  })
}

const EVENTS = [
  {
    id: 11,
    name: '湛江半程马拉松',
    city: '湛江',
    startDate: '2026-12-06',
    dateText: '2026.12.06',
    projectTags: [{ key: 'half', label: '21.1K 半马' }],
    projectName: '半程马拉松',
    registrationSummary: '报名已截止',
    verificationLabel: '官方确认',
    participationLabel: '',
    isFavorite: true
  },
  {
    id: 12,
    name: '温氏食材云浮新兴半程马拉松',
    city: '云浮',
    startDate: '2026-12-06',
    dateText: '2026.12.06',
    projectTags: [{ key: 'half', label: '21.1K 半马' }],
    projectName: '半程马拉松',
    registrationSummary: '暂无报名信息',
    verificationLabel: '官方确认',
    participationLabel: '',
    isFavorite: false
  },
  {
    id: 13,
    name: '深圳马拉松',
    city: '深圳',
    startDate: '2026-12-06',
    dateText: '2026.12.06',
    projectTags: [{ key: 'full', label: '42.2K 全马' }],
    projectName: '全程马拉松',
    registrationSummary: '报名已截止',
    verificationLabel: '待核实',
    participationLabel: '',
    isFavorite: false
  }
]

const RECORD = {
  id: 7,
  event_name: '2026佛山市环两江稻田马拉松',
  city: '佛山',
  province: '广东',
  race_date: '2026-11-22',
  project_name: '半程马拉松',
  distance_km: 21.095,
  finish_time_seconds: 5670,
  notes: ''
}

// 与服务层保持一致的工具（避免渲染脚本与页面逻辑漂移）
function iconComponent() {
  return {
    name: 'RtIcon',
    props: {
      name: { type: String, required: true },
      size: { type: [Number, String], default: 21 },
      color: { type: String, default: '#223F40' },
      stroke: { type: [Number, String], default: 1.75 },
      opacity: { type: [Number, String], default: 1 }
    },
    computed: {
      iconStyle() {
        const size = Number(this.size) || 21
        return {
          width: `${size}px`,
          height: `${size}px`,
          opacity: String(this.opacity),
          backgroundImage: `url("${iconDataUri(this.name, this.color, Number(this.stroke) || 1.75)}")`
        }
      }
    },
    render() {
      return Vue.h('span', { class: 'rt-icon', style: this.iconStyle })
    }
  }
}

function collectStyles(pageFile, extraFiles) {
  const parts = [fs.readFileSync(path.join(ROOT, 'styles/theme.css'), 'utf8')]
  for (const file of [pageFile, ...extraFiles]) {
    const { styles } = readSfc(file)
    parts.push(...styles)
  }
  return parts.join('\n')
}

function toPixels(css, width) {
  const scale = width / 750
  return css
    .replace(/(^|[\s,{])page(\s*[{,])/g, '$1body$2')
    .replace(/(-?\d*\.?\d+)rpx/g, (whole, value) => `${(Number(value) * scale).toFixed(2)}px`)
}

async function render(pageKey, { width, tab }) {
  const config = PAGES[pageKey](tab)
  const pageFile = path.join(ROOT, config.file)
  const pageModulePath = materializeVue(pageFile)
  const mod = await import(`file://${pageModulePath}?t=${Date.now()}`)
  const component = mod.default
  const iconModule = iconComponent()

  const baseData = component.data ? component.data.call({}) : {}
  const app = createSSRApp({
    ...component,
    data() {
      return { ...baseData, ...config.data() }
    }
  })
  app.component('rt-icon', iconModule)
  app.component('RtIcon', iconModule)

  const html = await renderToString(app)
  const css = toPixels(
    collectStyles(pageFile, [path.join(ROOT, 'components/RtIcon.vue'), path.join(ROOT, 'components/EventListItem.vue')]),
    width
  )
  return `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<style>
  * { box-sizing: border-box; }
  html, body { margin: 0; padding: 0; }
  html { scrollbar-width: none; }
  body::-webkit-scrollbar { display: none; width: 0; height: 0; }
  body { background: #F6F4ED; font-family: -apple-system, BlinkMacSystemFont, 'PingFang SC', 'Noto Sans CJK SC', 'Microsoft YaHei', sans-serif; -webkit-font-smoothing: antialiased; }
  span { display: inline; }
  .rt-icon { display: inline-block; background-repeat: no-repeat; background-position: center; background-size: 100% 100%; }
</style>
<style>${css}</style>
</head><body><div id="app">${html}</div></body></html>`
}

function parseArgs(argv) {
  const args = { page: 'home', width: 390, out: '' }
  for (let i = 0; i < argv.length; i += 1) {
    const key = argv[i]
    if (key === '--page') args.page = argv[++i]
    else if (key === '--width') args.width = Number(argv[++i])
    else if (key === '--tab') args.tab = argv[++i]
    else if (key === '--out') args.out = argv[++i]
  }
  return args
}

const args = parseArgs(process.argv.slice(2))
if (!PAGES[args.page]) {
  console.error(`未知页面：${args.page}（可选：${Object.keys(PAGES).join(', ')}）`)
  process.exit(1)
}
const html = await render(args.page, args)
const outPath = args.out ? path.resolve(args.out) : path.join(TMP, `${args.page}-${args.width}.html`)
fs.mkdirSync(path.dirname(outPath), { recursive: true })
fs.writeFileSync(outPath, html, 'utf8')
console.log(`rendered ${args.page} @${args.width} -> ${outPath}`)
