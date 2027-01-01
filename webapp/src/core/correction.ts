import type { LineFix } from './models.ts'
import { parseObject, num, objs, str } from './json.ts'
import { allHan } from './text.ts'
import pinyinTsv from '../../../linux/cicada/core/pinyin.tsv?raw'

const word_ = (c?: string): boolean => !!c && /^[A-Za-z0-9]$/.test(c)
const latin = (c: string): boolean => /[A-Za-z]/.test(c)
export const applied = (f: LineFix): boolean => f.ask !== true && f.off !== true

export function core(from: string, to: string): [string, string] {
  const a = from
  const b = to
  let i = 0
  while (i < Math.min(a.length, b.length) && a[i] === b[i]) i++
  let j = 0
  while (j < Math.min(a.length, b.length) - i && a[a.length - 1 - j] === b[b.length - 1 - j]) j++
  if (word_(a[i]) || word_(b[i])) while (i > 0 && word_(a[i - 1])) i--
  if (word_(a[a.length - j - 1]) || word_(b[b.length - j - 1])) while (j > 0 && word_(a[a.length - j])) j--
  while (a.length - j - i < 2 || b.length - j - i < 2) {
    if (j > 0 && !word_(a[a.length - j])) j--
    else if (i > 0 && !word_(a[i - 1])) i--
    else break
  }
  return [a.slice(i, a.length - j), b.slice(i, b.length - j)]
}

export function label(f: LineFix): [string, string] {
  const [a, b] = core(f.from, f.to)
  return a && b ? [a, b] : [f.from, f.to]
}

export function findWord(s: string, text: string): number {
  if (!s) return -1
  for (let i = text.indexOf(s); i >= 0; i = text.indexOf(s, i + 1)) {
    if (!(word_(s[0]) && word_(text[i - 1])) && !(word_(s.at(-1)) && word_(text[i + s.length]))) return i
  }
  return -1
}

export function apply(fixes: LineFix[] | undefined, src: string): { text: string; marks: [number, number][] } {
  let text = src
  let spans: [string, number][] = []
  const list = fixes ?? []
  for (const f of [...list.filter(f => !f.user), ...list.filter(f => f.user)]) {
    if (!applied(f) || !f.from) continue
    let start = findWord(f.from, text)
    if (start < 0) start = text.indexOf(f.from)
    if (start < 0) continue
    const delta = f.to.length - f.from.length
    spans = spans.map(([w, o]) => [w, o > start ? o + delta : o])
    text = text.slice(0, start) + f.to + text.slice(start + f.from.length)
    spans.push([f.to, start])
  }
  const marks = spans.map(([w, o]): [number, number] => [o, o + w.length]).filter(m => m[1] <= text.length).sort((x, y) => x[0] - y[0])
  return { text, marks }
}

export const shown = (l: { src: string; fixes?: LineFix[] }): string => (l.fixes?.length ? apply(l.fixes, l.src).text : l.src)
// 交给模型的原文：「円」「원」照抄进中文常变成人民币的「元」
export const told = (l: { src: string; srcLang: string; fixes?: LineFix[] }): string => {
  const text = shown(l)
  return l.srcLang === 'ja' ? text.replace(/(?<=[\d〇一二三四五六七八九十百千万億兆])\s?円/g, '日元') : l.srcLang === 'ko' ? text.replace(/(?<=[\d일이삼사오육칠팔구십백천만억조])\s?원/g, '韩元') : text
}

export interface Edit { from: string; to: string; confidence: number }
export type Verdict = 'apply' | 'ask' | 'drop'

const FACT = /[0-9０-９%％‰$¥￥€]|[零〇一二两三四五六七八九十百千万亿]+(?:[点.]|个?(?:百分|基点|元|块|万|亿|千|百|月|日|号|年|周|星期|倍|成|%))|百分之|基点|星期|礼拜|(?:上|下|本|这)周|周[一二三四五六日天]|[今明后昨]天|月[底初末]|年[底初末]|(?<![A-Za-z])(?:A{1,3}|B{1,3}|C{1,3})[+-]?(?![A-Za-z])|利率|评级/

export const isFact = (s: string): boolean => FACT.test(s)

export function touchesFacts(from: string, to: string): boolean {
  const digits = (x: string) => (x.normalize('NFKC').match(/[0-9零〇一二两三四五六七八九十百千万亿%]+/g) ?? []).join('|')
  if (digits(from) !== digits(to)) return true
  const facts = (x: string) => (x.match(new RegExp(FACT.source, 'g')) ?? []).join('|')
  return facts(from) !== facts(to)
}

export function decide(e: Edit, known: (a: string, b: string) => boolean, rejected: (a: string, b: string) => boolean): Verdict {
  const [a, b] = core(e.from, e.to)
  if (!a || !b || a.toLowerCase() === b.toLowerCase() || rejected(e.from, e.to) || rejected(a, b)) return 'drop'
  if (known(e.from, e.to) || known(a, b)) return 'apply'
  if (e.confidence < 0.6) return 'drop'
  if (touchesFacts(e.from, e.to)) return e.confidence >= 0.8 ? 'ask' : 'drop'
  const la = latin(a)
  const lb = latin(b)
  if (!la && !lb && allHan(a) && allHan(b) && soundsAlike(a, b)) return 'apply'
  const ascii = /^[\x00-\x7f]*$/
  if (la && lb && ascii.test(a) && ascii.test(b) && e.confidence >= 0.8 && distance(a.toLowerCase(), b.toLowerCase()) <= 2) return 'apply'
  if (lb && e.confidence >= 0.8 && nameShaped(b)) return 'ask'
  return 'drop'
}

export const nameShaped = (s: string): boolean => /[A-Z0-9]/.test(s)
export const isTranslation = (heard: string, word: string): boolean => allHan(heard) && latin(word) && /^[\x00-\x7f]*$/.test(word) && !nameShaped(word)

let table: Map<string, string> | undefined
export function pinyin(s: string): string[] {
  table ??= new Map(pinyinTsv.split('\n').filter(Boolean).map((l: string) => l.trimEnd().split('\t') as [string, string]))
  return [...s].map(c => table!.get(c) ?? c.toLowerCase())
}

const INITIALS = ['zh', 'ch', 'sh', 'b', 'p', 'm', 'f', 'd', 't', 'n', 'l', 'g', 'k', 'h', 'j', 'q', 'x', 'r', 'z', 'c', 's', 'y', 'w']
function split(s: string): [string, string] {
  const i = INITIALS.find(p => s.startsWith(p)) ?? ''
  return [i, s.slice(i.length)]
}

export function soundsAlike(a: string, b: string): boolean {
  const x = pinyin(a)
  const y = pinyin(b)
  if (x.length !== y.length || !x.length) return false
  let score = 0
  x.forEach((p, i) => {
    if (p === y[i]) { score++; return }
    const [i1, f1] = split(p)
    const [i2, f2] = split(y[i])
    if (i1 === i2 || f1 === f2 || f1.replace('ng', 'n') === f2.replace('ng', 'n')) score += 0.5
  })
  return score / x.length >= 0.75
}

const FLAT: Record<string, string> = { zh: 'z', ch: 'c', sh: 's', l: 'n', h: 'f' }
function alike(a: string, b: string): number {
  if (a === b) return 1
  if (!/^[a-z]{2,}$/.test(a) || !/^[a-z]{2,}$/.test(b)) return 0
  const [i, f] = split(a)
  const [j, g] = split(b)
  const same = f.replace('ng', 'n') === g.replace('ng', 'n')
  return same && (FLAT[i] ?? i) === (FLAT[j] ?? j) ? 0.9 : same || i === j ? 0.5 : 0
}

const bare = (s: string): string => s.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')

export function near(text: string, words: string[], most = 20): { word: string; score: number; there: boolean }[] {
  const heard = bare(text)
  const sounds = pinyin(heard)
  return words.flatMap(word => {
    const w = bare(word)
    const own = pinyin(w)
    let score = 0
    for (let i = 0; own.length > 1 && i + own.length <= sounds.length; i++) score = Math.max(score, own.reduce((n, p, k) => n + alike(sounds[i + k], p), 0) / own.length)
    return score >= 0.6 ? [{ word, score, there: heard.includes(w) }] : []
  }).sort((a, b) => b.score - a.score).slice(0, most)
}

export function related(text: string, words: string[], most = 15): string[] {
  const sounds = new Set(pinyin(text))
  const score = (w: string): number => {
    const own = pinyin(w)
    const near = own.length ? own.filter(p => sounds.has(p)).length / own.length : 0
    return latin(w) && latin(text) ? Math.max(near, 0.5) : near
  }
  return words.map(w => ({ w, n: score(w) })).filter(x => x.n >= 0.5).sort((a, b) => b.n - a.n).slice(0, most).map(x => x.w)
}

export function distance(a: string, b: string): number {
  const row = Array.from({ length: b.length + 1 }, (_, i) => i)
  for (let i = 0; i < a.length; i++) {
    let prev = row[0]
    row[0] = i + 1
    for (let j = 0; j < b.length; j++) {
      const cur = row[j + 1]
      row[j + 1] = Math.min(row[j + 1] + 1, row[j] + 1, prev + (a[i] === b[j] ? 0 : 1))
      prev = cur
    }
  }
  return row[b.length]
}

export function homophones(src: string, words: string[]): LineFix[] {
  const chars = [...src]
  const sounds = pinyin(src)
  const out: LineFix[] = []
  const taken = new Set<number>()
  const covered = new Set<number>()
  const spots = (w: string) => { const at: number[] = []; const cs = [...w]; for (let i = 0; i + cs.length <= chars.length; i++) if (cs.every((c, k) => chars[i + k] === c)) at.push(i); return at }
  for (const w of words) for (const i of spots(w)) for (let k = 0; k < [...w].length; k++) covered.add(i + k)
  for (const w of [...words].sort((a, b) => b.length - a.length)) {
    const cs = [...w]
    if (!allHan(w) || cs.length < 3) continue
    const py = pinyin(w)
    for (let i = 0; i + cs.length <= chars.length; i++) {
      const at = cs.map((_, k) => i + k)
      if (at.some(k => taken.has(k) || covered.has(k)) || !at.every((k, n) => sounds[k] === py[n] && allHan(chars[k]))) continue
      const heard = chars.slice(i, i + cs.length).join('')
      if (heard === w || touchesFacts(heard, w)) continue
      out.push({ from: heard, to: w })
      at.forEach(k => taken.add(k))
    }
  }
  return out
}

export function parseFixing(reply: string, subtitle: string): { translation: string; edits: Edit[] } | undefined {
  const o = parseObject(reply)
  const translation = str(o?.translation)
  if (!o || translation === undefined) return undefined
  const edits = objs(o.fixes).flatMap(f => {
    const from = str(f.from)
    const to = str(f.to)
    return from && to !== undefined && from !== to && subtitle.includes(from) ? [{ from, to, confidence: num(f.confidence) ?? 0 }] : []
  })
  return { translation: translation.trim(), edits }
}

export function merge(old: LineFix[], fresh: LineFix[]): LineFix[] {
  const kept = old.filter(f => f.off || f.user || f.review)
  return [...kept, ...fresh.filter(n => !kept.some(k => k.from === n.from || core(k.from, k.to)[0] === core(n.from, n.to)[0]))]
}

export function userEdit(before: string, edited: string, src: string, fixes: LineFix[]): { fix: LineFix; heard: string; swap: boolean } | undefined {
  const b = edited.trim()
  const a = before
  if (!b || b === a) return undefined
  let p = 0
  while (p < Math.min(a.length, b.length) && a[p] === b[p]) p++
  let q = 0
  while (q < Math.min(a.length, b.length) - p && a[a.length - 1 - q] === b[b.length - 1 - q]) q++
  const swap = a.length - p - q > 0 && b.length - p - q > 0
  const tokens: [number, number][] = []
  for (let k = 0; k < a.length;) {
    let e = k + 1
    if (word_(a[k])) while (e < a.length && word_(a[e])) e++
    tokens.push([k, e])
    k = e
  }
  let start = p
  let end = a.length - q
  start = tokens.find(t => t[0] <= start && start < t[1])?.[0] ?? start
  if (end > start) end = tokens.find(t => t[0] <= end - 1 && end - 1 < t[1])?.[1] ?? end
  for (;;) {
    const span = a.slice(start, end)
    if (span && /[\p{L}\p{N}]/u.test(span) && a.split(span).length === 2 && b.slice(start, b.length - (a.length - end))) break
    const left = tokens.filter(t => t[1] <= start).at(-1)
    const right = tokens.find(t => t[0] >= end)
    if (left) start = left[0]
    else if (right) end = right[1]
    else break
  }
  const from = a.slice(start, end)
  const to = b.slice(start, b.length - (a.length - end))
  if (!from || from === to) return undefined
  let heard = from
  if (!src.includes(from)) {
    const earlier = fixes.find(f => applied(f) && from.includes(f.to))
    if (earlier) heard = core(earlier.from, earlier.to)[0]
  }
  return { fix: { from, to, user: true }, heard, swap }
}

export function fixedWords(lines: { fixes?: LineFix[] }[]): { word: string; heard: string[]; count: number }[] {
  const out = new Map<string, { word: string; heard: string[]; count: number }>()
  for (const l of lines) for (const f of l.fixes ?? []) {
    if (!applied(f)) continue
    const [h, w] = label(f)
    const e = out.get(w) ?? { word: w, heard: [], count: 0 }
    if (!e.heard.includes(h)) e.heard.push(h)
    e.count++
    out.set(w, e)
  }
  return [...out.values()].sort((a, b) => b.count - a.count)
}
