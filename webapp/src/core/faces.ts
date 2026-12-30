import type { Line, Session } from './models.ts'
import type { Labels } from './speakers.ts'

export type Who = number | 'me' | 'other'

const orders = new Map<string, number[]>()
function shuffled(id: string, n: number): number[] {
  const known = orders.get(id)
  if (known?.length === n) return known
  let h = 2166136261
  for (const c of id) h = Math.imul(h ^ c.charCodeAt(0), 16777619)
  const out = Array.from({ length: n }, (_, i) => i)
  for (let i = n - 1; i > 0; i--) {
    h = Math.imul(h ^ (h >>> 15), 2246822507) + i
    const j = (h >>> 0) % (i + 1)
    ;[out[i], out[j]] = [out[j], out[i]]
  }
  orders.set(id, out)
  return out
}

export function faceOf(id: string, who: Who, count: number): number {
  const all = shuffled(id, count)
  return all[who === 'me' ? 0 : who === 'other' ? 1 : 2 + (Math.abs(who) % (count - 2))]
}

export const whoOf = (l: Line, who: Labels): Who => (l.speaker === 'me' ? 'me' : who.number(l) ? l.voice! : 'other')

export interface Speaker { who: Who; name: string; number?: number }

export function speakers(s: Session, who: Labels): Speaker[] {
  const out: Speaker[] = [...who.numbers].map(([voice, number]) => ({ who: voice, name: who.names.get(number) ?? `说话人 ${number}`, number }))
  for (const x of ['me', 'other'] as const) { const l = s.lines.find(l => whoOf(l, who) === x); if (l) out.push({ who: x, name: who.name(l) }) }
  return out
}
