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

export class LiveClusterer {
  sums: Float32Array[] = []

  label(v: Vec, seconds: number, max = Infinity): number | undefined {
    let best = -1
    let sim = -1
    this.sums.forEach((s, i) => { const x = dot(v, normalized(s)); if (x > sim) { sim = x; best = i } })
    if (best >= 0 && sim >= 0.56) {
      if (seconds >= 1.5 && sim >= 0.64) this.sums[best] = sum([this.sums[best], v])
      return best
    }
    if (seconds >= 2 && (best < 0 || sim < 0.52) && this.sums.length < max) { this.sums.push(Float32Array.from(v)); return this.sums.length - 1 }
    return this.sums.length >= max && seconds >= 1 ? best : undefined
  }

  merge(from: number, into: number): void {
    if (from === into || !this.sums[from] || !this.sums[into]) return
    this.sums[into] = sum([this.sums[into], this.sums[from]])
    this.sums[from] = new Float32Array(this.sums[from].length)
  }
}

export interface Win { start: number; end: number; v: Float32Array }

export const STOP = 0.42

export function agglomerate(vs: Float32Array[], weights: number[], stop: number, count?: number): number[] {
  const n = vs.length
  if (!n) return []
  const sums: (Float32Array | null)[] = vs.map((v, i) => v.map(x => x * weights[i]))
  const size = [...weights]
  const members = vs.map((_, i) => [i])
  const sim = Array.from({ length: n }, () => new Float32Array(n))
  for (let i = 0; i < n; i++) for (let j = 0; j < i; j++) sim[i][j] = sim[j][i] = dot(vs[i], vs[j])
  const best = new Int32Array(n).fill(-1)
  const find = (i: number) => {
    best[i] = -1
    for (let j = 0; j < n; j++) if (j !== i && sums[j] && (best[i] < 0 || sim[i][j] > sim[i][best[i]])) best[i] = j
  }
  for (let i = 0; i < n; i++) find(i)
  let left = n
  while (left > 1) {
    let a = -1
    for (let i = 0; i < n; i++) if (sums[i] && best[i] >= 0 && (a < 0 || sim[i][best[i]] > sim[a][best[a]])) a = i
    if (a < 0) break
    const b = best[a]
    if (count ? left <= count : sim[a][b] < stop) break
    sums[a] = sum([sums[a]!, sums[b]!])
    size[a] += size[b]
    members[a].push(...members[b])
    sums[b] = null
    left--
    for (let j = 0; j < n; j++) if (j !== a && sums[j]) sim[a][j] = sim[j][a] = dot(sums[a]!, sums[j]!) / (size[a] * size[j])
    find(a)
    for (let j = 0; j < n; j++) if (j !== a && sums[j]) { if (best[j] === a || best[j] === b) find(j); else if (sim[j][a] > sim[j][best[j]]) best[j] = a }
  }
  const out = new Array<number>(n).fill(-1)
  let k = 0
  members.forEach((m, i) => { if (sums[i]) { for (const x of m) out[x] = k; k++ } })
  return out
}

const MAX_NODES = 1500
const MIN_VOICE_SECONDS = 4
const SHORT = 8
const NEAR = 0.36
const SAME = 0.6

export interface Diarized { centroids: Float32Array[]; seconds: number[]; at: (t: number) => number | undefined }

export function diarize(wins: Win[], count?: number): Diarized {
  if (!wins.length) return { centroids: [], seconds: [], at: () => undefined }
  let runs = wins.map(w => ({ wins: [w], sum: Float32Array.from(w.v) }))
  for (let limit = 0.75; ; limit -= 0.05) {
    const next: typeof runs = []
    for (const r of runs) {
      const last = next.at(-1)
      if (last && r.wins[0].start - last.wins.at(-1)!.end < 1 && dot(normalized(last.sum), normalized(r.sum)) >= limit) { last.wins.push(...r.wins); last.sum = sum([last.sum, r.sum]) } else next.push({ wins: [...r.wins], sum: r.sum })
    }
    runs = next
    if (runs.length <= MAX_NODES || limit < 0.5) break
  }
  let nodes = runs
  while (nodes.length > MAX_NODES) nodes = nodes.filter((_, i) => i % 2 === 0)
  const ids = agglomerate(nodes.map(r => normalized(r.sum)), nodes.map(r => r.wins.length), STOP, count)
  let centroids = Array.from({ length: Math.max(...ids) + 1 }, (_, k) => normalized(sum(nodes.filter((_, i) => ids[i] === k).map(r => r.sum))))

  const nearest = (v: Vec) => { let b = 0; centroids.forEach((c, k) => { if (dot(v, c) > dot(v, centroids[b])) b = k }); return b }
  const spoken = (own: number[], k: number) => wins.reduce((t, w, i) => (own[i] === k ? t + Math.min(w.end, wins[i + 1]?.start ?? w.end) - w.start : t), 0)
  let own: number[] = []
  let seconds: number[] = []
  const tally = () => { own = wins.map(w => nearest(w.v)); seconds = centroids.map((_, k) => spoken(own, k)) }
  const join = () => {
    tally()
    if (count) return
    for (;;) {
      let pair: [number, number] | undefined
      let top = 0
      for (let a = 0; a < centroids.length; a++) for (let b = a + 1; b < centroids.length; b++) {
        const s = dot(centroids[a], centroids[b])
        if (s > top && s >= (Math.min(seconds[a], seconds[b]) < SHORT ? NEAR : SAME)) { top = s; pair = [a, b] }
      }
      if (!pair) break
      const [a, b] = pair
      own = own.map(k => (k === b ? a : k > b ? k - 1 : k))
      centroids[a] = normalized(sum(wins.filter((_, i) => own[i] === a).map(w => w.v)))
      seconds[a] += seconds[b]
      centroids.splice(b, 1)
      seconds.splice(b, 1)
    }
    tally()
  }
  join()
  for (let pass = 0; pass < 4; pass++) {
    tally()
    const total = seconds.reduce((a, b) => a + b, 0)
    const keep = centroids.map((_, k) => (count ? seconds[k] > 0 : seconds[k] >= Math.min(MIN_VOICE_SECONDS, Math.max(2, total * 0.05))))
    if (!keep.some(Boolean)) keep[0] = true
    const next = centroids.flatMap((_, k) => { const vs = wins.filter((_, i) => own[i] === k).map(w => w.v); return keep[k] && vs.length ? [normalized(sum(vs))] : [] })
    const settled = next.length === centroids.length && next.every((c, i) => dot(c, centroids[i]) > 0.9999)
    if (next.length) centroids = next
    if (settled) break
  }
  join()

  return {
    centroids, seconds,
    at: t => {
      const score = new Array<number>(centroids.length).fill(0)
      let any = false
      for (const w of wins) {
        if (w.start > t + 0.4) break
        if (w.end < t - 0.4) continue
        const weight = Math.max(0.05, 1 - Math.abs((w.start + w.end) / 2 - t) / ((w.end - w.start) / 2 + 0.4))
        centroids.forEach((c, k) => { score[k] += weight * dot(w.v, c) })
        any = true
      }
      return any ? score.indexOf(Math.max(...score)) : undefined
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
