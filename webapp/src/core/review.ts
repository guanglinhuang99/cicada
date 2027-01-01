import { applied, apply, shown, touchesFacts } from './correction.ts'
import { hits } from './heard.ts'
import type { Line, LineFix, Notes } from './models.ts'
import { foreign } from './languages.ts'
import { mapNotes, places, replaced } from './spread.ts'
import { isCjk } from './text.ts'

export interface Doubt { start: number; end: number; first: string; second: string; third?: string }

interface Unit { key: string; start: number; end: number }

const FILLER = new Set('嗯啊呃额哦喔唉诶哎呀哈吧呢嘛啦噢欸')
const DIGIT = '零一二三四五六七八九'
const SAME: Record<string, string> = { 两: '二', 〇: '零', 幺: '一', 她: '他', 它: '他', 儿: '' }

function whole(s: string): string {
  if (s.length > 12 || (s.length > 1 && s[0] === '0')) return [...s].map(c => DIGIT[+c]).join('')
  const small = (n: number): string => {
    let out = ''
    for (const [unit, name] of [[1000, '千'], [100, '百'], [10, '十'], [1, '']] as const) {
      const d = Math.floor(n / unit) % 10
      if (d) out += (unit === 10 && d === 1 && !out ? '' : DIGIT[d]) + name
      else if (out && n % unit) out += out.endsWith('零') ? '' : '零'
    }
    return out
  }
  let n = Number(s)
  if (!n) return '零'
  let out = ''
  for (const [unit, name] of [[1e8, '亿'], [1e4, '万'], [1, '']] as const) {
    const part = Math.floor(n / unit)
    if (part) out += (out && part < 1000 ? '零' : '') + small(part) + name
    n %= unit
  }
  return out
}

export function reading(s: string): string {
  const m = /^(\d[\d,]*)(?:\.(\d+))?(%?)$/.exec(s)
  if (!m) return s
  return (m[3] ? '百分之' : '') + whole(m[1].replace(/,/g, '')) + (m[2] ? '点' + [...m[2]].map(c => DIGIT[+c]).join('') : '')
}

export function unitsOf(text: string): Unit[] {
  const out: Unit[] = []
  for (const m of text.matchAll(/\d[\d,]*(?:\.\d+)?%?|[A-Za-z]+(?:['’][A-Za-z]+)?|[\p{L}\p{N}]/gu)) {
    const start = m.index
    const end = start + m[0].length
    if (/^\d/.test(m[0])) for (const key of reading(m[0])) out.push({ key, start, end })
    else if (isCjk(m[0])) { const key = SAME[m[0]] ?? m[0]; if (key && !FILLER.has(m[0])) out.push({ key, start, end }) } else out.push({ key: m[0].toLowerCase(), start, end })
  }
  return out
}

type Step = [a: number, b: number]
function align(a: Unit[], b: Unit[], loose: boolean): Step[] {
  const w = b.length + 1
  const cost = new Uint16Array((a.length + 1) * w)
  for (let j = 1; j < w; j++) cost[j] = loose ? 0 : j
  for (let i = 1; i <= a.length; i++) {
    cost[i * w] = i
    for (let j = 1; j < w; j++) cost[i * w + j] = Math.min(cost[(i - 1) * w + j - 1] + (a[i - 1].key === b[j - 1].key ? 0 : 1), cost[(i - 1) * w + j] + 1, cost[i * w + j - 1] + 1)
  }
  let i = a.length
  let j = b.length
  if (loose) for (let k = 0; k < w; k++) if (cost[i * w + k] < cost[i * w + j]) j = k
  const steps: Step[] = []
  while (i > 0 || (j > 0 && !loose)) {
    const c = cost[i * w + j]
    if (i && j && a[i - 1].key === b[j - 1].key && c === cost[(i - 1) * w + j - 1]) { steps.push([--i, --j]); continue }
    if (i && j && c === cost[(i - 1) * w + j - 1] + 1) { i--; j-- } else if (i && c === cost[(i - 1) * w + j] + 1) i--
    else j--
  }
  return steps.reverse()
}

export function doubts(a: string, b: string, loose = true): Doubt[] {
  const x = unitsOf(a)
  const y = unitsOf(b)
  const same = align(x, y, loose)
  if (!same.length) return !loose && x.length && y.length ? [{ start: x[0].start, end: x.at(-1)!.end, first: a.slice(x[0].start, x.at(-1)!.end), second: b.slice(y[0].start, y.at(-1)!.end) }] : []
  const out: Doubt[] = []
  const add = (i: number, k: number, j: number, l: number) => {
    if (i >= k && j >= l) return
    const start = i < k ? x[i].start : x[i - 1]?.end ?? 0
    const end = i < k ? x[k - 1].end : start
    out.push({ start, end, first: a.slice(start, end), second: j < l ? b.slice(y[j].start, y[l - 1].end) : '' })
  }
  if (!loose) add(0, same[0][0], 0, same[0][1])
  same.slice(1).forEach(([i, j], n) => add(same[n][0] + 1, i, same[n][1] + 1, j))
  if (!loose) add(same.at(-1)![0] + 1, x.length, same.at(-1)![1] + 1, y.length)
  return out
}

const SLOWER = 0.95
export function slower(pcm: Float32Array): Float32Array<ArrayBuffer> {
  const out = new Float32Array(Math.floor(pcm.length / SLOWER))
  for (let i = 0; i < out.length; i++) { const at = i * SLOWER; const k = Math.floor(at); out[i] = pcm[k] + (at - k) * ((pcm[k + 1] ?? pcm[k]) - pcm[k]) }
  return out
}

const LONGEST = 8
const keys = (s: string): string => unitsOf(s).map(u => u.key).join('')

export function worth(l: Line, other: string, words: string[]): Doubt[] {
  if (foreign(l.srcLang) || l.fixes?.some(f => f.user)) return []
  const kept = hits(l.src, words)
  return doubts(l.src, other).filter(d => d.first && d.second && Math.max(keys(d.first).length, keys(d.second).length) <= LONGEST && keys(d.first) !== keys(d.second)
    && !kept.some(h => h.start < d.end && h.end > d.start) && !l.fixes?.some(f => { const at = l.src.indexOf(f.from); return at < d.end && at + f.from.length > d.start }))
}

export const agreed = (list: Doubt[], src: string, again: string): Doubt[] => {
  const found = doubts(src, again)
  return list.filter(d => found.some(f => f.start === d.start && f.end === d.end && keys(f.second) === keys(d.second)))
}

const SMALL = /^[的得地了着过就也还都是那这个一有在我你他她它们吧呢啊嘛么不没会要说到去来对然后所以但因为而且和跟与及或把被给让]*$/

export function unsure(list: Doubt[], src: string, again: string): Doubt[] {
  const found = doubts(src, again)
  return list.flatMap(d => {
    if ((SMALL.test(d.first) && SMALL.test(d.second)) || agreed([d], src, again).length) return []
    const f = found.find(x => (x.start < d.end && x.end > d.start) || (x.start === x.end && x.start >= d.start && x.start <= d.end))
    if (!f) return []
    const third = f.start >= d.start && f.end <= d.end ? src.slice(d.start, f.start) + f.second + src.slice(f.end, d.end) : ''
    return [{ ...d, third: keys(third) && keys(third) !== keys(d.first) ? third : '' }]
  })
}

function reviewFix(src: string, d: Doubt): LineFix {
  let { start, end } = d
  while (src.indexOf(src.slice(start, end)) !== start && start > 0) start--
  const from = src.slice(start, end)
  const whole = (x: string) => src.slice(start, d.start) + x + src.slice(d.end, end)
  const to = whole(d.second)
  if (d.third !== undefined) return { from, to: d.third ? whole(d.third) : to, ask: true, review: true, also: d.third ? to : '' }
  return touchesFacts(from, to) ? { from, to, ask: true, review: true } : { from, to, review: true }
}

export function reviewed(l: Line, list: Doubt[]): Line {
  let line = l
  for (const d of list) {
    const fix = reviewFix(l.src, d)
    const fixes = [...line.fixes ?? [], fix]
    const now = shown(line)
    if (!fix.ask && (now.split(fix.from).length !== 2 || apply(fixes, l.src).text !== now.replace(fix.from, () => fix.to))) continue
    line = { ...line, fixes }
  }
  return line
}

const mended = (l: Line): LineFix[] => l.fixes?.filter(f => f.review && applied(f)) ?? []
export const reviewCount = (lines: Line[]): number => lines.reduce((n, l) => n + mended(l).length, 0)

export function reviewNotes(notes: Notes, lines: Line[]): Notes {
  const transcript = lines.map(shown).join('\n')
  const swaps = lines.flatMap(l => mended(l).flatMap(f => {
    const at = l.src.indexOf(f.from)
    const near = (i: number) => (isCjk(l.src[i] ?? '') ? l.src[i] : '')
    return doubts(f.from, f.to, false).flatMap(({ start, end, first, second }) => [[near(at + start - 1) + first, near(at + start - 1) + second], [first + near(at + end), second + near(at + end)]])
  })).filter(([a]) => [...a].length > 1 && !places(transcript, a).length)
  return swaps.length ? mapNotes(notes, t => swaps.reduce((x, [a, b]) => replaced(x, a, b), t)) : notes
}
