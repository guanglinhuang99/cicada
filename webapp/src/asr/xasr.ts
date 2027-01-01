import type { InferenceSession, Tensor, TypedTensor } from 'onnxruntime-web'
import { BINS, FRAME, SHIFT, banks, logMel } from '../audio/mel.ts'
import { release } from './outside.ts'
import { FRONT } from './pieces.ts'
import { Hotwords, type State, type Token } from './hotwords.ts'

export type Ort = { Tensor: typeof Tensor }
export interface Parts { encoder: InferenceSession; decoder: InferenceSession; joiner: InferenceSession; tokens: Token[] }
export interface FileParts extends Parts { front: InferenceSession; vad: InferenceSession }
export interface Heard { id: number; at: number }

const BEAM = 4
const SKIP = 0.5
export const STEP = 0.04
const DIM = 512
const LEFT = 120
const TAIL = 8000
const BANKS = banks(7600)

interface Hyp { a: number; b: number; key: string; p: number; state: State; tail?: Link }
interface Link { id: number; at: number; prev?: Link }

export class Features {
  private pcm = new Float32Array(0)
  private from = -LEFT
  private started = false
  frames: Float32Array[] = []

  push(add: Float32Array): void {
    const joined = new Float32Array(this.pcm.length + add.length)
    joined.set(this.pcm); joined.set(add, this.pcm.length)
    this.pcm = joined
    if (!this.started) {
      if (this.pcm.length < FRAME) return
      const head = new Float32Array(LEFT + this.pcm.length)
      for (let i = 0; i < LEFT; i++) head[i] = this.pcm[LEFT - 1 - i]
      head.set(this.pcm, LEFT)
      this.pcm = head
      this.from = 0
      this.started = true
    }
    while (this.from + FRAME <= this.pcm.length) {
      const f = new Float32Array(BINS)
      logMel(this.pcm, this.from, 1, BANKS, f, 0)
      this.frames.push(f)
      this.from += SHIFT
    }
    this.pcm = this.pcm.slice(this.from)
    this.from = 0
  }
}

export class Search {
  private hyps: Hyp[]
  private ort: Ort
  private parts: Parts
  private cache = new Map<number, Float32Array>()
  private words: Hotwords
  private wide: boolean

  constructor(ort: Ort, parts: Parts, words: Hotwords) {
    this.ort = ort; this.parts = parts; this.words = words
    const [y] = parts.decoder.inputMetadata
    this.wide = y.isTensor && y.type === 'int64'
    this.hyps = [this.fresh()]
  }

  private fresh(): Hyp { return { a: 0, b: 0, key: '', p: 0, state: this.words.root } }
  reset(): void { this.hyps = [this.fresh()] }

  setWords(w: Hotwords): void { this.words = w; for (const h of this.hyps) h.state = w.root }

  private async context(h: Hyp): Promise<Float32Array> {
    const k = h.a * 8192 + h.b
    const had = this.cache.get(k)
    if (had) return had
    const o = await this.parts.decoder.run({ y: this.wide ? new this.ort.Tensor('int64', BigInt64Array.from([BigInt(h.a), BigInt(h.b)]), [1, 2]) : new this.ort.Tensor('int32', Int32Array.from([h.a, h.b]), [1, 2]) })
    const v = (o.decoder_out as TypedTensor<'float32'>).data.slice()
    if (this.cache.size > 4000) this.cache.clear()
    this.cache.set(k, v)
    return v
  }

  async frame(enc: Float32Array, at: number): Promise<void> {
    const n = this.hyps.length
    const e = new Float32Array(n * DIM)
    const d = new Float32Array(n * DIM)
    for (let i = 0; i < n; i++) { e.set(enc, i * DIM); d.set(await this.context(this.hyps[i]), i * DIM) }
    const o = await this.parts.joiner.run({ encoder_out: new this.ort.Tensor('float32', e, [n, DIM]), decoder_out: new this.ort.Tensor('float32', d, [n, DIM]) })
    const logit = (o.logit as TypedTensor<'float32'>).data
    const V = logit.length / n
    const top: { p: number; h: number; id: number }[] = []
    const offer = (p: number, h: number, id: number): void => {
      if (top.length === BEAM && p <= top[BEAM - 1].p) return
      let i = top.length
      while (i > 0 && top[i - 1].p < p) i--
      top.splice(i, 0, { p, h, id })
      if (top.length > BEAM) top.pop()
    }
    for (let i = 0; i < n; i++) {
      const h = this.hyps[i]
      const base = i * V
      let max = -Infinity
      for (let k = 0; k < V; k++) if (logit[base + k] > max) max = logit[base + k]
      let sum = 0
      for (let k = 0; k < V; k++) sum += Math.exp(logit[base + k] - max)
      const zero = h.p - max - Math.log(sum)
      const steps = this.words.steps(h.state)
      const leave = this.words.leave(h.state)
      for (let k = 0; k < V; k++) {
        const quiet = k === 0 || !this.parts.tokens[k]?.plain
        offer(zero + logit[base + k] - (k === 0 ? SKIP : 0) + (quiet ? 0 : steps.get(k)?.bonus ?? leave), i, k)
      }
    }
    for (const b of [logit, e, d]) release(b)
    const next = new Map<string, Hyp>()
    for (const t of top) {
      const h = this.hyps[t.h]
      let made: Hyp
      if (t.id === 0) made = { ...h, p: t.p }
      else {
        const plain = this.parts.tokens[t.id]?.plain
        made = { a: h.b, b: t.id, key: `${h.key},${t.id}`, p: t.p, state: plain ? this.words.steps(h.state).get(t.id)?.to ?? this.words.root : h.state, tail: { id: t.id, at, prev: h.tail } }
      }
      const same = next.get(made.key)
      if (same) same.p = Math.max(same.p, made.p) + Math.log1p(Math.exp(-Math.abs(same.p - made.p)))
      else next.set(made.key, made)
    }
    this.hyps = [...next.values()]
  }

  best(): Heard[] { return list(this.leader()) }
  get busy(): boolean { const h = this.leader(); return h.state !== this.words.root && !h.state.end }
  private leader(): Hyp { return this.hyps.reduce((a, b) => (b.p > a.p ? b : a)) }

  take(n: number): Heard[] {
    const best = this.best()
    const head = best.slice(0, n)
    const same = (h: Heard[]) => h.length >= n && head.every((x, i) => h[i].id === x.id)
    this.hyps = this.hyps.flatMap(h => {
      const heard = list(h)
      if (!same(heard)) return []
      let tail: Link | undefined
      for (const x of heard.slice(n)) tail = { ...x, prev: tail }
      return [{ ...h, tail, key: heard.slice(n).map(x => `,${x.id}`).join('') }]
    })
    const top = Math.max(...this.hyps.map(h => h.p))
    for (const h of this.hyps) h.p -= top
    return head
  }
}

function list(h: Hyp): Heard[] {
  const out: Heard[] = []
  for (let l = h.tail; l; l = l.prev) out.push({ id: l.id, at: l.at })
  return out.reverse()
}

export class Stream {
  private features = new Features()
  private states: Record<string, Tensor>
  frames = 0
  private ort: Ort
  private parts: Parts
  readonly search: Search
  private size: number
  private hop: number

  constructor(ort: Ort, parts: Parts, words: Hotwords) {
    this.ort = ort; this.parts = parts
    this.search = new Search(ort, parts, words)
    this.states = {}
    let size = 0
    for (const m of parts.encoder.inputMetadata) {
      if (!m.isTensor) continue
      const shape = m.shape.map(v => (typeof v === 'number' ? v : 1))
      if (m.name === 'x') { size = shape[1]; continue }
      const n = shape.reduce((a, b) => a * b, 1)
      this.states[m.name] = m.type === 'int64' ? new ort.Tensor('int64', new BigInt64Array(n), shape) : new ort.Tensor('float32', new Float32Array(n), shape)
    }
    this.size = size
    this.hop = size - 13
  }

  async push(pcm: Float32Array): Promise<boolean> {
    this.features.push(pcm)
    const f = this.features.frames
    const ready = f.length >= this.size
    while (f.length >= this.size) {
      const x = new Float32Array(this.size * BINS)
      for (let i = 0; i < this.size; i++) x.set(f[i], i * BINS)
      f.splice(0, this.hop)
      const o = await this.parts.encoder.run({ ...this.states, x: new this.ort.Tensor('float32', x, [1, this.size, BINS]) })
      for (const k in this.states) { release((this.states[k] as TypedTensor<'float32' | 'int64'>).data); this.states[k] = o[`new_${k}`] }
      const enc = (o.encoder_out as TypedTensor<'float32'>).data
      for (let i = 0; i < enc.length / DIM; i++) await this.search.frame(enc.subarray(i * DIM, (i + 1) * DIM), this.frames++ * STEP)
      for (const b of [x, enc]) release(b)
    }
    return ready
  }
}

const PIECE = 200
const EDGE = 3
const REACH = 9

async function opening(ort: Ort, front: InferenceSession, f: Float32Array[]): Promise<Tensor> {
  const n = Math.floor((f.length - REACH) / 2) + 1
  let all: Float32Array | undefined
  let wide = 0
  for (let a = 0; a < n; a += PIECE) {
    const b = Math.min(n, a + PIECE)
    const lo = Math.max(0, a - EDGE)
    const size = (Math.min(n, b + EDGE) - lo - 1) * 2 + REACH
    const x = new Float32Array(size * BINS)
    for (let i = 0; i < size; i++) x.set(f[lo * 2 + i], i * BINS)
    const o = (await front.run({ x: new ort.Tensor('float32', x, [1, size, BINS]) }))[FRONT] as TypedTensor<'float32'>
    wide = o.dims[2]
    all ??= new Float32Array(n * wide)
    all.set(o.data.subarray((a - lo) * wide, (b - lo) * wide), a * wide)
    for (const k of [x, o.data]) release(k)
  }
  return new ort.Tensor('float32', all!, [1, n, wide])
}

export async function encode(ort: Ort, parts: FileParts, pcm: Float32Array, each: (enc: Float32Array, at: number) => Promise<void>): Promise<number> {
  const features = new Features()
  features.push(pcm)
  features.push(new Float32Array(TAIL))
  const size = features.frames.length
  const x = await opening(ort, parts.front, features.frames)
  const o = await parts.encoder.run({ [FRONT]: x, x_lens: new ort.Tensor('int32', Int32Array.from([size]), [1]) })
  const enc = (o.encoder_out as TypedTensor<'float32'>).data
  const n = enc.length / DIM
  for (let i = 0; i < n; i++) await each(enc.subarray(i * DIM, (i + 1) * DIM), i * STEP)
  for (const b of [x.data as Float32Array, enc]) release(b)
  return n
}
