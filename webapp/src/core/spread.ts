import type { Line, LineFix, Notes, Session } from './models.ts'
import { applied, core, distance, isFact, nameShaped, pinyin, shown, soundsAlike, touchesFacts } from './correction.ts'
import { allHan } from './text.ts'
import { learnable } from './vocabulary.ts'

export interface Swap { from: string; to: string; heard: string; slip: boolean; learn: boolean }
export type SpotKind = 'same' | 'near' | 'notes' | 'other'
export interface Spot { key: string; kind: SpotKind; sid: string; line?: string; t?: number; wrong: string; count: number; before: string; after: string; on: boolean }
export interface Pick { sid: string; line?: string; where?: 'lines' | 'notes'; from: string; to: string }

const alnum = (c?: string): boolean => !!c && /[A-Za-z0-9]/.test(c)
const letter = (c?: string): boolean => !!c && /[\p{L}\p{N}]/u.test(c)
const latin = (s: string): boolean => /^[\x20-\x7e]+$/.test(s) && /[A-Za-z]/.test(s)
const fact = (from: string, to: string): boolean => isFact(from) || isFact(to) || touchesFacts(from, to)
const cutter = new Intl.Segmenter('zh', { granularity: 'word' })

export function places(text: string, word: string): number[] {
  const out: number[] = []
  if (!word) return out
  for (let i = text.indexOf(word); i >= 0;) {
    const inside = (alnum(word[0]) && alnum(text[i - 1])) || (alnum(word.at(-1)) && alnum(text[i + word.length]))
    if (!inside) out.push(i)
    i = text.indexOf(word, i + (inside ? 1 : word.length))
  }
  return out
}

export function replaced(text: string, from: string, to: string): string {
  let out = ''
  let at = 0
  for (const i of places(text, from)) { out += text.slice(at, i) + to; at = i + from.length }
  return out + text.slice(at)
}

export function replacedAll(text: string, pairs: Map<string, string>): string {
  const spots = [...pairs].flatMap(([from, to]) => places(text, from).map(at => ({ at, from, to }))).sort((a, b) => a.at - b.at || b.from.length - a.from.length)
  let out = ''
  let at = 0
  for (const s of spots) if (s.at >= at) { out += text.slice(at, s.at) + s.to; at = s.at + s.from.length }
  return out + text.slice(at)
}

export function slip(heard: string, word: string): boolean {
  if (allHan(heard) && allHan(word)) return soundsAlike(heard, word)
  if (latin(heard) && latin(word)) return distance(heard.toLowerCase(), word.toLowerCase()) <= Math.max(1, Math.floor(word.length * 0.4))
  return allHan(heard) && latin(word) && nameShaped(word)
}

type Hunk = [number, number, number, number]

function hunks(a: string, b: string): Hunk[] {
  let p = 0
  while (p < Math.min(a.length, b.length) && a[p] === b[p]) p++
  let q = 0
  while (q < Math.min(a.length, b.length) - p && a[a.length - 1 - q] === b[b.length - 1 - q]) q++
  const n = a.length - p - q
  const m = b.length - p - q
  if (!n && !m) return []
  if (!n || !m || n * m > 160000) return [[p, p + n, p, p + m]]
  const w = m + 1
  const best = new Uint16Array((n + 1) * w)
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) best[i * w + j] = a[p + i] === b[p + j] ? best[(i + 1) * w + j + 1] + 1 : Math.max(best[(i + 1) * w + j], best[i * w + j + 1])
  const out: Hunk[] = []
  for (let i = 0, j = 0; i < n || j < m;) {
    if (i < n && j < m && a[p + i] === b[p + j]) { i++; j++; continue }
    const from = [i, j]
    while ((i < n || j < m) && !(i < n && j < m && a[p + i] === b[p + j])) { if (j >= m || (i < n && best[(i + 1) * w + j] >= best[i * w + j + 1])) i++; else j++ }
    out.push([p + from[0], p + i, p + from[1], p + j])
  }
  return out
}

function wordAround(b: string, start: number, end: number, words: string[]): [number, number] {
  const touches = (s: number, e: number) => (start === end ? s < start && start < e : s < end && e > start)
  const known = words.flatMap(w => places(b, w).filter(i => touches(i, i + w.length)).map((i): [number, number] => [i, i + w.length])).sort((x, y) => y[1] - y[0] - x[1] + x[0])[0]
  if (known) return [Math.min(known[0], start), Math.max(known[1], end)]
  let [s, e] = [start, end]
  for (const g of cutter.segment(b)) if (g.isWordLike && touches(g.index, g.index + g.segment.length)) { s = Math.min(s, g.index); e = Math.max(e, g.index + g.segment.length) }
  return [s, e]
}

export function swapsOf(before: string, edited: string, o: { src?: string; fixes?: LineFix[]; words?: string[]; corpus?: string } = {}): Swap[] {
  const a = before
  const b = edited.trim()
  const list = hunks(a, b)
  if (list.length > 12) return []
  const times = (s: string) => (o.corpus ?? '').split(s).length
  const spans: Hunk[] = []
  for (let k = 0; k < list.length; k++) {
    const [a0, a1, b0, b1] = list[k]
    let [s, e] = wordAround(b, b0, b1, o.words ?? [])
    let left = b0 - s
    let right = e - b1
    const next = list[k + 1]
    if (next && e > next[2]) { list.splice(k, 2, [a0, next[1], b0, next[3]]); k--; continue }
    const last = spans.at(-1)
    if (last && s < last[3]) { left = Math.max(0, b0 - last[3]); s = b0 - left }
    while (alnum(a[a0 - left]) && alnum(a[a0 - left - 1]) && left < b0) left++
    while (alnum(a[a1 + right - 1]) && alnum(a[a1 + right]) && b1 + right < b.length) right++
    if (Math.min(a1 - a0, b1 - b0) + left + right < 2) {
      const l = letter(a[a0 - left - 1]) && b0 - left > (last?.[3] ?? 0) ? a.slice(a0 - left - 1, a1 + right) : ''
      const r = letter(a[a1 + right]) && b1 + right < (next?.[2] ?? b.length) ? a.slice(a0 - left, a1 + right + 1) : ''
      if (r && (!l || times(r) >= times(l))) right++
      else if (l) left++
    }
    spans.push([a0 - left, a1 + right, b0 - left, b1 + right])
  }
  const out: Swap[] = []
  for (const [a0, a1, b0, b1] of spans) {
    const from = a.slice(a0, a1).trim()
    const to = b.slice(b0, b1).trim()
    if (from.length < 2 || !to || from === to || to.includes(from) || from.includes(to) || from.length > 20 || to.length > 40 || /[^\P{P}.\-&/]/u.test(from + to) || out.some(x => x.from === from)) continue
    const earlier = o.src !== undefined && !o.src.includes(from) ? o.fixes?.find(f => applied(f) && (from.includes(f.to) || f.to.includes(from))) : undefined
    const heard = earlier ? core(earlier.from, earlier.to)[0] : from
    const sure = slip(from, to)
    out.push({ from, to, heard, slip: sure, learn: heard.length > 1 && !fact(from, to) && !!learnable(heard, to) })
  }
  return out.length > 3 ? out.filter(x => x.slip) : out
}

export const typed = (from: string, to: string): Swap => ({ from, to, heard: from, slip: slip(from, to), learn: from.length > 1 && !fact(from, to) && !!learnable(from, to) })

const FUZZY: [RegExp, string][] = [[/^([zcs])h/, '$1'], [/^n/, 'l'], [/ng$/, 'n']]
const loose = (s: string): string => FUZZY.reduce((x, [r, t]) => x.replace(r, t), s)
const ALSO: Record<string, string> = { 长: 'chang', 行: 'hang', 重: 'chong', 调: 'tiao', 降: 'xiang', 乐: 'yue', 率: 'shuai', 会: 'kuai', 差: 'chai', 朝: 'chao', 还: 'huan', 都: 'du', 单: 'shan', 曾: 'zeng', 解: 'xie', 盛: 'cheng', 尽: 'jin', 藏: 'zang', 省: 'xing', 传: 'zhuan' }
const sayings = (s: string): string[][] => { const chars = [...s]; return pinyin(s).map((p, i) => [p, ALSO[chars[i]]].filter(x => !!x).map(loose)) }
const rhyme = (a: string[], b: string[]): boolean => a.some(x => b.includes(x))

export function similar(text: string, from: string, to: string, words: string[] = []): { at: number; wrong: string }[] {
  const out: { at: number; wrong: string }[] = []
  if (fact(from, to)) return out
  const taken = new Set<number>()
  const hold = (i: number, n: number) => { for (let k = i; k < i + n; k++) taken.add(k) }
  for (const w of [to, from, ...words]) for (const i of places(text, w)) hold(i, w.length)
  if (latin(to)) {
    for (const m of text.matchAll(/[A-Za-z][A-Za-z0-9-]*/g)) {
      const w = m[0]
      if (taken.has(m.index) || w.length < 3 || w.toLowerCase() === to.toLowerCase()) continue
      if (distance(w.toLowerCase(), to.toLowerCase()) <= (Math.min(w.length, to.length) >= 5 ? 2 : 1)) out.push({ at: m.index, wrong: w })
    }
  }
  const model = [to, from].filter((w, i, all) => w.length > 1 && allHan(w) && all.indexOf(w) === i).map(w => ({ w, sounds: sayings(w) }))
  if (!model.length) return out
  const sounds = sayings(text)
  if (sounds.length !== text.length) return out
  for (const { w, sounds: want } of model) for (let i = 0; i + w.length <= text.length; i++) {
    if (taken.has(i) || taken.has(i + w.length - 1)) continue
    const wrong = text.slice(i, i + w.length)
    if (!allHan(wrong) || touchesFacts(wrong, to)) continue
    const even = want.every((p, k) => rhyme(p, sounds[i + k]))
    if (!even && !(w.length >= 3 && [...wrong].some((c, k) => c === w[k]) && soundsAlike(wrong, w))) continue
    out.push({ at: i, wrong })
    hold(i, w.length)
  }
  return out
}

export function mapNotes(n: Notes, f: (text: string) => string): Notes {
  const item = <T extends { text: string; owner?: string; head?: string; cells?: string[] }>(i: T): T => ({ ...i, text: f(i.text), owner: i.owner && f(i.owner), head: i.head && f(i.head), cells: i.cells?.map(f) })
  return {
    ...n, title: n.title && f(n.title), heading: n.heading && f(n.heading), summary: f(n.summary), info: n.info && Object.fromEntries(Object.entries(n.info).map(([k, v]) => [k, f(v)])),
    topics: n.topics.map(t => ({ ...t, title: f(t.title), summary: f(t.summary), points: t.points.map(f), fishbone: t.fishbone && { ...t.fishbone, question: f(t.fishbone.question), branches: t.fishbone.branches.map(b => ({ ...b, label: f(b.label), detail: f(b.detail) })) } })),
    conclusions: n.conclusions.map(item), todos: n.todos.map(item), sections: n.sections?.map(s => ({ ...s, items: s.items.map(item) })), terms: n.terms.map(t => ({ ...t, name: f(t.name), note: f(t.note) })),
  }
}

export function noteTexts(n?: Notes): string[] {
  const out: string[] = []
  if (n) mapNotes(n, t => { if (t) out.push(t); return t })
  return out
}

const around = (text: string, at: number, length: number, side = 14): { before: string; after: string } => ({ before: (at > side ? '…' : '') + text.slice(Math.max(0, at - side), at), after: text.slice(at + length, at + length + side) + (text.length > at + length + side ? '…' : '') })

export function spotsOf(s: Session, w: Swap, o: { others?: Session[]; words?: string[]; text?: (l: Line) => string; notes?: boolean } = {}): Spot[] {
  const text = o.text ?? shown
  const same: Spot[] = []
  const near: Spot[] = []
  const words = (o.words ?? []).filter(x => x.length > 1 && x !== w.from)
  for (const l of s.lines) {
    const said = text(l)
    const at = places(said, w.from)
    if (at.length) same.push({ key: `${w.from}|${l.id}`, kind: 'same', sid: s.id, line: l.id, t: l.t, wrong: w.from, count: at.length, ...around(said, at[0], w.from.length), on: w.slip && !fact(w.from, w.to) })
    const found = new Map<string, number[]>()
    for (const x of similar(said, w.from, w.to, words)) found.set(x.wrong, [...found.get(x.wrong) ?? [], x.at])
    for (const [wrong, places] of found) near.push({ key: `${w.from}|${l.id}|${wrong}`, kind: 'near', sid: s.id, line: l.id, t: l.t, wrong, count: places.length, ...around(said, places[0], wrong.length), on: false })
  }
  const inNotes = (x: Session): Spot[] => {
    const hits = noteTexts(x.notes).flatMap(t => places(t, w.from).map(at => ({ t, at })))
    return hits.length ? [{ key: `${w.from}|notes`, kind: 'notes', sid: x.id, wrong: w.from, count: hits.length, ...around(hits[0].t, hits[0].at, w.from.length), on: w.slip && !fact(w.from, w.to) }] : []
  }
  const other = (o.others ?? []).flatMap((x): Spot[] => {
    const hits = [...x.lines.map(shown), ...noteTexts(x.notes)].flatMap(t => places(t, w.from).map(at => ({ t, at })))
    return hits.length ? [{ key: `${w.from}|other|${x.id}`, kind: 'other', sid: x.id, wrong: w.from, count: hits.length, ...around(hits[0].t, hits[0].at, w.from.length), on: false }] : []
  })
  return [...same, ...near.slice(0, 40), ...(o.notes === false ? [] : inNotes(s)), ...other]
}
