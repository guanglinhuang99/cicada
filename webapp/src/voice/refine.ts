import type { Line, Session } from '../core/models.ts'
import { splitByVoice, wordsText, type TimedWord } from '../core/lines.ts'
import type { Centroids, Words } from '../store/db.ts'
import type { Diarized } from './cluster.ts'

export const newId = (): string => crypto.randomUUID().toUpperCase()

export interface Refined { lines: Line[]; words: Words; voices: Map<number, number>; heard: Centroids; split: Set<string> }

export interface Part { line: Line; words: TimedWord[]; voice?: number }

export const fixedLine = (l: Line, words: TimedWord[] | undefined, locks: Record<string, number>): boolean => l.id in locks || !!l.fixes?.some(f => f.user) || !words?.length

export function divide(l: Line, words: TimedWord[], at: Diarized['at']): Part[] {
  const pieces = splitByVoice({ text: l.src, start: l.t, end: words.at(-1)!.end, words }, at)
  if (pieces.length === 1) return [{ line: l, words, voice: pieces[0].voice }]
  return pieces.map((p, i) => ({ line: { ...l, id: i ? newId() : l.id, t: p.start, src: wordsText(p.words), dst: undefined, rough: undefined, fixes: undefined }, words: p.words, voice: p.voice }))
}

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
    if (fixedLine(l, ws, locks)) {
      const votes = new Map<number, number>()
      for (const t of ws?.length ? ws.map(w => (w.start + w.end) / 2) : [l.t + 1]) { const c = d.at(t); if (c !== undefined) votes.set(c, (votes.get(c) ?? 0) + 1) }
      placed.push({ line: l, old: l.voice, cluster: [...votes].sort((a, b) => b[1] - a[1])[0]?.[0], weight })
      continue
    }
    const parts = divide(l, ws, d.at)
    for (const p of parts) {
      outWords[p.line.id] = p.words
      if (parts.length > 1) split.add(p.line.id)
      placed.push({ line: p.line, old: l.voice, cluster: p.voice, weight: p.words.at(-1)!.end - p.words[0].start })
    }
  }

  const share = new Map<string, number>()
  const total = new Map<number, number>()
  for (const p of placed) if (p.cluster !== undefined && p.old !== undefined && !(p.line.id in locks)) {
    const w = p.weight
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
  const heard: Centroids = {}
  for (const [c, v] of voices) if (!heard[v] || heard[v].seconds < d.seconds[c]) heard[v] = { v: Array.from(d.centroids[c]), seconds: d.seconds[c] }
  return { lines, words: outWords, voices, heard, split }
}

export const speech = (s: Session, words: Words): TimedWord[] => s.lines.filter(l => l.speaker === 'them').flatMap(l => words[l.id] ?? []).sort((a, b) => a.start - b.start)
