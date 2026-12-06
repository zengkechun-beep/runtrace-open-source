// One policy source for the app page and the pre-consent native WebView.
import fs from 'node:fs'

const page = fs.readFileSync(new URL('../pages/privacy/privacy.vue', import.meta.url), 'utf8')
const template = page.split('<template>')[1].split('</template>')[0]
const blocks = [...template.matchAll(/<text\b[^>]*class="([^"]+)"[^>]*>([\s\S]*?)<\/text>/g)]
const body = blocks.map(([, className, value]) => {
  const tag = className === 'title' ? 'h1' : className === 'h' ? 'h2' : 'p'
  const text = value.replace(/\s+/g, ' ').trim().replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  return `<${tag}>${text.replace('https://dcloud.io/license/appprivacy.html', '<a href="https://dcloud.io/license/appprivacy.html">https://dcloud.io/license/appprivacy.html</a>')}</${tag}>`
}).join('\n')
if (blocks.length < 20) throw new Error('Policy extraction incomplete')
const html = `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>跑迹隐私政策</title>
<style>body{margin:0;padding:24px;background:#F6F4ED;color:#233C33;font:16px/1.8 sans-serif}h1{font-size:24px}h2{font-size:19px;margin-top:28px}p{overflow-wrap:anywhere}a{color:#237B65}</style></head><body>
${body}
</body></html>\n`
fs.writeFileSync(new URL('../static/privacy.html', import.meta.url), html)
console.log(`Exported ${blocks.length} privacy blocks to static/privacy.html`)
