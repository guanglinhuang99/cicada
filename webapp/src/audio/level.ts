const FRAME = 320
const KEEP = 750
const TARGET = 0.06
const FAINTEST = 0.0002
const CONTRAST = 3
const CLIMB = 1.05
const PEAK = 0.95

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
