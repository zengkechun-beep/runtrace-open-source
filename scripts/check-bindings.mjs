#!/usr/bin/env node
/**
 * 模板绑定自检：编译每个 .vue 的模板，收集 `_ctx.xxx` 引用，
 * 检查 xxx 是否出现在 <script> 文本里（data/computed/methods/import 均可）。
 * uni-app 模板里用了但脚本里没暴露的常量（例如图标色值）在真机上会是 undefined，
 * 这类问题编译期不报错，所以单独用这个脚本兜住。
 *
 * 用法：node scripts/check-bindings.mjs [pages/index/index.vue ...]
 */
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'

const requireFromToolchain = createRequire('D:/HBuilderX/plugins/uniapp-cli-vite/')
const { parse, compileTemplate } = requireFromToolchain('@vue/compiler-sfc')

const ROOT = path.resolve(process.cwd())

function walk(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      if (['node_modules', 'unpackage', 'backups', '.git', '.logs', '.preview-tmp', 'work'].includes(entry.name)) {
        continue
      }
      walk(full, out)
    } else if (entry.name.endsWith('.vue')) {
      out.push(full)
    }
  }
  return out
}

// uni-app 标签在 H5/app 上等价于普通标签，编译前先换成标准标签，避免被当成组件
function normalizeTemplate(source) {
  return source
    .replace(/<view\b/g, '<div')
    .replace(/<\/view>/g, '</div>')
    .replace(/<text\b/g, '<span')
    .replace(/<\/text>/g, '</span>')
    .replace(/<image\b/g, '<img')
    .replace(/<\/image>/g, '</img>')
    .replace(/<block\b/g, '<template')
    .replace(/<\/block>/g, '</template>')
    .replace(/\s@[a-zA-Z0-9_-]+(\.stop|\.prevent|\.native)?="[^"]*"/g, '')
    .replace(/\sv-on:[a-zA-Z0-9_-]+="[^"]*"/g, '')
}

function collectCtxNames(code) {
  const names = new Set()
  const re = /_ctx\.([A-Za-z_$][\w$]*)/g
  let match
  while ((match = re.exec(code)) !== null) {
    names.add(match[1])
  }
  return names
}

const files = process.argv.slice(2).length
  ? process.argv.slice(2).map((file) => path.resolve(ROOT, file))
  : walk(ROOT)

let checked = 0
let failures = 0

for (const file of files) {
  const source = fs.readFileSync(file, 'utf8')
  const { descriptor } = parse(source, { filename: file })
  if (!descriptor.template) {
    continue
  }
  checked += 1
  const result = compileTemplate({
    source: normalizeTemplate(descriptor.template.content),
    filename: file,
    id: file,
    compilerOptions: { mode: 'function', prefixIdentifiers: true }
  })
  const script = source.slice(source.indexOf('<script'))
  const missing = [...collectCtxNames(result.code)].filter((name) => {
    if (!/^[A-Za-z_$]/.test(name) || name === 'undefined') {
      return false
    }
    return !new RegExp(`\\b${name}\\b`).test(script)
  })
  if (missing.length > 0) {
    failures += 1
    console.log(`✗ ${path.relative(ROOT, file)}: 模板引用了脚本中不存在的成员 -> ${missing.join(', ')}`)
  }
}

console.log(`checked ${checked} templates, failures=${failures}`)
process.exit(failures > 0 ? 1 : 0)
