import type { InferenceSession, TypedTensor } from 'onnxruntime-web'
import type { Ort } from './xasr.ts'

const HOP = 512
const CONTEXT = 64
const RATE = 16000
const ON = 0.2
const OFF = 0.1
const PAD = 0.5
const SHORT = 0.15

export interface Cut { silence: number; eager: number; longest: number }
export const SENTENCE: Cut = { silence: 0.6, eager: 12, longest: 20 }
// 一段声音里先后有两种语言时，识别服务常只写出其中一种，所以停得更短就断开
export const TURNS: Cut = { silence: 0.4, eager: 12, longest: 20 }
// 同声传译时说长句也要早点断开，边说边译
export const BRISK: Cut = { silence: 0.5, eager: 6, longest: 12 }
export const PASSAGE: Cut = { silence: 3, eager: 20, longest: 30 }

export interface Speech { pcm: Float32Array; at: number }

export class Vad {
  private ort: Ort
  private model: InferenceSession
  cut: Cut
  private state = new Float32Array(256)
  private context = new Float32Array(CONTEXT)
  private rest = new Float32Array(0)
  private kept: Float32Array[] = []
  private first = 0
  private n = 0
  private from = -1
  private last = -1

  constructor(ort: Ort, model: InferenceSession, cut: Cut) { this.ort = ort; this.model = model; this.cut = cut }

  private async chance(x: Float32Array): Promise<number> {
    const input = new Float32Array(CONTEXT + HOP)
    input.set(this.context)
    input.set(x, CONTEXT)
    this.context = x.slice(HOP - CONTEXT)
    const o = await this.model.run({ input: new this.ort.Tensor('float32', input, [1, input.length]), state: new this.ort.Tensor('float32', this.state, [2, 1, 128]), sr: new this.ort.Tensor('int64', BigInt64Array.from([BigInt(RATE)]), []) })
    this.state = (o.stateN as TypedTensor<'float32'>).data.slice()
    return (o.output as TypedTensor<'float32'>).data[0]
  }

  private slice(a: number, b: number): Speech {
    const from = Math.max(this.first, a)
    const pcm = new Float32Array((b - from) * HOP)
    for (let i = from; i < b; i++) if (this.kept[i - this.first]) pcm.set(this.kept[i - this.first], (i - from) * HOP)
    return { pcm, at: (from * HOP) / RATE }
  }

  private forget(before: number): void {
    const n = Math.min(this.kept.length, Math.max(0, before - this.first))
    this.kept.splice(0, n)
    this.first += n
  }

  async push(pcm: Float32Array): Promise<Speech[]> {
    const all = new Float32Array(this.rest.length + pcm.length)
    all.set(this.rest); all.set(pcm, this.rest.length)
    const out: Speech[] = []
    const pad = Math.ceil((PAD * RATE) / HOP)
    const frames = (s: number) => (s * RATE) / HOP
    let at = 0
    for (; at + HOP <= all.length; at += HOP) {
      const x = all.slice(at, at + HOP)
      const p = await this.chance(x)
      this.kept.push(x)
      const i = this.n++
      if (this.from < 0) { if (p >= ON) { this.from = i; this.last = i } else this.forget(i - pad); continue }
      if (p >= OFF) this.last = i
      const quiet = i - this.last
      const long = i - this.from
      if (quiet >= frames(this.cut.silence) || (long > frames(this.cut.eager) && quiet >= frames(0.2)) || long > frames(this.cut.longest)) {
        if (this.last - this.from >= frames(SHORT)) out.push(this.slice(this.from - pad, Math.min(i + 1, this.last + 1 + pad)))
        this.forget(this.last + 1)
        this.from = -1
      }
    }
    this.rest = all.slice(at)
    return out
  }

  get current(): Speech | undefined { return this.from < 0 ? undefined : this.slice(this.from - Math.ceil((PAD * RATE) / HOP), this.n) }

  finish(): Speech[] {
    const { current } = this
    this.from = -1
    return current ? [current] : []
  }
}
