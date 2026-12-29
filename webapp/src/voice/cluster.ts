import type { Turns } from './turns.ts'

export type Vec = Float32Array | number[]

export const dot = (a: Vec, b: Vec): number => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i] * b[i]; return s }

export function normalized(v: Vec): Float32Array<ArrayBuffer> {
  const n = Math.sqrt(dot(v, v)) || 1
  return Float32Array.from(v, x => x / n)
}

export function sum(vs: Vec[], weights?: number[]): Float32Array<ArrayBuffer> {
  const out = new Float32Array(vs[0].length)
  vs.forEach((v, k) => { const w = weights?.[k] ?? 1; for (let i = 0; i < out.length; i++) out[i] += v[i] * w })
  return out
}

export interface Win { start: number; end: number; v: Float32Array }

export const STOP = 0.42

export function agglomerate(vs: Float32Array[], weights: number[], stop: number): number[] {
  const n = vs.length
  if (!n) return []
  const open = new Uint8Array(n).fill(1)
  const size = [...weights]
  const members = vs.map((_, i) => [i])
  const sim = Array.from({ length: n }, () => new Float32Array(n))
  for (let i = 0; i < n; i++) for (let j = 0; j < i; j++) sim[i][j] = sim[j][i] = dot(vs[i], vs[j])
  const best = new Int32Array(n).fill(-1)
  const find = (i: number) => {
    best[i] = -1
    for (let j = 0; j < n; j++) if (j !== i && open[j] && (best[i] < 0 || sim[i][j] > sim[i][best[i]])) best[i] = j
  }
  for (let i = 0; i < n; i++) find(i)
  let left = n
  while (left > 1) {
    let a = -1
    for (let i = 0; i < n; i++) if (open[i] && best[i] >= 0 && (a < 0 || sim[i][best[i]] > sim[a][best[a]])) a = i
    if (a < 0) break
    const b = best[a]
    if (sim[a][b] < stop) break
    const all = size[a] + size[b]
    members[a].push(...members[b])
    open[b] = 0
    left--
    for (let j = 0; j < n; j++) if (j !== a && open[j]) sim[a][j] = sim[j][a] = (sim[a][j] * size[a] + sim[b][j] * size[b]) / all
    size[a] = all
    find(a)
    for (let j = 0; j < n; j++) if (j !== a && open[j]) { if (best[j] === a || best[j] === b) find(j); else if (sim[j][a] > sim[j][best[j]]) best[j] = a }
  }
  const out = new Array<number>(n).fill(-1)
  let k = 0
  members.forEach((m, i) => { if (open[i]) { for (const x of m) out[x] = k; k++ } })
  return out
}

const MAX_NODES = 1500
const MIN_VOICE_SECONDS = 4
const SHORT = 8
const NEAR = 0.36
const SAME = 0.6
export const MIXED = 0.2
const RARE = 0.03
const LOOSE = 0.8

export interface Diarized { centroids: Float32Array[]; seconds: number[]; at: (t: number) => number | undefined }

function join(all: Win[], stop: number, count?: number): Float32Array[] {
  let runs = all.map(w => ({ wins: [w], sum: Float32Array.from(w.v) }))
  for (let limit = 0.75; ; limit -= 0.05) {
    const next: typeof runs = []
    for (const r of runs) {
      const last = next.at(-1)
      if (last && r.wins[0].start - last.wins.at(-1)!.end < 1 && dot(normalized(last.sum), normalized(r.sum)) >= limit) { last.wins.push(...r.wins); last.sum = sum([last.sum, r.sum]) } else next.push({ wins: [...r.wins], sum: r.sum })
    }
    runs = next
    if (runs.length <= MAX_NODES || limit < 0.5) break
  }
  while (runs.length > MAX_NODES) runs = runs.filter((_, i) => i % 2 === 0)
  const ids = agglomerate(runs.map(r => normalized(r.sum)), runs.map(r => r.wins.length), stop)
  let centroids = Array.from({ length: Math.max(...ids) + 1 }, (_, k) => normalized(sum(runs.filter((_, i) => ids[i] === k).map(r => r.sum))))
  let own: number[] = []
  let seconds: number[] = []
  const tally = () => { own = all.map(w => nearest(w.v, centroids)); seconds = spoken(all, own, centroids.length) }
  const merge = () => {
    tally()
    const like = centroids.map(a => centroids.map(b => dot(a, b)))
    while (!count || centroids.length > count) {
      let pair: [number, number] | undefined
      let top = 0
      for (let a = 0; a < like.length; a++) for (let b = a + 1; b < like.length; b++) {
        const s = like[a][b]
        if (s > top && s >= (Math.min(seconds[a], seconds[b]) < SHORT ? NEAR : SAME)) { top = s; pair = [a, b] }
      }
      if (!pair) break
      const [a, b] = pair
      own = own.map(k => (k === b ? a : k > b ? k - 1 : k))
      const vs = all.filter((_, i) => own[i] === a).map(w => w.v)
      if (vs.length) centroids[a] = normalized(sum(vs))
      seconds[a] += seconds[b]
      for (const x of [centroids, seconds, like, ...like]) x.splice(b, 1)
      centroids.forEach((c, k) => { like[a][k] = like[k][a] = dot(centroids[a], c) })
    }
    tally()
  }
  const settle = (keep: (k: number, total: number) => boolean) => {
    const total = seconds.reduce((a, b) => a + b, 0)
    const top = seconds.indexOf(Math.max(...seconds))
    centroids = centroids.flatMap((_, k) => { const vs = all.filter((_, i) => own[i] === k).map(w => w.v); return vs.length && (k === top || keep(k, total)) ? [normalized(sum(vs))] : [] })
    tally()
  }
  merge()
  for (let pass = 0; pass < 4; pass++) {
    const most = new Set(seconds.map((_, k) => k).sort((a, b) => seconds[b] - seconds[a]).slice(0, count))
    settle((k, total) => (count ? seconds[k] > 0 && most.has(k) : seconds[k] >= Math.min(MIN_VOICE_SECONDS, Math.max(2, total * 0.05))))
  }
  merge()
  if (!count) {
    const tight = centroids.map((c, k) => { const m = all.filter((_, i) => own[i] === k); return m.reduce((t, w) => t + dot(w.v, c), 0) / Math.max(1, m.length) })
    const usual = seconds.reduce((t, s, k) => t + s * tight[k], 0) / Math.max(1e-9, seconds.reduce((a, b) => a + b, 0))
    settle((k, total) => seconds[k] >= total * RARE || total < 120 || tight[k] >= usual * LOOSE)
  }
  return centroids
}

const nearest = (v: Vec, centroids: Vec[]): number => { let b = 0; let top = -Infinity; centroids.forEach((c, k) => { const s = dot(v, c); if (s > top) { top = s; b = k } }); return b }
const spoken = (wins: Win[], own: number[], n: number): number[] => { const out = new Array<number>(n).fill(0); wins.forEach((w, i) => { out[own[i]] += Math.min(w.end, Math.max(w.start, wins[i + 1]?.start ?? w.end)) - w.start }); return out }

export function clean(wins: Win[], turns: Turns): Win[] {
  const alone = wins.filter(w => turns.mixed(w.start, w.end) < MIXED)
  return alone.length * 4 >= wins.length ? alone : wins
}

export function group(all: Win[], count?: number): Float32Array[] {
  if (!all.length) return []
  let best: Float32Array[] = []
  for (let stop = STOP; stop < 0.75; stop += 0.06) {
    const centroids = join(all, stop, count)
    if (!best.length || Math.abs(centroids.length - (count ?? 0)) < Math.abs(best.length - (count ?? 0))) best = centroids
    if (!count || centroids.length >= count) break
  }
  return best
}

export function assign(wins: Win[], centroids: Float32Array[], turns: Turns): Diarized {
  if (!wins.length || !centroids.length) return { centroids: [], seconds: [], at: () => undefined }
  const extra = turns.voices(wins, centroids)
  const scores = wins.map(w => centroids.map(c => dot(w.v, c)))
  const longest = wins.reduce((t, w) => Math.max(t, w.end - w.start), 0)
  return {
    centroids, seconds: spoken(wins, scores.map(s => s.indexOf(Math.max(...s))), centroids.length),
    at: t => {
      let lo = 0
      for (let hi = wins.length; lo < hi;) { const m = (lo + hi) >> 1; if (wins[m].start < t - 0.4 - longest) lo = m + 1; else hi = m }
      const score = new Array<number>(centroids.length).fill(0)
      let all = 0
      for (let i = lo; i < wins.length && wins[i].start <= t + 0.4; i++) {
        const w = wins[i]
        if (w.end < t - 0.4) continue
        const weight = Math.max(0.05, 1 - Math.abs((w.start + w.end) / 2 - t) / ((w.end - w.start) / 2 + 0.4))
        scores[i].forEach((s, k) => { score[k] += weight * s })
        all += weight
      }
      if (!all) return undefined
      const more = extra(t)
      const out = score.map((s, k) => s / all + more[k])
      return out.indexOf(Math.max(...out))
    },
  }
}

export const WINDOW = 1.6
export const HOP = 0.8

export function windows(words: { start: number; end: number }[], hop = HOP): [number, number][] {
  const regions: [number, number][] = []
  for (const w of words) {
    const last = regions.at(-1)
    if (last && w.start - last[1] < 0.6) last[1] = Math.max(last[1], w.end)
    else regions.push([w.start, w.end])
  }
  return regions.flatMap(([a, b]) => {
    if (b - a <= WINDOW) return [[Math.max(0, (a + b) / 2 - Math.max(0.35, (b - a) / 2 + 0.1)), (a + b) / 2 + Math.max(0.35, (b - a) / 2 + 0.1)] as [number, number]]
    const n = Math.ceil((b - a - WINDOW) / hop)
    return Array.from({ length: n + 1 }, (_, i): [number, number] => { const s = a + ((b - a - WINDOW) * i) / n; return [s, s + WINDOW] })
  })
}
