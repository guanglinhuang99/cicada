import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { access, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { gzipSync } from 'node:zlib'
import { FULL, MODELS, ORIGINS, VAD_URL, pack } from '../src/asr/catalog.ts'

const PART = 20e6
const args = process.argv.slice(2)
const flag = args.indexOf('--whole')
const whole = flag >= 0 && !!args.splice(flag, 1)
const at = args.indexOf('--out')
const out = at >= 0 ? args.splice(at, 2)[1] : join(dirname(fileURLToPath(import.meta.url)), '../public/models')
await mkdir(out, { recursive: true })

async function get(url) {
  const r = await fetch(url)
  if (!r.ok) throw new Error(`${url} HTTP ${r.status}`)
  return new Uint8Array(await r.arrayBuffer())
}

for (const m of MODELS) {
  const path = join(out, `${m.file}.gz`)
  if (await access(whole ? path : `${path}.json`).then(() => true, () => false)) { console.log(`已有 ${m.file}`); continue }
  const { archive, files } = ORIGINS[m.file]
  const dir = await mkdtemp(join(tmpdir(), 'xasr-'))
  try {
    await writeFile(join(dir, 'a.tar.bz2'), await get(archive))
    execFileSync('tar', ['-xjf', 'a.tar.bz2'], { cwd: dir })
    const inner = join(dir, (await readdir(dir)).find(f => f.startsWith('sherpa-onnx-')))
    const parts = {}
    for (const [k, f] of Object.entries(files)) parts[k] = new Uint8Array(await readFile(join(inner, f)))
    if (m.file === FULL) parts.vad = await get(VAD_URL)
    const b = pack(parts)
    const sha = createHash('sha256').update(b).digest('hex')
    if (sha !== m.sha256 || b.length !== m.bytes) throw new Error(`${m.file} 校验不通过：${b.length} ${sha}`)
    const gz = gzipSync(b)
    if (whole) await writeFile(path, gz)
    else {
      const n = Math.ceil(gz.length / PART)
      for (let i = 0; i < n; i++) await writeFile(`${path}.${i}`, gz.subarray(i * PART, (i + 1) * PART))
      await writeFile(`${path}.json`, JSON.stringify({ parts: n, bytes: gz.length }))
    }
    console.log(`${m.file} ${(gz.length / 1e6).toFixed(1)} MB`)
  } finally { await rm(dir, { recursive: true, force: true }) }
}
