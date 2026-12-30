import { createHash } from 'node:crypto'
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import react from '@vitejs/plugin-react'
import { defaultClientConditions, defineConfig, type Plugin } from 'vite'

const headers = { 'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Embedder-Policy': 'credentialless' }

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
  define: { __VERSION__: JSON.stringify(JSON.parse(readFileSync('package.json', 'utf8')).version) }, base: './', plugins: [react(), offline()], worker: { format: 'es' },
  resolve: { conditions: ['onnxruntime-web-use-extern-wasm', ...defaultClientConditions] },
  build: { target: 'chrome120', chunkSizeWarningLimit: 1200, assetsInlineLimit: 0 },
  server: { headers, fs: { allow: ['..'] } }, preview: { headers, proxy: process.env.SITE_SERVER ? { '/mini2': { target: process.env.SITE_SERVER, changeOrigin: true, rewrite: p => p.replace(/^\/mini2/, '') } } : undefined },
})
