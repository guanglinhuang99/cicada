import { MODELS, type ModelFile } from './catalog.ts'

const CACHE = 'cicada-models-2'
void globalThis.caches?.delete('cicada-models-1')
const keyOf = (file: string) => `/cicada-model/${file}`
const open = () => caches.open(CACHE)
export async function renew(fetchNew: () => Promise<void>): Promise<void> {
  const c = await open()
  const old = (await c.keys()).filter(r => !MODELS.some(m => new URL(r.url).pathname === keyOf(m.file)))
  if (!old.length) return
  await fetchNew()
  for (const r of old) await c.delete(r)
}
const info = (file: string): ModelFile => { const m = MODELS.find(x => x.file === file); if (!m) throw new Error(`没有这个模型：${file}`); return m }

export async function has(file: string): Promise<boolean> { return !!(await (await open()).match(keyOf(file))) }

export async function read(file: string): Promise<Uint8Array> {
  const r = await (await open()).match(keyOf(file))
  if (!r) throw new Error(`${info(file).name}模型还没有下载`)
  return new Uint8Array(await r.arrayBuffer())
}

export async function remove(file: string): Promise<void> { await (await open()).delete(keyOf(file)) }
export async function removeAll(): Promise<void> { await caches.delete(CACHE) }

async function digest(b: Uint8Array<ArrayBuffer>): Promise<string> {
  return [...new Uint8Array(await crypto.subtle.digest('SHA-256', b))].map(x => x.toString(16).padStart(2, '0')).join('')
}

async function unpack(b: Uint8Array<ArrayBuffer>): Promise<Uint8Array<ArrayBuffer>> {
  if (b[0] !== 0x1f || b[1] !== 0x8b) return b
  return new Uint8Array(await new Response(new Blob([b]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer())
}

async function keep(m: ModelFile, raw: Uint8Array<ArrayBuffer>): Promise<void> {
  const b = await unpack(raw)
  if (b.length !== m.bytes || await digest(b) !== m.sha256) throw new Error('文件内容不对，不是需要的那个版本')
  await (await open()).put(keyOf(m.file), new Response(b, { headers: { 'content-type': 'application/octet-stream', 'content-length': String(b.length) } }))
}

async function fetchBytes(url: string, onProgress: (done: number) => void, signal?: AbortSignal): Promise<Uint8Array<ArrayBuffer>> {
  const r = await fetch(url, { signal, credentials: 'omit', referrerPolicy: 'no-referrer' })
  if (!r.ok || !r.body || /text\/html/.test(r.headers.get('content-type') ?? '')) throw new Error(`HTTP ${r.status}`)
  const parts: Uint8Array<ArrayBuffer>[] = []
  let n = 0
  const reader = r.body.getReader()
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    parts.push(value as Uint8Array<ArrayBuffer>)
    n += value.length
    onProgress(n)
  }
  return new Uint8Array(await new Blob(parts).arrayBuffer())
}

const busy = new Map<string, Promise<void>>()

export function download(file: string, base: string, onProgress: (done: number) => void = () => {}, signal?: AbortSignal): Promise<void> {
  const running = busy.get(file)
  if (running) return running
  const m = info(file)
  const job = (async () => {
    try {
      const root = `${base}models/${file}.gz`
      const list = await fetch(`${root}.json`, { signal, cache: 'no-cache' })
      if (!list.ok || !/json/.test(list.headers.get('content-type') ?? '')) throw new Error('网站上没有放这个模型')
      const { parts, bytes } = await list.json() as { parts: number; bytes: number }
      const got: Uint8Array<ArrayBuffer>[] = []
      let done = 0
      for (let i = 0; i < parts; i++) {
        const b = await fetchBytes(`${root}.${i}`, n => onProgress(Math.min(1, (done + n) / bytes)), signal)
        done += b.length
        got.push(b)
      }
      await keep(m, new Uint8Array(await new Blob(got).arrayBuffer()))
    } catch (e) {
      if (signal?.aborted) throw new Error('已取消下载')
      if (e instanceof DOMException && e.name === 'QuotaExceededError') throw new Error('浏览器的存储空间不够，放不下模型')
      throw new Error(`「${m.name}」的模型下载失败：${e instanceof Error ? e.message : e}。可以稍后重试，或在设置里手动导入模型文件。`)
    }
  })().finally(() => busy.delete(file))
  busy.set(file, job)
  return job
}

export async function importFile(f: File): Promise<string> {
  const name = f.name.replace(/\.gz$/, '').replace(/ ?\(\d+\)/, '')
  const m = MODELS.find(x => x.file === name)
  const raw = new Uint8Array(await f.arrayBuffer())
  if (m) { await keep(m, raw); return m.name }
  const b = await unpack(raw)
  const sha = await digest(b)
  const same = MODELS.find(x => x.sha256 === sha)
  if (!same) throw new Error(`「${f.name}」不是可用的模型文件`)
  await keep(same, b)
  return same.name
}
