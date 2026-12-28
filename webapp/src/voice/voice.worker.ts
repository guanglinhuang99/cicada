import * as ort from 'onnxruntime-web/wasm'
import { BINS, fbank } from './fbank.ts'
import { normalized } from './cluster.ts'

let session: Promise<ort.InferenceSession> | undefined

function start(base: string, threads: number): Promise<ort.InferenceSession> {
  ort.env.logLevel = 'error'
  ort.env.wasm.numThreads = self.crossOriginIsolated ? threads : 1
  ort.env.wasm.wasmPaths = { mjs: `${base}ort/ort-wasm-simd-threaded.mjs`, wasm: `${base}ort/ort-wasm-simd-threaded.wasm` }
  return fetch(`${base}voiceprint.onnx`).then(r => { if (!r.ok) throw new Error(`声纹模型没有加载成功（${r.status}）`); return r.arrayBuffer() })
    .then(b => ort.InferenceSession.create(new Uint8Array(b), { executionProviders: ['wasm'], logSeverityLevel: 3 }))
}

async function embed(pcm: Float32Array): Promise<Float32Array | null> {
  const f = fbank(pcm)
  if (!f) return null
  const out = await (await session!).run({ feats: new ort.Tensor('float32', f, [1, f.length / BINS, BINS]) })
  return normalized(out.embs.data as Float32Array)
}

let queue = Promise.resolve()
self.onmessage = (ev: MessageEvent<{ id: number; base?: string; threads?: number; pcm?: Float32Array }>) => {
  const { id, base, threads, pcm } = ev.data
  if (base !== undefined) { session = start(base, threads ?? 1); session.catch(() => {}) }
  queue = queue.then(async () => {
    try { self.postMessage({ id, value: pcm ? await embed(pcm) : (await session, true) }) } catch (e) { self.postMessage({ id, error: e instanceof Error ? e.message : String(e) }) }
  })
}
