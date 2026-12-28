import { TinyAsr, type AsrEvent, type FileSession, type LiveSession, type ThreadPool, type Word } from './tinyasr.ts'
import { LID, VAD, modelOf } from './catalog.ts'
import { read } from './modelstore.ts'

export type Request =
  | { type: 'init'; base: string; threads: number }
  | { type: 'load'; id: number; lang: string }
  | { type: 'check'; id: number; lang: string; phrases: string[] }
  | { type: 'open'; name: string; lang: string; phrases: string[]; score: number; offset: number }
  | { type: 'phrases'; phrases: string[]; score: number }
  | { type: 'push'; name: string; pcm: Float32Array }
  | { type: 'close'; id: number; name: string }
  | { type: 'detect'; id: number; pcm: Float32Array; candidates: string }
  | { type: 'file-open'; id: number; lang: string; phrases: string[]; score: number }
  | { type: 'file-push'; id: number; pcm: Float32Array }
  | { type: 'file-finish'; id: number }
export type Reply =
  | { type: 'ready'; threads: number; relaxed: boolean }
  | { type: 'done'; id: number; value?: unknown }
  | { type: 'error'; id?: number; message: string }
  | { type: 'events'; name: string; events: AsrEvent[]; heard: number }

const post = (m: Reply) => self.postMessage(m)
const SPIN = 2000
const STACK = 1 << 20
const CALM_THREADS = 2
const CALM = { audio: 10, longest: 0.5 }
const SLOW = { push: 1.5, times: 2 }

let asr: TinyAsr
let loaded = ''
let lid = 0
let file: FileSession | undefined
let pool: ThreadPool | undefined
let low = false
const pace = { audio: 0, longest: 0, slow: 0, calm: false }
const live = new Map<string, { s: LiveSession; offset: number; heard: number }>()

async function wasm(url: string): Promise<BufferSource> {
  const r = await fetch(url)
  if (!r.ok) throw new Error(`识别程序没有加载成功（${r.status}）`)
  return r.arrayBuffer()
}

async function threaded(mod: WebAssembly.Module, threads: number): Promise<TinyAsr> {
  const memory = new WebAssembly.Memory({ initial: 1024, maximum: 16384, shared: true })
  const ctl = new Int32Array(new SharedArrayBuffer(64))
  let run: (...a: number[]) => number = () => 0
  let active = threads
  const p: ThreadPool = {
    memory, threads,
    use: n => { active = Math.min(n, threads); Atomics.store(ctl, 6, active); Atomics.notify(ctl, 6) },
    parallelFor: (n, task, ctx) => {
      ctl[1] = n; ctl[4] = task; ctl[5] = ctx
      Atomics.store(ctl, 2, 0); Atomics.store(ctl, 3, 0); Atomics.store(ctl, 0, ((ctl[0] >> 3) + 1) << 3 | active); Atomics.notify(ctl, 0)
      for (;;) { const i = Atomics.add(ctl, 2, 1); if (i >= n) break; run(task, ctx, i) }
      for (let k = 0, d = 0; (d = Atomics.load(ctl, 3)) < active - 1; k++) if (k > SPIN) Atomics.wait(ctl, 3, d, 1)
    },
  }
  const a = await TinyAsr.create(mod, p)
  const x = a.raw as unknown as Record<string, ((...a: number[]) => number) & { value: number }>
  run = x.tinyasr_web_task
  const workers: Worker[] = []
  try {
    await new Promise<void>((ok, no) => {
      let up = 0
      setTimeout(() => no(new Error('线程没有启动')), 10000)
      for (let k = 0; k < threads - 1; k++) {
        const w = new Worker(new URL('./pool.worker.ts', import.meta.url), { type: 'module' })
        workers.push(w)
        w.onerror = e => { e.preventDefault(); no(new Error('线程启动失败')) }
        w.onmessage = () => { if (++up === threads - 1) ok() }
        w.postMessage({ mod, memory, ctl, index: k + 1, top: x.tinyasr_alloc(STACK) + STACK, tls: x.tinyasr_alloc(x.__tls_size.value), spin: SPIN })
      }
    })
  } catch (e) { workers.forEach(w => w.terminate()); throw e }
  pool = p
  return a
}

async function init(base: string, threads: number): Promise<void> {
  const pick = async (name: string) => { const b = await wasm(`${base}asr/${name}-relaxed.wasm`); return WebAssembly.validate(b) ? { b, relaxed: true } : { b: await wasm(`${base}asr/${name}.wasm`), relaxed: false } }
  if (threads > 1 && self.crossOriginIsolated) {
    try {
      const { b, relaxed } = await pick('tinyasr-mt')
      asr = await threaded(await WebAssembly.compile(b), threads)
      return post({ type: 'ready', threads, relaxed })
    } catch (e) { console.warn('单线程识别：', e) }
  }
  const { b, relaxed } = await pick('tinyasr')
  asr = await TinyAsr.create(await WebAssembly.compile(b))
  post({ type: 'ready', threads: 1, relaxed })
}

async function load(lang: string): Promise<void> {
  const { file: f } = modelOf(lang)
  if (loaded === f) return
  for (const x of live.values()) x.s.free()
  live.clear()
  asr.load(await read(f), await read(VAD))
  loaded = f
}

function drain(): Word[] {
  const out: Word[] = []
  for (let w = file!.next(); w; w = file!.next()) out.push(...w)
  return out
}

const shift = (events: AsrEvent[], by: number): AsrEvent[] => {
  const w = (ws: Word[]) => ws.map(x => ({ ...x, start: x.start + by, end: x.end + by }))
  return events.map(e => (e.type === 'partial' ? { ...e, open: w(e.open), tail: w(e.tail) } : e.type === 'eou' ? { ...e, at: e.at + by } : { ...e, words: w(e.words) }))
}

function keepPace(audio: number, took: number): void {
  pace.audio += audio
  pace.longest = Math.max(pace.longest, took)
  if (took > SLOW.push) pace.slow++
  if (!low && pace.slow >= SLOW.times) {
    low = true
    pool?.use(pool.threads)
    for (const x of live.values()) x.s.setLow(true)
  } else if (!low && !pace.calm && pace.audio >= CALM.audio) {
    pace.calm = true
    if (pace.longest < CALM.longest) pool?.use(CALM_THREADS)
  }
}

async function handle(m: Request): Promise<unknown> {
  switch (m.type) {
    case 'init': return init(m.base, m.threads)
    case 'load': return load(m.lang)
    case 'check': await load(m.lang); return m.phrases.map(p => asr.phraseTokens(m.lang, p))
    case 'open': {
      await load(m.lang)
      live.get(m.name)?.s.free()
      live.set(m.name, { s: asr.session(m.lang, m.phrases, m.score, low), offset: m.offset, heard: m.offset })
      return
    }
    case 'phrases': for (const x of live.values()) x.s.setPhrases(m.phrases, m.score); return
    case 'push': {
      const x = live.get(m.name)
      if (!x) return
      const seconds = m.pcm.length / 16000
      x.heard += seconds
      const from = performance.now()
      const events = shift(x.s.push(m.pcm), x.offset)
      keepPace(seconds, (performance.now() - from) / 1000)
      post({ type: 'events', name: m.name, events, heard: x.heard })
      return
    }
    case 'close': {
      const x = live.get(m.name)
      if (!x) return
      live.delete(m.name)
      post({ type: 'events', name: m.name, events: shift(x.s.finish(), x.offset), heard: x.heard })
      return
    }
    case 'detect': {
      if (!lid) lid = asr.lidLoad(await read(LID), await read(VAD))
      return asr.lidDetect(lid, m.pcm, m.candidates)
    }
    case 'file-open': await load(m.lang); file?.free(); file = asr.file(m.lang, m.phrases, m.score); return
    case 'file-push': if (!file) throw new Error('没有打开的录音'); file.push(m.pcm); return { words: drain(), at: file.position() }
    case 'file-finish': { if (!file) throw new Error('没有打开的录音'); file.finish(); const words = drain(); file.free(); file = undefined; return { words } }
  }
}

let queue = Promise.resolve()
self.onmessage = (ev: MessageEvent<Request>) => {
  const m = ev.data
  queue = queue.then(async () => {
    const id = 'id' in m ? m.id : undefined
    try {
      const value = await handle(m)
      if (id !== undefined) post({ type: 'done', id, value })
    } catch (e) { post({ type: 'error', id, message: e instanceof Error ? e.message : String(e) }) }
  })
}
