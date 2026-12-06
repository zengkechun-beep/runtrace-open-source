/**
 * SFC 静态校验：用 Vue 编译器把每个 .vue 的模板与脚本各编译一遍。
 *
 * 只做语法/模板表达式校验，不替代真机渲染；目的是在无法启动模拟器时
 * 尽早发现改版过程中写坏的模板或脚本。
 */

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'

const require = createRequire('D:/HBuilderX/plugins/uniapp-cli-vite/package.json')
const { parse, compileTemplate, compileScript } = require('@vue/compiler-sfc')

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

function collect(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (['node_modules', 'unpackage', 'backups', 'work', '.tmp', '.logs', '.git'].includes(entry.name)) {
      continue
    }
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      collect(full, out)
    } else if (entry.name.endsWith('.vue')) {
      out.push(full)
    }
  }
  return out
}

let failures = 0
const files = collect(root)

for (const file of files) {
  const source = fs.readFileSync(file, 'utf8')
  const relative = path.relative(root, file)
  const { descriptor, errors } = parse(source, { filename: file })
  if (errors && errors.length) {
    failures += 1
    console.log(`FAIL ${relative}`)
    for (const error of errors) {
      console.log(`  parse: ${error.message}`)
    }
    continue
  }

  if (descriptor.template) {
    const result = compileTemplate({
      source: descriptor.template.content,
      filename: file,
      id: relative,
      compilerOptions: {
        isCustomElement: (tag) => tag.startsWith('rt-') || ['view', 'text', 'block', 'image', 'button', 'input', 'picker', 'switch', 'textarea', 'scroll-view', 'map', 'navigator'].includes(tag)
      }
    })
    if (result.errors && result.errors.length) {
      failures += 1
      console.log(`FAIL ${relative}`)
      for (const error of result.errors) {
        console.log(`  template: ${error.message || error}`)
      }
    }
  }

  if (descriptor.script) {
    try {
      compileScript(descriptor, { id: relative })
    } catch (error) {
      failures += 1
      console.log(`FAIL ${relative}`)
      console.log(`  script: ${error.message}`)
    }
  }
}

console.log(`checked ${files.length} SFC files, failures=${failures}`)
if (failures) {
  process.exitCode = 1
}
