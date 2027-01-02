import { CHUNK, type Db } from '../store/db.ts'
import type { Track } from '../core/models.ts'
import { wavHeader } from '../core/export.ts'
import { lift, speechLevel, volumes } from './level.ts'

export class Recorder {
  private buf = new Int16Array(CHUNK)
  private n = 0
  private i = 0
  private loud = false
  private db: Db
  private sid: string
  private track: Track
  private onError: (e: unknown) => void
  private writes: Promise<void> = Promise.resolve()
  broken?: unknown

  constructor(db: Db, sid: string, track: Track, onError: (e: unknown) => void, from = 0) { this.db = db; this.sid = sid; this.track = track; this.onError = onError; this.i = Math.floor(from / CHUNK); this.n = from % CHUNK }

  push(pcm: Float32Array): void {
    for (const v of pcm) {
      const s = Math.max(-32768, Math.min(32767, Math.round(v * 32767)))
      if (s) this.loud = true
      this.buf[this.n++] = s
      if (this.n === CHUNK) this.write()
    }
  }

  private write(): void {
    const { i, loud } = this
    const part = this.buf.slice(0, this.n)
    this.i++
    this.n = 0
    this.loud = false
    if (loud) this.store(i, part)
  }

  save(): void {
    if (!this.n || !this.loud) return
    const { i } = this
    const part = this.buf.slice(0, this.n)
    this.store(i, part)
  }

  private store(i: number, part: Int16Array): void { this.writes = this.writes.then(() => this.db.putAudio(this.sid, this.track, i, part)).then(() => { this.broken = undefined }, e => { this.broken = e; this.onError(e) }) }

  async finish(): Promise<void> { this.save(); await this.writes }
  settled(): Promise<void> { return this.writes }
}

export class AudioReader {
  private cache = new Map<string, Int16Array | undefined>()
  private db: Db
  private sid: string
  constructor(db: Db, sid: string) { this.db = db; this.sid = sid }

  async chunk(track: Track, i: number): Promise<Int16Array | undefined> {
    const k = `${track}${i}`
    if (!this.cache.has(k)) {
      if (this.cache.size > 6) this.cache.delete(this.cache.keys().next().value!)
      this.cache.set(k, await this.db.audio(this.sid, track, i))
    }
    return this.cache.get(k)
  }

  async slice(track: Track, start: number, end: number): Promise<Float32Array<ArrayBuffer>> {
    const a = Math.max(0, Math.floor(start * 16000))
    const b = Math.max(a, Math.floor(end * 16000))
    const out = new Float32Array(b - a)
    for (let i = Math.floor(a / CHUNK); i * CHUNK < b; i++) {
      const c = await this.chunk(track, i)
      if (!c) continue
      const from = Math.max(a, i * CHUNK)
      const to = Math.min(b, i * CHUNK + c.length)
      for (let k = from; k < to; k++) out[k - a] = c[k - i * CHUNK] / 32768
    }
    return out
  }
}

export type Span = [number, number]

async function louder(db: Db, sid: string, t: Track, n: number, spans?: Span[]): Promise<number> {
  const all: number[] = []
  if (spans) {
    const reader = new AudioReader(db, sid)
    const step = Math.ceil(spans.length / 60)
    for (const [i, [a, b]] of spans.entries()) if (i % step === 0) all.push(...volumes(await reader.slice(t, a, b)))
    const own = all.sort((a, b) => a - b)[Math.floor(all.length * 0.95)]
    return own ? lift(own) : 1
  }
  for (let i = 0; i < n; i += Math.ceil(n / 60)) { const c = await db.audio(sid, t, i); if (c) all.push(...volumes(c, 32768)) }
  const loud = speechLevel(all)
  return loud ? lift(loud) : 1
}

export async function wav(db: Db, sid: string, tracks: Track[], loud = false, mine?: Span[]): Promise<Blob | undefined> {
  const counts = await Promise.all(tracks.map(t => db.chunks(sid, t)))
  const n = Math.max(0, ...counts)
  if (!n) return undefined
  const gains = await Promise.all(tracks.map((t, k) => (loud ? louder(db, sid, t, counts[k], t === 'mic' ? mine : undefined) : 1)))
  const parts: Blob[] = []
  let batch: ArrayBuffer[] = []
  let samples = 0
  for (let i = 0; i < n; i++) {
    const got = (await Promise.all(tracks.map(async (t, k) => { const c = await db.audio(sid, t, i); return c && gains[k] > 1 ? c.map(v => Math.max(-32768, Math.min(32767, v * gains[k]))) : c }))).filter(x => !!x)
    const size = i < n - 1 ? CHUNK : Math.max(...got.map(g => g.length))
    let out = new Int16Array(size)
    if (got.length === 1 && got[0].length === size) out = got[0]
    else for (const g of got) for (let k = 0; k < g.length; k++) out[k] = Math.max(-32768, Math.min(32767, out[k] + g[k]))
    batch.push(out.buffer)
    samples += size
    if (batch.length === 24) { parts.push(new Blob(batch)); batch = [] }
  }
  return new Blob([wavHeader(samples), ...parts, ...batch], { type: 'audio/wav' })
}
