import * as ort from 'onnxruntime-web/wasm'
import { FULL, LIVE, unpack } from './catalog.ts'
import { LATE, Level, Near } from '../audio/level.ts'
import { Hotwords, plain, readTokens } from './hotwords.ts'
import { read } from './modelstore.ts'
import { openInPieces, openModel, release } from './outside.ts'
import { FileSession, LiveSession } from './session.ts'
import { RemoteFile, RemoteLive, server, ServerError, type AsrConfig } from './remote.ts'
import { watchEngine } from '../core/engines.ts'
import type { AsrEvent, Word } from './types.ts'
import { PASSAGE, SENTENCE, Vad } from './vad.ts'
import type { FileParts, Parts } from './xasr.ts'

export type Kind = 'live' | 'full'
export type Request =
  | { type: 'init'; base: string; threads: number; server?: AsrConfig }
  | { type: 'load'; id: number; kind: Kind }
  | { type: 'check'; id: number; phrases: string[] }
  | { type: 'open'; name: string; phrases: string[]; score: number; offset: number; hold?: boolean; spoken?: string }
  | { type: 'speak'; spoken: string; brisk: boolean }
  | { type: 'phrases'; phrases: string[]; score: number }
  | { type: 'peek'; on: boolean }
  | { type: 'guess'; name: string; text: string }
  | { type: 'push'; name: string; pcm: Float32Array }
  | { type: 'close'; id: number; name: string }
  | { type: 'file-open'; id: number; phrases: string[]; score: number; hold?: boolean; once?: boolean; spoken?: string }
  | { type: 'file-push'; id: number; pcm: Float32Array }
  | { type: 'file-finish'; id: number }
export type Reply =
  | { type: 'ready'; threads: number }
  | { type: 'done'; id: number; value?: unknown }
  | { type: 'error'; id?: number; message: string }
  | { type: 'events'; name: string; events: AsrEvent[]; heard: number }
  | { type: 'away'; name: string; problem?: string }
  | { type: 'memory'; bytes: number }

const post = (m: Reply) => self.postMessage(m)
watchEngine(bytes => post({ type: 'memory', bytes }))
const loaded: { live?: Parts; full?: FileParts } = {}
const live = new Map<string, { s: LiveSession; heard: number }>()
const far = new Map<string, RemoteLive>()
let file: FileSession | RemoteFile | undefined
const levels = new Map<string, Level | Near>()
const FILE = ''
let remote: ReturnType<typeof server> | undefined
let peek = true
let base = ''
let ears: ort.InferenceSession | undefined
let down: string | undefined

const from = async <T>(part: Blob | undefined, make: (b: Uint8Array) => Promise<T>): Promise<T> => { const b = new Uint8Array(await part!.arrayBuffer()); try { return await make(b) } finally { release(b) } }
const open = (part?: Blob) => from(part, b => openModel(ort, b))
const tokensOf = async (part?: Blob) => readTokens(await part!.text())
const rest = async (p: Awaited<ReturnType<typeof unpack>>) => ({ decoder: await open(p.decoder), joiner: await open(p.joiner), tokens: await tokensOf(p.tokens) })

async function loadLive(): Promise<Parts> {
  if (loaded.live) return loaded.live
  const p = await unpack(await read(LIVE))
  return (loaded.live = { encoder: await open(p.encoder), ...await rest(p) })
}

async function loadFull(): Promise<FileParts> {
  if (loaded.full) return loaded.full
  const p = await unpack(await read(FULL))
  return (loaded.full = { ...await from(p.encoder, b => openInPieces(ort, b)), ...await rest(p), vad: await open(p.vad) })
}

async function listen(): Promise<Vad> {
  if (!ears) {
    const r = await fetch(`${base}vad.onnx`)
    if (!r.ok) throw new Error('网页文件没有下载完整，请刷新后重试')
    ears = await open(await r.blob())
  }
  return new Vad(ort, ears, SENTENCE)
}

async function ask(m: Request, { hear, check }: ReturnType<typeof server>): Promise<unknown> {
  switch (m.type) {
    case 'load': {
      await listen()
      // 开会时服务连不上也先开始，声音攒着，连上后补字；转写录音要等得到结果，直接报错
      try { await check(); down = undefined } catch (e) { if (m.kind !== 'live' || !(e instanceof ServerError)) throw e; down = e.message }
      return
    }
    case 'check': return m.phrases.map(() => true)
    case 'open': {
      const { name } = m
      const s: RemoteLive = new RemoteLive(hear, await listen(), new Hotwords(m.phrases, 0, []), m.phrases, m.offset, events => post({ type: 'events', name, events, heard: s.heard }), problem => { down = problem; post({ type: 'away', name, problem }) })
      s.peek = peek
      s.speak(m.spoken ?? '')
      far.set(name, s)
      if (down) s.down(down)
      return
    }
    case 'phrases': { const hot = new Hotwords(m.phrases, 0, []); for (const s of far.values()) s.setWords(hot, m.phrases); return }
    case 'speak': for (const s of far.values()) s.speak(m.spoken, m.brisk); return
    case 'peek': peek = m.on; for (const s of far.values()) s.peek = peek; return
    case 'guess': { const s = far.get(m.name); if (s) s.guess = m.text; return }
    case 'push': { const s = far.get(m.name); if (!s) return; await s.push(m.pcm); return post({ type: 'events', name: m.name, events: [], heard: s.heard }) }
    case 'close': { const s = far.get(m.name); far.delete(m.name); return s?.finish() }
    case 'file-open': file = new RemoteFile(hear, await listen(), new Hotwords(m.phrases, 0, []), m.phrases, m.once, (from, to) => post({ type: 'events', name: FILE, events: [{ type: 'missed', from, to }], heard: 0 })); file.speak(m.spoken ?? '')
  }
}

const early = (words: Word[]): Word[] => words.map(w => ({ ...w, start: Math.max(0, w.start - LATE), end: Math.max(0, w.end - LATE) }))

async function handle(m: Request): Promise<unknown> {
  const name = 'name' in m ? m.name : FILE
  const had = levels.get(name)
  switch (m.type) {
    case 'open': levels.set(name, m.hold ? new Near() : new Level()); return serve(m.hold ? { ...m, offset: m.offset - LATE } : m)
    case 'file-open': levels.set(name, m.hold ? new Near() : new Level()); return serve(m)
    case 'push': return serve({ ...m, pcm: had?.push(m.pcm) ?? m.pcm })
    case 'file-push': { const out = await serve({ ...m, pcm: had?.push(m.pcm) ?? m.pcm }) as Word[]; return had instanceof Near ? early(out) : out }
    case 'close': if (had instanceof Near) await serve({ type: 'push', name, pcm: had.push(new Float32Array(LATE * 16000)) }); return serve(m)
    case 'file-finish': {
      const tail = had instanceof Near ? await serve({ ...m, type: 'file-push', pcm: had.push(new Float32Array(LATE * 16000)) }) as Word[] : []
      const out = [...tail, ...await serve(m) as Word[]]
      return had instanceof Near ? early(out) : out
    }
    default: return serve(m)
  }
}

async function serve(m: Request): Promise<unknown> {
  if (remote && m.type !== 'init' && m.type !== 'file-push' && m.type !== 'file-finish') return ask(m, remote)
  switch (m.type) {
    case 'init': {
      const threads = self.crossOriginIsolated && !m.server ? m.threads : 1
      base = m.base
      remote = m.server ? server(m.server) : undefined
      ort.env.logLevel = 'error'
      ort.env.wasm.numThreads = threads
      ort.env.wasm.wasmPaths = { mjs: `${m.base}ort/ort-wasm-simd-threaded.mjs`, wasm: `${m.base}ort/ort-wasm-simd-threaded.wasm` }
      return post({ type: 'ready', threads })
    }
    case 'load': await (m.kind === 'live' ? loadLive() : loadFull()); return
    case 'check': {
      const tokens = (loaded.live ?? loaded.full)?.tokens ?? await tokensOf((await unpack(await read(LIVE))).tokens)
      const known = new Set(tokens.flatMap(t => [...t.plain]))
      return m.phrases.map(p => [...plain(p)].length > 1 && [...plain(p)].every(c => known.has(c) || /\d/.test(c)))
    }
    case 'open': {
      const parts = await loadLive()
      live.set(m.name, { s: new LiveSession(ort, parts, new Hotwords(m.phrases, m.score, parts.tokens), m.offset), heard: m.offset })
      return
    }
    case 'phrases': {
      const parts = await loadLive()
      const words = new Hotwords(m.phrases, m.score, parts.tokens)
      for (const x of live.values()) x.s.setWords(words)
      return
    }
    case 'push': {
      const x = live.get(m.name)
      if (!x) return
      x.heard += m.pcm.length / 16000
      return post({ type: 'events', name: m.name, events: await x.s.push(m.pcm), heard: x.heard })
    }
    case 'close': {
      const x = live.get(m.name)
      if (!x) return
      live.delete(m.name)
      return post({ type: 'events', name: m.name, events: await x.s.finish(), heard: x.heard })
    }
    case 'file-open': {
      const parts = await loadFull()
      file = new FileSession(ort, parts, new Hotwords(m.phrases, m.score, parts.tokens), new Vad(ort, parts.vad, PASSAGE))
      return
    }
    case 'file-push': if (!file) throw new Error('没有打开的录音'); return file.push(m.pcm)
    case 'file-finish': { if (!file) throw new Error('没有打开的录音'); const words = await file.finish(); file = undefined; return words }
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
