import type { InferenceSession, Tensor, TypedTensor } from 'onnxruntime-web'
import { BINS, FRAME, SHIFT, banks, logMel } from '../audio/mel.ts'
import { Hotwords, type State, type Token } from './hotwords.ts'

type Ort = { Tensor: typeof Tensor }
export interface Parts { encoder: InferenceSession; decoder: InferenceSession; joiner: InferenceSession; tokens: Token[] }
export interface Heard { id: number; at: number }

const BEAM = 4
const STEP = 0.04
const DIM = 512
const LEFT = 120
const BANKS = banks(7600)

interface Hyp { a: number; b: number; key: string; p: number; state: State; tail?: Link }
interface Link { id: number; at: number; prev?: Link; n: number }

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

  constructor(ort: Ort, parts: Parts, words: Hotwords) {
    this.ort = ort; this.parts = parts; this.words = words
    this.hyps = [this.fresh()]
  }

  private fresh(): Hyp { return { a: 0, b: 0, key: '', p: 0, state: this.words.root } }
  reset(): void { this.hyps = [this.fresh()] }

  setWords(w: Hotwords): void { this.words = w; for (const h of this.hyps) { h.p += 0; h.state = w.root } }

  private async context(h: Hyp): Promise<Float32Array> {
    const k = h.a * 8192 + h.b
    const had = this.cache.get(k)
    if (had) return had
    const o = await this.parts.decoder.run({ y: new this.ort.Tensor('int64', BigInt64Array.from([BigInt(h.a), BigInt(h.b)]), [1, 2]) })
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
        offer(zero + logit[base + k] + (quiet ? 0 : steps.get(k)?.bonus ?? leave), i, k)
      }
    }
    const next = new Map<string, Hyp>()
    for (const t of top) {
      const h = this.hyps[t.h]
      let made: Hyp
      if (t.id === 0) made = { ...h, p: t.p }
      else {
        const plain = this.parts.tokens[t.id]?.plain
        made = { a: h.b, b: t.id, key: `${h.key},${t.id}`, p: t.p, state: plain ? this.words.steps(h.state).get(t.id)?.to ?? this.words.root : h.state, tail: { id: t.id, at, prev: h.tail, n: (h.tail?.n ?? 0) + 1 } }
      }
      const same = next.get(made.key)
      if (same) same.p = Math.max(same.p, made.p) + Math.log1p(Math.exp(-Math.abs(same.p - made.p)))
      else next.set(made.key, made)
    }
    this.hyps = [...next.values()]
  }

  best(): { heard: Heard[]; busy: boolean } {
    const h = this.hyps.reduce((a, b) => (b.p > a.p ? b : a))
    const heard: Heard[] = []
    for (let l = h.tail; l; l = l.prev) heard.push({ id: l.id, at: l.at })
    return { heard: heard.reverse(), busy: h.state !== this.words.root && !h.state.end }
  }
}

export class Stream {
  private features = new Features()
  private states: Record<string, Tensor>
  private frames = 0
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

  async push(pcm: Float32Array): Promise<void> {
    this.features.push(pcm)
    const f = this.features.frames
    while (f.length >= this.size) {
      const x = new Float32Array(this.size * BINS)
      for (let i = 0; i < this.size; i++) x.set(f[i], i * BINS)
      f.splice(0, this.hop)
      const o = await this.parts.encoder.run({ ...this.states, x: new this.ort.Tensor('float32', x, [1, this.size, BINS]) })
      for (const k in this.states) this.states[k] = o[`new_${k}`]
      const enc = (o.encoder_out as TypedTensor<'float32'>).data
      for (let i = 0; i < enc.length / DIM; i++) await this.search.frame(enc.subarray(i * DIM, (i + 1) * DIM), this.frames++ * STEP)
    }
  }
}
