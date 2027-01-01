import type { Line, Session } from './models.ts'
import { applied, apply, shown } from './correction.ts'
import { foreign } from './languages.ts'
import { places, similar, swapsOf, type Swap } from './spread.ts'
import { candidates, key, own, type Term } from './vocabulary.ts'

export interface Suggestion { word: string; heard: string[]; meetings: string[]; keys: string[] }

const TWICE = 2
const RECENT = 5
const MOST = 20
const NOBODY = /^(说话人|对方|现场|未识别|我)/

export const pairKey = (heard: string, word: string): string => `${key(heard)}=${key(word)}`
export const keysOf = (t: { word: string; heard: string[] }): string[] => [key(t.word), ...t.heard.map(h => pairKey(h, t.word))]

export function lost(before: Term[], after: Term[]): string[] {
  const now = new Set(after.flatMap(keysOf))
  return before.filter(own).flatMap(keysOf).filter(k => !now.has(k))
}

const read = new WeakMap<Line, Swap[]>()
function mended(l: Line): Swap[] {
  let out = read.get(l)
  if (!out) {
    out = (foreign(l.srcLang) ? [] : l.fixes ?? []).filter(f => (f.user || f.review) && applied(f)).flatMap(f => swapsOf(l.src, apply([f], l.src).text, { src: l.src }))
      .filter(w => w.learn && w.slip && w.to.length > 1)
    read.set(l, out)
  }
  return out
}

function invited(s: Session): string[] {
  const c = s.web?.context
  const people = Object.values(s.voiceNames ?? {}).map(n => n.trim()).filter(n => n.length > 1 && n.length <= 20 && !NOBODY.test(n))
  return [...people, ...(c ? [...c.words, ...candidates(c)] : [])]
}

export function suggest(sessions: Session[], terms: Term[], skipped: string[]): Suggestion[] {
  const no = new Set(skipped)
  const mapped = new Set(terms.flatMap(t => t.heard.map(key)))
  const known = new Set(terms.map(t => key(t.word)))
  const newest = [...sessions].sort((a, b) => b.id.localeCompare(a.id))
  const pairs = new Map<string, { heard: string; word: string; meetings: Set<string>; count: number }>()
  const names = new Map<string, { word: string; in: Session[] }>()
  for (const s of newest) {
    for (const l of s.lines) for (const w of mended(l)) {
      const k = pairKey(w.heard, w.to)
      const p = pairs.get(k) ?? { heard: w.heard, word: w.to, meetings: new Set<string>(), count: 0 }
      p.meetings.add(s.id)
      p.count++
      pairs.set(k, p)
    }
    for (const [k, word] of new Map(invited(s).map(w => [key(w), w.trim()]))) {
      const n = names.get(k) ?? { word, in: [] }
      n.in.push(s)
      names.set(k, n)
    }
  }
  const out = new Map<string, Suggestion>()
  const add = (word: string, heard: string[], meetings: string[], k: string) => {
    const s = out.get(key(word)) ?? { word, heard: [], meetings: [], keys: [] }
    out.set(key(word), { ...s, heard: [...s.heard, ...heard], meetings: [...new Set([...s.meetings, ...meetings])], keys: [...s.keys, k] })
  }
  for (const [k, p] of pairs) {
    if (p.meetings.size < TWICE || no.has(k) || mapped.has(key(p.heard)) || known.has(key(p.heard))) continue
    if ([...pairs.values()].some(o => o !== p && (key(o.heard) === key(p.heard) || (key(o.heard) === key(p.word) && key(o.word) === key(p.heard))))) continue
    const left = newest.reduce((n, s) => n + s.lines.reduce((m, l) => m + places(shown(l), p.heard).length, 0), 0)
    if (left <= p.count) add(p.word, [p.heard], [...p.meetings], k)
  }
  for (const [k, n] of names) {
    if (n.in.length < TWICE || no.has(k) || known.has(k) || out.has(k)) continue
    const said = n.in.some(s => s.lines.some(l => places(shown(l), n.word).length)) || n.in.slice(0, RECENT).some(s => s.lines.some(l => similar(shown(l), n.word, n.word).length))
    if (said) add(n.word, [], n.in.map(s => s.id), k)
  }
  return [...out.values()].sort((a, b) => b.heard.length - a.heard.length || b.meetings.length - a.meetings.length).slice(0, MOST)
}
