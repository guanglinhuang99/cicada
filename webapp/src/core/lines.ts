import type { Word } from '../asr/types.ts'
import { isCjk, joinWords } from './text.ts'

export interface TimedWord { text: string; start: number; end: number; join?: boolean; lang?: string }
export interface Piece { text: string; start: number; end: number; words: TimedWord[]; voice?: number }

export function wordsText(ws: TimedWord[]): string {
  let out = ''
  for (const w of ws) out = w.join ? out + w.text : joinWords([out, w.text])
  return out.trim()
}

const ENDS = /[。！？!?]["”’」』）)]*$|(?<![A-Z0-9]|\b(?:Mr|Ms|Mrs|Dr|vs|etc|Hr|Fr|Nr|ca|bzw|usw|inkl|Mio|Mrd|M|Mme|Mlle))\.["”’)]*$/
const PAUSE = 1.2
const FULL = 60

const size = (ws: TimedWord[]): number => ws.reduce((n, w) => n + ([...w.text].some(isCjk) ? [...w.text].length : 2.5), 0)

export class LineBuilder {
  private open: TimedWord[] = []

  push(words: Word[]): Piece[] {
    const out: Piece[] = []
    for (const w of words) {
      const last = this.open.at(-1)
      if (last && (w.start - last.end > PAUSE || w.lang !== last.lang)) out.push(...this.flush())
      this.open.push(w)
      const n = size(this.open)
      if (ENDS.test(w.text) ? n >= 4 : n >= FULL && /[，,、；;：:]$/.test(w.text) || n >= FULL * 2) out.push(...this.flush())
    }
    return out
  }

  flush(): Piece[] {
    const ws = this.open
    this.open = []
    const text = wordsText(ws)
    return /[\p{L}\p{N}]/u.test(text) ? [{ text, start: ws[0].start, end: ws.at(-1)!.end, words: ws }] : []
  }

  get pending(): TimedWord[] { return this.open }
}

export function splitByVoice(piece: Piece, at: (t: number) => number | undefined): Piece[] {
  const ws = piece.words
  if (!ws.length) return [piece]
  const raw = ws.map(w => at((w.start + w.end) / 2))
  const runs: { voice?: number; from: number; to: number }[] = []
  raw.forEach((v, i) => { const last = runs.at(-1); if (last && (last.voice === v || v === undefined)) last.to = i + 1; else runs.push({ voice: v, from: i, to: i + 1 }) })
  const span = (r: { from: number; to: number }) => ws[r.to - 1].end - ws[r.from].start
  for (let i = 0; i < runs.length && runs.length > 1;) {
    if (span(runs[i]) >= 0.8 && runs[i].voice !== undefined) { i++; continue }
    const into = i === 0 ? 1 : i === runs.length - 1 ? i - 1 : span(runs[i - 1]) >= span(runs[i + 1]) ? i - 1 : i + 1
    runs[into] = { voice: runs[into].voice, from: Math.min(runs[into].from, runs[i].from), to: Math.max(runs[into].to, runs[i].to) }
    runs.splice(i, 1)
    i = 0
    for (let k = 1; k < runs.length;) if (runs[k].voice === runs[k - 1].voice) { runs[k - 1].to = runs[k].to; runs.splice(k, 1) } else k++
  }
  for (let i = 1; i < runs.length; i++) {
    const cut = runs[i].from
    let best = cut
    let score = -Infinity
    for (let k = Math.max(runs[i - 1].from + 1, cut - 6); k <= Math.min(runs[i].to - 1, cut + 6); k++) {
      const gap = ws[k].start - ws[k - 1].end
      const s = (/[。！？，,.!?；;、]$/.test(ws[k - 1].text) ? 1 : 0) + Math.min(gap, 0.6) * 2 - Math.abs(ws[k].start - ws[cut].start) * 0.5
      if (s > score) { score = s; best = k }
    }
    runs[i - 1].to = runs[i].from = best
  }
  return runs.map(r => { const w = ws.slice(r.from, r.to); return { text: wordsText(w), start: w[0].start, end: w.at(-1)!.end, words: w, voice: r.voice } }).filter(p => p.text)
}
