import { aloud } from './aloud.ts'
import type { AsrConfig } from '../asr/remote.ts'
import { Faster } from './faster.ts'

export type Tone = 'male' | 'female'
export interface TtsConfig extends AsrConfig { voices: Record<Tone, Record<string, string>> }
export interface Order { text: string; lang: 'en' | 'zh'; tone: Tone; speed: number }

const LANGUAGE = { en: 'english', zh: 'chinese' }
const GAP = 0.15
const LEAD = 0.05
const SOON = 2.5

// 边合成边返回时，服务会发来一个接一个完整的 WAV
export class Wavs {
  rate = 24000
  private rest = new Uint8Array(0)
  private left = 0

  push(bytes: Uint8Array): Float32Array {
    const all = new Uint8Array(this.rest.length + bytes.length)
    all.set(this.rest); all.set(bytes, this.rest.length)
    const view = new DataView(all.buffer)
    const tag = (i: number) => String.fromCharCode(...all.subarray(i, i + 4))
    const out: number[] = []
    let at = 0
    for (;;) {
      if (this.left > 0) {
        const n = Math.min(this.left, all.length - at) & ~1
        for (let i = at; i < at + n; i += 2) out.push(view.getInt16(i, true) / 32768)
        at += n
        this.left -= n
        if (this.left > 1) break
        this.left = 0
        continue
      }
      if (at + 12 > all.length) break
      if (tag(at) !== 'RIFF') throw new Error('朗读服务返回的不是声音')
      let i = at + 12
      let size = -1
      while (i + 8 <= all.length) {
        const n = view.getUint32(i + 4, true)
        if (tag(i) === 'data') { size = n; break }
        if (tag(i) === 'fmt ' && i + 16 <= all.length) this.rate = view.getUint32(i + 12, true)
        i += 8 + n + (n & 1)
      }
      if (size < 0) break
      at = i + 8
      this.left = size
    }
    this.rest = all.slice(at)
    return Float32Array.from(out)
  }
}

const QUIET = 0.015

// 合成的声音首尾各有小半秒空白，裁掉就少等
export class Trim {
  private begun = false
  private held: Float32Array[] = []

  push(pcm: Float32Array): Float32Array {
    let first = 0
    while (first < pcm.length && Math.abs(pcm[first]) < QUIET) first++
    if (first === pcm.length) { if (this.begun) this.held.push(pcm); return new Float32Array(0) }
    let last = pcm.length
    while (Math.abs(pcm[last - 1]) < QUIET) last--
    const parts = [...this.held, pcm.subarray(this.begun ? 0 : first, last)]
    this.begun = true
    this.held = last < pcm.length ? [pcm.slice(last)] : []
    const out = new Float32Array(parts.reduce((n, p) => n + p.length, 0))
    let at = 0
    for (const p of parts) { out.set(p, at); at += p.length }
    return out
  }
}

class Clip {
  chunks: { pcm: Float32Array; rate: number }[] = []
  done = false
  problem?: Error
  private wake?: () => void

  constructor(c: TtsConfig, o: Order, signal: AbortSignal) {
    void this.load(c, o, signal).catch(e => { this.problem = e as Error }).finally(() => { this.done = true; this.wake?.() })
  }

  private async load(c: TtsConfig, o: Order, signal: AbortSignal): Promise<void> {
    const r = await fetch(`${c.baseUrl.trim().replace(/\/+$/, '')}/audio/speech`, {
      method: 'POST', credentials: 'omit', referrerPolicy: 'no-referrer', signal: AbortSignal.any([signal, AbortSignal.timeout(60000)]),
      headers: { 'content-type': 'application/json', ...(c.key.trim() ? { authorization: `Bearer ${c.key.trim()}` } : {}) },
      body: JSON.stringify({ model: c.model, input: o.lang === 'en' ? aloud(o.text) : o.text, voice: c.voices[o.tone][o.lang], lang_code: LANGUAGE[o.lang], response_format: 'wav', stream: true, streaming_interval: 0.4 }),
    })
    if (!r.ok || !r.body) throw new Error(`朗读服务出错了（${r.status}）`)
    const wavs = new Wavs()
    const reader = r.body.getReader()
    const trim = new Trim()
    let faster: Faster | undefined
    for (;;) {
      const { done, value } = await reader.read()
      const raw = done ? new Float32Array(0) : trim.push(wavs.push(value))
      if (raw.length) faster ??= new Faster(o.speed, wavs.rate)
      const pcm = faster?.push(raw, done)
      if (pcm?.length) { this.chunks.push({ pcm, rate: wavs.rate }); this.wake?.() }
      if (done) break
    }
  }

  more(): Promise<void> { return this.chunks.length || this.done ? Promise.resolve() : new Promise(ok => { this.wake = ok }) }
}

export interface Saying { began: () => void; soon: () => void; pipe?: (pcm: Float32Array, rate: number) => void }

// 按先后念。快念完时先说一声（soon），好让下一段赶上
export class Mouth {
  private ctx: AudioContext
  private at = 0
  private last: Promise<unknown> = Promise.resolve()
  private stopped = new AbortController()

  // sink：从哪个扬声器出声，默认是电脑平时用的
  constructor(sink?: string) { this.ctx = new AudioContext(sink ? { sinkId: sink } as AudioContextOptions : {}) }
  get locked(): boolean { return this.ctx.state !== 'running' }
  unlock(): Promise<void> { return this.ctx.resume() }
  onState(f: () => void): void { this.ctx.onstatechange = f }

  // 给了 pipe 就不在本机出声，念的声音交给它
  say(c: TtsConfig, o: Order, on: Saying): Promise<void> {
    const clip = new Clip(c, o, this.stopped.signal)
    const mine = this.last.catch(() => {}).then(() => this.play(clip, on))
    this.last = mine
    return mine
  }

  private async play(clip: Clip, on: Saying): Promise<void> {
    let first = true
    for (;;) {
      await clip.more()
      if (this.stopped.signal.aborted) return
      const chunk = clip.chunks.shift()
      if (!chunk) break
      const start = Math.max(this.at, this.ctx.currentTime + LEAD)
      if (on.pipe) on.pipe(chunk.pcm, chunk.rate)
      else {
        const buffer = this.ctx.createBuffer(1, chunk.pcm.length, chunk.rate)
        buffer.copyToChannel(chunk.pcm as Float32Array<ArrayBuffer>, 0)
        const node = this.ctx.createBufferSource()
        node.buffer = buffer
        node.connect(this.ctx.destination)
        node.start(start)
      }
      this.at = start + chunk.pcm.length / chunk.rate
      if (first) { first = false; on.began() }
    }
    if (clip.problem) throw clip.problem
    const until = (t: number) => new Promise(ok => setTimeout(ok, Math.max(0, t - this.ctx.currentTime) * 1000))
    await until(this.at - SOON)
    on.soon()
    await until(this.at + GAP)
  }

  close(): void { this.stopped.abort(); void this.ctx.close().catch(() => {}) }
}
