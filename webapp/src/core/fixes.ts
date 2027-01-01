import type { Line, LineFix, Notes, Session } from './models.ts'
import { applied, apply, core, decide, findWord, homophones, isTranslation, label, merge, shown, touchesFacts, userEdit, type Edit } from './correction.ts'
import { foreign } from './languages.ts'
import { reviewNotes } from './review.ts'
import { mapNotes, places, replaced, swapsOf, type Pick, type Swap } from './spread.ts'
import { active, learnable, type Vocabulary, type Term } from './vocabulary.ts'

const pair = (a: string, b: string): string => a + '\x1f' + b
const keyOf = (f: LineFix): string => pair(...core(f.from, f.to))
const same = (a: LineFix[] | undefined, b: LineFix[]): boolean => JSON.stringify(a ?? []) === JSON.stringify(b)

interface Undo { sid: string; fixes: Map<string, LineFix[] | undefined>; terms: Term[]; refused: Set<string>; group?: object; notes?: [Notes, Notes]; done?: string[] }

export class Fixes {
  private refused = new Set<string>()
  private refusals = new Map<string, number>()
  private undos: Undo[] = []
  private vocabulary: Vocabulary
  meetingWords: () => string[]

  constructor(vocabulary: Vocabulary, meetingWords: () => string[]) { this.vocabulary = vocabulary; this.meetingWords = meetingWords }

  started(): void { this.refused.clear() }
  forget(sid: string): void { this.undos = this.undos.filter(u => u.sid !== sid) }
  undoable(sid: string): boolean { return this.undos.some(u => u.sid === sid) }

  known(src: string, fixes: LineFix[] = []): LineFix[] {
    const out = [...fixes]
    const busy = (from: string) => out.some(f => f.from === from || (applied(f) && (f.from.includes(from) || from.includes(f.from))))
    for (const t of this.vocabulary.terms.filter(active)) for (const h of t.heard) {
      if (h.length < 2 || findWord(h, src) < 0 || this.refused.has(pair(h, t.word)) || (t.source !== 'user' && isTranslation(h, t.word)) || busy(h)) continue
      if (this.vocabulary.terms.some(o => active(o) && o !== t && o.heard.includes(h))) continue
      out.push(t.source !== 'user' && touchesFacts(h, t.word) ? { from: h, to: t.word, ask: true } : { from: h, to: t.word })
    }
    const words = [...this.vocabulary.terms.filter(active).map(t => t.word), ...this.meetingWords()]
    for (const f of homophones(src, words)) if (!busy(f.from) && !this.refused.has(pair(f.from, f.to))) out.push(f)
    return out
  }

  settle(l: Line): Line { if (foreign(l.srcLang)) return l; const fixes = this.known(l.src, l.fixes); return fixes.length && !same(l.fixes, fixes) ? { ...l, fixes } : l }

  heard(l: Line, edits: Edit[]): Line {
    if (foreign(l.srcLang)) return l
    const fresh: LineFix[] = []
    for (const e of edits) {
      const v = decide(e, (a, b) => this.vocabulary.knows(a, b), (a, b) => this.refused.has(pair(a, b)))
      if (v === 'apply') { fresh.push({ from: e.from, to: e.to }); this.vocabulary.used(core(e.from, e.to)[1]) } else if (v === 'ask') fresh.push({ from: e.from, to: e.to, ask: true })
    }
    const fixes = this.known(l.src, merge(l.fixes ?? [], fresh))
    return same(l.fixes, fixes) ? l : { ...l, fixes: fixes.length ? fixes : undefined }
  }

  pending(s: Session): { line: Line; fix: LineFix; count: number }[] {
    const seen = new Map<string, { line: Line; fix: LineFix; count: number }>()
    for (const line of s.lines) for (const fix of line.fixes ?? []) if (fix.ask) {
      const k = fix.review ? line.id + keyOf(fix) : keyOf(fix)
      const e = seen.get(k)
      if (e) e.count++
      else seen.set(k, { line, fix, count: 1 })
    }
    return [...seen.values()]
  }

  private remember(s: Session, ids: Iterable<string>, more: Partial<Undo> = {}): void {
    const want = new Set(ids)
    this.undos.push({ sid: s.id, fixes: new Map(s.lines.filter(l => want.has(l.id)).map(l => [l.id, l.fixes])), terms: this.vocabulary.terms, refused: new Set(this.refused), ...more })
    this.undos.splice(0, this.undos.length - 60)
  }

  private with(s: Session, change: Map<string, LineFix[]>): Line[] {
    return s.lines.map(l => { const f = change.get(l.id); return f ? { ...l, fixes: f.length ? f : undefined } : l })
  }

  answer(s: Session, fix: LineFix, yes: boolean): { lines: Line[]; say: string } {
    const k = keyOf(fix)
    const [from, to] = core(fix.from, fix.to)
    if (fix.review) {
      const l = s.lines.find(x => x.fixes?.includes(fix))
      if (!l) return { lines: s.lines, say: '' }
      this.remember(s, [l.id])
      const now: LineFix = { from: fix.from, to: fix.to, review: true, ...(yes ? { user: true } : { off: true }) }
      return { lines: this.with(s, new Map([[l.id, l.fixes!.map(f => (f === fix ? now : f))]])), say: yes ? `已改 ${from} → ${to}` : '' }
    }
    const touched = s.lines.filter(l => l.fixes?.some(f => f.ask && !f.review && keyOf(f) === k))
    const others = yes ? s.lines.filter(l => l.src.includes(from) && !foreign(l.srcLang) && !touched.includes(l)) : []
    this.remember(s, [...touched, ...others].map(l => l.id))
    if (yes) this.vocabulary.confirm(from, to, 'user')
    else this.refused.add(k)
    const change = new Map(touched.map(l => [l.id, l.fixes!.map(f => (f.ask && !f.review && keyOf(f) === k ? (yes ? { from: f.from, to: f.to, user: true } : { from: f.from, to: f.to, off: true }) : f))]))
    for (const l of others) change.set(l.id, this.known(l.src, l.fixes))
    return { lines: this.with(s, change), say: yes ? `已改 ${from} → ${to}，记进词库` : `这场不再问 ${from}` }
  }

  settleCheck(s: Session, fix: LineFix, to?: string): { lines: Line[]; notes?: Notes; say: string } {
    if (!fix.review) return this.answer(s, fix, to !== undefined)
    const l = s.lines.find(x => x.fixes?.includes(fix))
    if (!l) return { lines: s.lines, say: '' }
    const now: LineFix = { from: fix.from, to: to ?? fix.to, review: true, ...(to === undefined ? { off: true } : { user: true }) }
    const lines = this.with(s, new Map([[l.id, l.fixes!.map(f => (f === fix ? now : f))]]))
    const notes = s.notes && to !== undefined ? reviewNotes(s.notes, lines) : undefined
    this.remember(s, [l.id], { notes: notes && [s.notes!, notes], done: s.web?.done })
    return { lines, notes, say: '' }
  }

  revert(s: Session, id: string, fix: LineFix): { lines: Line[]; say: string } {
    const l = s.lines.find(x => x.id === id)
    if (!l?.fixes) return { lines: s.lines, say: '' }
    this.remember(s, [id])
    const k = keyOf(fix)
    this.refused.add(k)
    this.refused.add(pair(fix.from, fix.to))
    const n = (this.refusals.get(k) ?? 0) + 1
    this.refusals.set(k, n)
    if (n >= 2) this.vocabulary.forget(...core(fix.from, fix.to))
    let done = false
    const fixes = l.fixes.map(f => (!done && f.from === fix.from && f.to === fix.to && applied(f) ? (done = true, { from: f.from, to: f.to, off: true }) : f))
    return { lines: this.with(s, new Map([[id, fixes]])), say: `已改回 ${label(fix)[0]}` }
  }

  swaps(s: Session, id: string, edited: string): Swap[] {
    const l = s.lines.find(x => x.id === id)
    return l && edited.trim() ? swapsOf(shown(l), edited, { src: l.src, fixes: l.fixes, words: this.words(), corpus: s.lines.map(shown).join('\n') }) : []
  }

  words(): string[] { return [...this.vocabulary.terms.filter(active).map(t => t.word), ...this.meetingWords()] }

  learn(pairs: [string, string][]): string[] {
    const kept = pairs.filter(([heard, word]) => heard.length > 1 && learnable(heard, word))
    for (const [heard, word] of kept) { this.refused.delete(pair(...core(heard, word))); this.refused.delete(pair(heard, word)); this.vocabulary.confirm(heard, word, 'user') }
    return [...new Set(kept.map(k => k[1]))]
  }

  correct(all: Session[], o: { edit?: { sid: string; id: string; text: string }; picks: Pick[]; learn: [string, string][] }): { changes: Map<string, { lines: Line[]; notes?: Notes; done?: string[] }>; say: string } {
    const changes = new Map<string, { lines: Line[]; notes?: Notes; done?: string[] }>()
    const group = {}
    const terms = this.vocabulary.terms
    const refused = new Set(this.refused)
    let count = 0
    for (const s of all) {
      const change = new Map<string, LineFix[]>()
      const put = (l: Line, from: string, to: string): void => {
        const old = change.get(l.id) ?? l.fixes ?? []
        const now = apply(old, l.src).text
        const n = places(now, from).length
        if (!n) return
        count += n
        const kept = old.map(f => (f.ask && (f.from.includes(from) || from.includes(f.from)) ? { from: f.from, to: f.to, off: true } : f))
        const next = [...kept, ...Array.from({ length: n }, () => ({ from, to, user: true }))]
        change.set(l.id, apply(next, l.src).text === replaced(now, from, to) ? next : [...kept, { from: now, to: replaced(now, from, to), user: true }])
      }
      const edited = o.edit?.sid === s.id ? s.lines.find(l => l.id === o.edit!.id) : undefined
      if (edited) {
        const now = shown(edited)
        const want = o.edit!.text.trim()
        const e = want && want !== now ? userEdit(now, want, edited.src, edited.fixes ?? []) : undefined
        if (e) {
          const old = (edited.fixes ?? []).map(f => (f.ask && (f.from.includes(e.heard) || e.heard.includes(f.from)) ? { from: f.from, to: f.to, off: true } : f))
          const words = this.swaps(s, edited.id, want).map(w => ({ from: w.from, to: w.to, user: true }))
          const ways: LineFix[][] = [[...old, ...words], [...old.filter(f => !(f.from === e.fix.from && f.to === e.fix.to)), e.fix], [...old, { from: now, to: want, user: true }], [{ from: edited.src, to: want, user: true }]]
          change.set(edited.id, ways.find(w => apply(w, edited.src).text === want) ?? ways[3])
          count++
        }
      }
      const mine = o.picks.filter(p => p.sid === s.id)
      const wide = mine.filter(p => !p.line)
      for (const p of mine) if (p.line) { const l = s.lines.find(x => x.id === p.line); if (l) put(l, p.from, p.to) }
      const inNotes = wide.filter(p => p.where !== 'lines')
      for (const p of wide) if (p.where !== 'notes') for (const l of s.lines) put(l, p.from, p.to)
      const swap = (t: string): string => inNotes.reduce((x, p) => { count += places(x, p.from).length; return replaced(x, p.from, p.to) }, t)
      const notes = s.notes && inNotes.length ? mapNotes(s.notes, swap) : undefined
      if (!change.size && !notes) continue
      const done = notes ? s.web?.done?.map(t => inNotes.reduce((x, p) => replaced(x, p.from, p.to), t)) : s.web?.done
      this.remember(s, change.keys(), { group, terms, refused, notes: notes && [s.notes!, notes], done: s.web?.done })
      changes.set(s.id, { lines: this.with(s, change), notes, done })
    }
    const learned = this.learn(o.learn)
    if (!changes.size && learned.length) return { changes, say: `已记住「${learned.join('」「')}」` }
    return { changes, say: changes.size ? `已改 ${count} 处${changes.size > 1 ? `，涉及 ${changes.size} 场会议` : ''}${learned.length ? `，已记住「${learned.join('」「')}」` : ''}` : '' }
  }

  undo(sid: string): Undo[] {
    const last = this.undos.findLast(u => u.sid === sid)
    if (!last) return []
    const out = this.undos.filter(u => u === last || (u.group && u.group === last.group))
    this.undos = this.undos.filter(u => !out.includes(u))
    this.refused = last.refused
    this.vocabulary.restore(last.terms)
    return out
  }
}
