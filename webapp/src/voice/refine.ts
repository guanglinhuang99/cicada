import type { Line, Session } from '../core/models.ts'
import { splitByVoice, wordsText, type TimedWord } from '../core/lines.ts'
import type { Words } from '../store/db.ts'
import type { Diarized } from './cluster.ts'

export const newId = (): string => crypto.randomUUID().toUpperCase()

export interface Refined { lines: Line[]; words: Words; voices: Map<number, number>; split: Set<string> }

export function applyVoices(s: Session, words: Words, d: Diarized): Refined {
  const locks = s.web?.locks ?? {}
  const merged = new Set(s.web?.merged ?? [])
  const outWords: Words = { ...words }
  const split = new Set<string>()
  const placed: { line: Line; old?: number; cluster?: number; weight: number }[] = []
  for (const l of s.lines) {
    if (l.speaker !== 'them') { placed.push({ line: l, weight: 0 }); continue }
    const ws = words[l.id]
    const weight = ws?.length ? ws.at(-1)!.end - ws[0].start : 1
    const fixed = l.id in locks || !!l.fixes?.some(f => f.user) || !ws?.length
    if (fixed) {
      const votes = new Map<number, number>()
      for (const t of ws?.length ? ws.map(w => (w.start + w.end) / 2) : [l.t + 1]) { const c = d.at(t); if (c !== undefined) votes.set(c, (votes.get(c) ?? 0) + 1) }
      placed.push({ line: l, old: l.voice, cluster: [...votes].sort((a, b) => b[1] - a[1])[0]?.[0], weight })
      continue
    }
    const pieces = splitByVoice({ text: l.src, start: l.t, end: ws.at(-1)!.end, words: ws }, d.at)
    if (pieces.length === 1) { placed.push({ line: l, old: l.voice, cluster: pieces[0].voice, weight }); continue }
    pieces.forEach((p, i) => {
      const id = i ? newId() : l.id
      outWords[id] = p.words
      split.add(id)
      placed.push({ line: { ...l, id, t: p.start, src: wordsText(p.words), dst: undefined, fixes: undefined }, old: l.voice, cluster: p.voice, weight: p.end - p.start })
    })
  }

  const share = new Map<string, number>()
  const total = new Map<number, number>()
  for (const p of placed) if (p.cluster !== undefined && p.old !== undefined) {
    const w = p.weight * (p.line.id in locks ? 100 : 1)
    share.set(`${p.cluster},${p.old}`, (share.get(`${p.cluster},${p.old}`) ?? 0) + w)
    total.set(p.cluster, (total.get(p.cluster) ?? 0) + w)
  }
  const voices = new Map<number, number>()
  const taken = new Set<number>()
  for (const [k, w] of [...share].sort((a, b) => b[1] - a[1])) {
    const [c, old] = k.split(',').map(Number)
    if (voices.has(c)) continue
    if (taken.has(old) && !(merged.has(old) && w >= total.get(c)! * 0.6)) continue
    voices.set(c, old)
    taken.add(old)
  }
  let next = Math.max(-1, ...s.lines.map(l => l.voice ?? -1), ...Object.keys(s.voiceNames ?? {}).map(Number).filter(Number.isFinite)) + 1
  d.centroids.forEach((_, c) => { if (!voices.has(c)) voices.set(c, next++) })
  const named = (v?: number) => v !== undefined && !!s.voiceNames?.[v]
  const lines = placed.map(({ line, old, cluster }) => {
    if (line.speaker !== 'them') return line
    if (line.id in locks) return { ...line, voice: locks[line.id] }
    if (named(old) && !taken.has(old!)) return line
    return { ...line, voice: cluster === undefined ? old : voices.get(cluster) }
  }).sort((a, b) => a.t - b.t)
  return { lines, words: outWords, voices, split }
}

export const speech = (s: Session, words: Words): TimedWord[] => s.lines.filter(l => l.speaker === 'them').flatMap(l => words[l.id] ?? []).sort((a, b) => a.start - b.start)
