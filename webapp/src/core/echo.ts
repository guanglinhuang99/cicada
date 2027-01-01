import { units } from './text.ts'

export interface Heard { text: string; start: number; end: number }

const WINDOW = 3
const CONTAINED = 0.6
const pairs = (u: string[]): string[] => (u.length < 2 ? u : u.slice(1).map((x, i) => u[i] + ' ' + x))

export function isEcho(mic: Heard, remote: Heard[], contained = CONTAINED): boolean {
  const near = remote.filter(h => h.end >= mic.start - WINDOW && h.start <= mic.end + WINDOW)
  if (!near.length) return false
  const r = units(mic.text)
  if (!r.length) return false
  const o = near.map(h => units(h.text))
  if (r.length <= 2) return o.some(u => u.join(' ') === r.join(' '))
  const mine = new Set(pairs(r))
  const theirs = new Set(o.flatMap(pairs))
  return [...mine].filter(p => theirs.has(p)).length / mine.size >= contained
}
