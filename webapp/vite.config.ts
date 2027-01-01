import { createHash } from 'node:crypto'
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import react from '@vitejs/plugin-react'
import { defaultClientConditions, defineConfig, loadEnv, type Plugin } from 'vite'
import { zip } from './src/core/zip.ts'

const headers = { 'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Embedder-Policy': 'credentialless' }

const MEETINGS = ['meet.google.com', '*.zoom.us', '*.zoom.com', '*.zoom.com.cn', 'teams.microsoft.com', 'teams.live.com', 'teams.cloud.microsoft', '*.meeting.tencent.com', '*.voovmeeting.com', '*.webex.com', '*.feishu.cn', '*.larksuite.com', '*.dingtalk.com'].map(h => `https://${h}/*`)

// 喵记麦克风插件要写明喵记的网址，所以和网页一起打包
function mic(): Plugin {
  let out = 'dist', site = ''
  return {
    name: 'mic', apply: 'build', configResolved(c) { out = c.build.outDir; site = loadEnv(c.mode, c.root, 'VITE_').VITE_MIC_SITE ?? '' },
    closeBundle() {
      if (!site) return
      const m = JSON.parse(readFileSync('plugin/manifest.json', 'utf8'))
      m.host_permissions = [site, ...MEETINGS]
      for (const c of m.content_scripts) c.matches = c.js[0] === 'site.js' ? [site] : MEETINGS
      writeFileSync(join(out, 'miuji-mic.zip'), zip([['manifest.json', JSON.stringify(m, null, 2)], ...['hub.js', 'site.js', 'page.js', 'link.js'].map((f): [string, string] => [f, readFileSync(`plugin/${f}`, 'utf8')]), ...['icon-64.png', 'icon-192.png'].map((f): [string, Uint8Array] => [f, readFileSync(`public/${f}`)])]))
    },
  }
}

function offline(): Plugin {
  let out = 'dist'
  return {
    name: 'offline', apply: 'build', configResolved(c) { out = c.build.outDir },
    closeBundle() {
      const all = (d: string): string[] => readdirSync(d, { withFileTypes: true }).flatMap(e => (e.isDirectory() ? all(join(d, e.name)) : [join(d, e.name)]))
      const files = all(out).map(f => relative(out, f).replaceAll('\\', '/')).filter(f => !/^models\/|^sw\.js$|^_headers$|\.map$|^\./.test(f))
      const hash = createHash('sha256')
      for (const f of files.sort()) hash.update(f).update(readFileSync(join(out, f)))
      const sw = readFileSync('src/sw.js', 'utf8').replace('__VERSION__', hash.digest('hex').slice(0, 12)).replace('__FILES__', JSON.stringify(files))
      writeFileSync(join(out, 'sw.js'), sw)
    },
  }
}

export default defineConfig({
  define: { __VERSION__: JSON.stringify(JSON.parse(readFileSync('package.json', 'utf8')).version) }, base: './', plugins: [react(), mic(), offline()], worker: { format: 'es' },
  resolve: { conditions: ['onnxruntime-web-use-extern-wasm', ...defaultClientConditions] },
  build: { target: 'chrome120', chunkSizeWarningLimit: 1200, assetsInlineLimit: 0 },
  server: { headers, fs: { allow: ['..'] } }, preview: { headers, proxy: process.env.SITE_SERVER ? { '/mini2': { target: process.env.SITE_SERVER, changeOrigin: true, rewrite: p => p.replace(/^\/mini2/, '') } } : undefined },
})
