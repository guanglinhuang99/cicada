import * as ort from 'onnxruntime-web/wasm'
import { FULL, LIVE, unpack } from './catalog.ts'
import { Hotwords, plain, readTokens } from './hotwords.ts'
import { read } from './modelstore.ts'
import { FileSession, LiveSession } from './session.ts'
import type { AsrEvent } from './types.ts'
import { Vad } from './vad.ts'
import type { Parts } from './xasr.ts'

export type Kind = 'live' | 'full'
export type Request =
  | { type: 'init'; base: string; threads: number }
  | { type: 'load'; id: number; kind: Kind }
  | { type: 'check'; id: number; phrases: string[] }
  | { type: 'open'; name: string; phrases: string[]; score: number; offset: number }
  | { type: 'phrases'; phrases: string[]; score: number }
  | { type: 'push'; name: string; pcm: Float32Array }
  | { type: 'close'; id: number; name: string }
  | { type: 'file-open'; id: number; phrases: string[]; score: number }
  | { type: 'file-push'; id: number; pcm: Float32Array }
  | { type: 'file-finish'; id: number }
export type Reply =
  | { type: 'ready'; threads: number }
  | { type: 'done'; id: number; value?: unknown }
  | { type: 'error'; id?: number; message: string }
  | { type: 'events'; name: string; events: AsrEvent[]; heard: number }

const post = (m: Reply) => self.postMessage(m)
const loaded: { [K in Kind]?: Parts & { vad?: ort.InferenceSession } } = {}
const live = new Map<string, { s: LiveSession; heard: number }>()
let file: FileSession | undefined

const open = (b: Uint8Array) => ort.InferenceSession.create(b, { executionProviders: ['wasm'], logSeverityLevel: 3 })

async function load(kind: Kind): Promise<Parts & { vad?: ort.InferenceSession }> {
  const had = loaded[kind]
  if (had) return had
  const p = unpack(await read(kind === 'live' ? LIVE : FULL))
  return (loaded[kind] = { encoder: await open(p.encoder!), decoder: await open(p.decoder!), joiner: await open(p.joiner!), vad: p.vad && await open(p.vad), tokens: readTokens(new TextDecoder().decode(p.tokens)) })
}

async function handle(m: Request): Promise<unknown> {
  switch (m.type) {
    case 'init': {
      const threads = self.crossOriginIsolated ? m.threads : 1
      ort.env.logLevel = 'error'
      ort.env.wasm.numThreads = threads
      ort.env.wasm.wasmPaths = { mjs: `${m.base}ort/ort-wasm-simd-threaded.mjs`, wasm: `${m.base}ort/ort-wasm-simd-threaded.wasm` }
      return post({ type: 'ready', threads })
    }
    case 'load': await load(m.kind); return
    case 'check': {
      const { tokens } = loaded.live ?? loaded.full ?? await load('live')
      const known = new Set(tokens.flatMap(t => [...t.plain]))
      return m.phrases.map(p => [...plain(p)].length > 1 && [...plain(p)].every(c => known.has(c) || /\d/.test(c)))
    }
    case 'open': {
      const parts = await load('live')
      live.set(m.name, { s: new LiveSession(ort, parts, new Hotwords(m.phrases, m.score, parts.tokens), m.offset), heard: m.offset })
      return
    }
    case 'phrases': {
      const parts = await load('live')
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
      const parts = await load('full')
      file = new FileSession(ort, parts, new Hotwords(m.phrases, m.score, parts.tokens), new Vad(ort, parts.vad!))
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
