const FRAME = 320
const KEEP = 750
const TARGET = 0.06
const FAINTEST = 0.0002
const CONTRAST = 3
const CLIMB = 1.05
const PEAK = 0.95
const OWN = 3
const START = 4
const STAY = 8
const RANGE = 10
const SECOND = 50
const WINDOW = 150
const AHEAD = 10
const AFTER = 20

export function speechLevel(rms: number[]): number | undefined {
  const heard = rms.filter(v => v > 0).sort((a, b) => a - b)
  if (heard.length < 10) return undefined
  const loud = heard[Math.floor(heard.length * 0.95)]
  const quiet = heard[Math.floor(heard.length * 0.1)]
  return loud >= FAINTEST && (loud >= quiet * CONTRAST || heard.length < rms.length / 2) ? loud : undefined
}

export const lift = (loud: number): number => Math.max(1, TARGET / loud)

export function volumes(pcm: Float32Array | Int16Array, scale = 1): number[] {
  const out: number[] = []
  for (let i = 0; i + FRAME <= pcm.length; i += FRAME) {
    let e = 0
    for (let k = i; k < i + FRAME; k++) e += (pcm[k] / scale) ** 2
    out.push(Math.sqrt(e / FRAME))
  }
  return out
}

export function even(pcm: Float32Array): Float32Array {
  const loud = speechLevel(volumes(pcm))
  const gain = loud ? lift(loud) : 1
  return gain === 1 ? pcm : pcm.map(v => Math.max(-1, Math.min(1, v * gain)))
}

export interface Said { loud: number; seconds: number }

const at = (list: number[], share: number): number => [...list].sort((a, b) => a - b)[Math.floor(list.length * share)] ?? 0

export function said(pcm: Float32Array, words: { start: number; end: number }[]): Said {
  const from = words[0].start
  const each = words.map(w => at(volumes(pcm.subarray(Math.round((w.start - from) * 16000), Math.round((w.end - from) * 16000))), 0.8)).filter(v => v > 0)
  return { loud: at(each, 0.5), seconds: words.reduce((n, w) => n + w.end - w.start, 0) }
}

const usual = (list: number[], top: number): number => at(list.filter(v => v <= top && v >= top / RANGE), 0.5)

export function ownLevel(list: Said[]): number | undefined {
  let seconds = 0
  const top = [...list].sort((a, b) => b.loud - a.loud).find(x => (seconds += x.seconds) >= OWN)?.loud
  return top && usual(list.map(x => x.loud), top)
}

export const aside = (x: Said, own: number | undefined): boolean => own !== undefined && x.loud > 0 && x.loud < own / START

export class Level {
  private seen: number[] = []
  private gain = 1
  private want = 1
  private known = false

  push(pcm: Float32Array): Float32Array {
    this.seen.push(...volumes(pcm))
    this.seen.splice(0, this.seen.length - Math.max(KEEP, pcm.length / FRAME))
    const loud = speechLevel(this.seen)
    if (loud !== undefined) {
      this.want = lift(loud)
      if (!this.known) { this.known = true; this.gain = this.want }
    }
    if (this.gain === 1 && this.want === 1) return pcm
    const out = new Float32Array(pcm.length)
    for (let i = 0; i < pcm.length; i += FRAME) {
      const end = Math.min(pcm.length, i + FRAME)
      let top = 0
      for (let k = i; k < end; k++) top = Math.max(top, Math.abs(pcm[k]))
      const from = Math.min(this.gain, top ? PEAK / top : Infinity)
      this.gain = Math.max(1, Math.min(this.want > this.gain ? Math.min(this.want, this.gain * CLIMB) : Math.max(this.want, this.gain / CLIMB), top ? PEAK / top : Infinity))
      const step = (this.gain - from) / (end - i)
      for (let k = i; k < end; k++) out[k] = Math.max(-1, Math.min(1, pcm[k] * (from + step * (k - i))))
    }
    return out
  }
}

export const LATE = (AHEAD * FRAME) / 16000

export class Near {
  private seen: number[] = []
  private next = 0
  private levels: number[] = []
  private own = 0
  private kept = new Float32Array(AHEAD * FRAME)
  private open = 0
  private gain = 1

  push(pcm: Float32Array): Float32Array {
    const fresh = volumes(pcm)
    this.seen.push(...fresh)
    for (; this.seen.length - this.next >= SECOND; this.next += SECOND) {
      const loud = speechLevel(this.seen.slice(Math.max(0, this.next + SECOND - WINDOW), this.next + SECOND))
      if (loud) this.levels.push(loud)
    }
    const old = Math.max(0, this.next - WINDOW)
    this.seen.splice(0, old)
    this.next -= old
    this.own = usual(this.levels, at(this.levels, 0.98))
    const all = new Float32Array(this.kept.length + pcm.length)
    all.set(this.kept)
    all.set(pcm, this.kept.length)
    this.kept = all.slice(pcm.length)
    const heard = volumes(all)
    const out = all.slice(0, pcm.length)
    const lifted = this.own ? lift(this.own) : 1
    for (let f = 0; f * FRAME < out.length; f++) {
      if (heard.slice(f, f + AHEAD + 1).some(v => v >= this.own / START) || (this.open > 0 && heard[f] >= this.own / STAY)) this.open = AFTER
      const to = this.open > 0 ? lifted : 0
      this.open--
      const part = out.subarray(f * FRAME, (f + 1) * FRAME)
      for (let k = 0; k < part.length; k++) part[k] = Math.max(-1, Math.min(1, part[k] * (this.gain + ((to - this.gain) * k) / part.length)))
      this.gain = to
    }
    return out
  }
}
