import type { Line, NoteTerm } from './models.ts'
import { shown } from './correction.ts'

export function terms(query: string, notes: NoteTerm[] = []): string[] {
  const q = query.trim()
  if (!q) return []
  const out = [q]
  const low = q.toLowerCase()
  for (const t of notes) {
    const forms = [t.name, ...t.heard].filter(Boolean)
    if (forms.some(f => f.toLowerCase().includes(low) || low.includes(f.toLowerCase()))) for (const f of forms) if (!out.includes(f)) out.push(f)
  }
  return out
}

export function matches(l: Line, ts: string[]): boolean {
  const a = shown(l).toLowerCase()
  const b = (l.dst ?? '').toLowerCase()
  return ts.some(t => a.includes(t.toLowerCase()) || b.includes(t.toLowerCase()))
}

export function spans(text: string, ts: string[]): [number, number][] {
  const low = text.toLowerCase()
  const found: [number, number][] = []
  for (const t of ts.map(x => x.toLowerCase()).filter(Boolean)) for (let i = low.indexOf(t); i >= 0; i = low.indexOf(t, i + t.length)) found.push([i, i + t.length])
  found.sort((a, b) => a[0] - b[0])
  const out: [number, number][] = []
  for (const s of found) {
    const last = out.at(-1)
    if (last && s[0] <= last[1]) last[1] = Math.max(last[1], s[1])
    else out.push([...s])
  }
  return out
}
