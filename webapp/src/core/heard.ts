import type { Line } from './models.ts'
import { shown } from './correction.ts'

export interface Hit { start: number; end: number; word: string }

const LATIN = /[a-z0-9]/
const ready = new WeakMap<string[], { list: [string, string][]; lines: WeakMap<Line, Hit[]> }>()

function prepare(words: string[]) {
  let p = ready.get(words)
  if (!p) {
    const seen = new Set<string>()
    const list = words.map((w): [string, string] => [w.trim().toLowerCase(), w.trim()]).filter(([k]) => k.length > 1 && !seen.has(k) && !!seen.add(k)).sort((a, b) => b[0].length - a[0].length)
    p = { list, lines: new WeakMap() }
    ready.set(words, p)
  }
  return p
}

export function hits(text: string, words: string[]): Hit[] {
  const low = text.toLowerCase()
  const out: Hit[] = []
  for (const [k, word] of prepare(words).list) for (let i = low.indexOf(k); i >= 0; i = low.indexOf(k, i + k.length)) {
    const end = i + k.length
    if ((LATIN.test(k[0]) && LATIN.test(low[i - 1] ?? '')) || (LATIN.test(k.at(-1)!) && LATIN.test(low[end] ?? '')) || out.some(h => i < h.end && h.start < end)) continue
    out.push({ start: i, end, word })
  }
  return out.sort((a, b) => a.start - b.start)
}

export function lineHits(l: Line, words: string[]): Hit[] {
  const { lines } = prepare(words)
  let h = lines.get(l)
  if (!h) lines.set(l, h = hits(shown(l), words))
  return h
}

export const heardWords = (lines: Line[], words: string[]): string[] => [...new Set(lines.flatMap(l => lineHits(l, words).map(h => h.word)))]
