import { dot, normalized, type Vec } from './cluster.ts'

export const SPAN = 10
export const STEP = 5
const RATE = 16000
const SHIFT = 270 / RATE
const FIRST = 495 / RATE
const CELL = 0.02
const SETS = [[], [0], [1], [2], [0, 1], [0, 2], [1, 2]]
const BONUS = 0.1
const REACH = 0.15
const LEAST = 0.6

export interface Heard { start: number; end: number; v: Float32Array }
export type Turn = Uint8Array

export function decode(scores: Float32Array): Turn {
  const n = SETS.length
  const out = new Uint8Array(scores.length / n)
  for (let f = 0; f < out.length; f++) for (let k = 1; k < n; k++) if (scores[f * n + k] > scores[f * n + out[f]]) out[f] = k
  return out
}

export class Turns {
  private spans = new Map<number, Turn>()
  private seen = new Float32Array(0)
  private both = new Float32Array(0)


  add(start: number, turn: Turn): void {
    if (this.spans.has(start)) return
    this.spans.set(start, turn)
    const need = Math.ceil((start + SPAN + 1) / CELL)
    if (need > this.seen.length) for (const k of ['seen', 'both'] as const) { const b = new Float32Array(need * 2); b.set(this[k]); this[k] = b }
    turn.forEach((c, f) => { const w = weight(f); const i = cell(start, f); this.seen[i] += w; if (c > 3) this.both[i] += w })
  }

  mixed(from: number, to: number): number {
    let both = 0
    let seen = 0
    for (let i = Math.max(0, Math.round(from / CELL)); i <= to / CELL && i < this.seen.length; i++) { both += this.both[i]; seen += this.seen[i] }
    return seen ? both / seen : 0
  }

  voices(wins: Heard[], centroids: Vec[]): (t: number) => number[] {
    const parts = new Map<number, (number | undefined)[]>()
    let first = 0
    for (const [start, turn] of [...this.spans].sort((a, b) => a[0] - b[0])) {
      if (!wins.length || start + SPAN < wins[0].start) continue
      while (first < wins.length && wins[first].end < start) first++
      const sums = [0, 1, 2].map(() => new Float32Array(centroids[0].length))
      const heard = [0, 0, 0]
      const alone = [0, 1, 2].map(k => { const n = new Uint16Array(turn.length + 1); turn.forEach((c, f) => { n[f + 1] = n[f] + (c === k + 1 ? 1 : 0) }); return n })
      const frame = (t: number) => Math.max(0, Math.min(turn.length, Math.round((t - start - FIRST) / SHIFT)))
      for (let i = first; i < wins.length && wins[i].start < start + SPAN; i++) {
        const [a, b] = [frame(wins[i].start), frame(wins[i].end)]
        for (let k = 0; k < 3; k++) { const s = alone[k][b] - alone[k][a]; if (s * 2 < b - a || !s) continue; heard[k] += s * SHIFT; for (let j = 0; j < sums[k].length; j++) sums[k][j] += wins[i].v[j] * s }
      }
      const pairs = [0, 1, 2].filter(k => heard[k] >= LEAST).flatMap(k => { const v = normalized(sums[k]); return centroids.map((c, to) => ({ k, to, s: dot(v, c) })) }).sort((a, b) => b.s - a.s)
      const own: (number | undefined)[] = [undefined, undefined, undefined]
      for (const p of pairs) if (own[p.k] === undefined && !own.includes(p.to)) own[p.k] = p.to
      parts.set(start, own)
    }
    const near = (t: number) => { const last = Math.floor(t / STEP) * STEP; return [last - STEP, last].filter(s => parts.has(s)) }
    return t => {
      const out = new Array<number>(centroids.length).fill(0)
      let all = 0
      for (const start of near(t)) {
        const turn = this.spans.get(start)!
        const own = parts.get(start)!
        for (let f = Math.max(0, Math.ceil((t - REACH - start - FIRST) / SHIFT)); f < turn.length && start + FIRST + f * SHIFT <= t + REACH; f++) {
          const w = weight(f)
          all += w
          for (const k of SETS[turn[f]]) if (own[k] !== undefined) out[own[k]!] += w
        }
      }
      return all ? out.map(x => (x / all) * BONUS) : out
    }
  }
}

const weight = (f: number): number => { const t = FIRST + f * SHIFT; return 0.1 + Math.min(t, SPAN - t) }
const cell = (start: number, f: number): number => Math.round((start + FIRST + f * SHIFT) / CELL)
