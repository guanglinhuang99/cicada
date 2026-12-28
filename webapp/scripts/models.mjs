import { createHash } from 'node:crypto'
import { access, mkdir, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { gunzipSync } from 'node:zlib'
import { MODELS, sources } from '../src/asr/catalog.ts'

const args = process.argv.slice(2)
const at = args.indexOf('--out')
const out = at >= 0 ? args.splice(at, 2)[1] : join(dirname(fileURLToPath(import.meta.url)), '../public/models')
const wanted = args.length ? MODELS.filter(m => args.some(a => m.file === a || m.langs?.includes(a)) || !m.langs) : MODELS
await mkdir(out, { recursive: true })
for (const m of wanted) {
  const path = join(out, `${m.file}.gz`)
  if (await access(path).then(() => true, () => false)) { console.log(`已有 ${m.file}`); continue }
  let done = false
  for (const url of sources(m.file, '').slice(1)) {
    try {
      const r = await fetch(url)
      if (!r.ok) throw new Error(`HTTP ${r.status}`)
      const gz = Buffer.from(await r.arrayBuffer())
      if (createHash('sha256').update(gunzipSync(gz)).digest('hex') !== m.sha256) throw new Error('校验不通过')
      await writeFile(path, gz)
      console.log(`${m.file} ${(gz.length / 1e6).toFixed(1)} MB`)
      done = true
      break
    } catch (e) { console.warn(`${new URL(url).host}：${e.message}`) }
  }
  if (!done) { console.error(`${m.file} 下载失败`); process.exitCode = 1 }
}
