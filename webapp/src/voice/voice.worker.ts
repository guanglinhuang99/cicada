import * as ort from 'onnxruntime-web/wasm'
import { openModel, release } from '../asr/outside.ts'
import { watchEngine } from '../core/engines.ts'
import { even } from '../audio/level.ts'
import { BINS, fbank } from './fbank.ts'
import { SPAN, decode } from './turns.ts'
import { group, normalized, type Win } from './cluster.ts'

export type Ask = { base: string; threads: number } | { embed: Float32Array } | { turn: Float32Array } | { group: Win[]; count?: number }

interface Models { voice: ort.InferenceSession; turns: ort.InferenceSession }
let models: Promise<Models> | undefined

async function start(base: string, threads: number): Promise<Models> {
  ort.env.logLevel = 'error'
  ort.env.wasm.numThreads = self.crossOriginIsolated ? threads : 1
  ort.env.wasm.wasmPaths = { mjs: `${base}ort/ort-wasm-simd-threaded.mjs`, wasm: `${base}ort/ort-wasm-simd-threaded.wasm` }
  const [voice, turns] = await Promise.all(['voiceprint.onnx', 'turns.onnx'].map(async f => {
    const r = await fetch(base + f)
    if (!r.ok) throw new Error(`区分说话人的模型没有加载成功（${r.status}）`)
    return new Uint8Array(await r.arrayBuffer())
  }))
  const made = { voice: await openModel(ort, voice), turns: await openModel(ort, turns) }
  release(voice)
  release(turns)
  return made
}

async function embed(pcm: Float32Array): Promise<Float32Array | null> {
  const f = fbank(pcm)
  if (!f) return null
  const out = await (await models!).voice.run({ feats: new ort.Tensor('float32', f, [1, f.length / BINS, BINS]) })
  return normalized(out.embs.data as Float32Array)
}

async function turn(pcm: Float32Array): Promise<Uint8Array> {
  const x = new Float32Array(SPAN * 16000)
  x.set(even(pcm.subarray(0, x.length)))
  const { turns } = await models!
  const out = await turns.run({ [turns.inputNames[0]]: new ort.Tensor('float32', x, [1, 1, x.length]) })
  return decode(out[turns.outputNames[0]].data as Float32Array)
}

async function answer(m: Ask): Promise<unknown> {
  if ('embed' in m) return embed(m.embed)
  if ('turn' in m) return turn(m.turn)
  if ('group' in m) return group(m.group, m.count)
  await models
  return true
}

watchEngine(memory => self.postMessage({ memory }))

let queue = Promise.resolve()
self.onmessage = (ev: MessageEvent<{ id: number; ask: Ask }>) => {
  const { id, ask } = ev.data
  if ('base' in ask) { models = start(ask.base, ask.threads); models.catch(() => {}) }
  queue = queue.then(async () => { try { self.postMessage({ id, value: await answer(ask) }) } catch (e) { self.postMessage({ id, error: e instanceof Error ? e.message : String(e) }) } })
}
