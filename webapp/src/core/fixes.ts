import type { Line, LineFix, Session } from './models.ts'
import { applied, apply, core, decide, findWord, homophones, isFact, isTranslation, label, merge, shown, touchesFacts, userEdit, type Edit } from './correction.ts'
import { active, learnable, type Vocabulary, type Term } from './vocabulary.ts'

const pair = (a: string, b: string): string => a + '\x1f' + b
const keyOf = (f: LineFix): string => pair(...core(f.from, f.to))
const same = (a: LineFix[] | undefined, b: LineFix[]): boolean => JSON.stringify(a ?? []) === JSON.stringify(b)

interface Undo { sid: string; fixes: Map<string, LineFix[] | undefined>; terms: Term[]; refused: Set<string> }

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

  settle(l: Line): Line { const fixes = this.known(l.src, l.fixes); return fixes.length && !same(l.fixes, fixes) ? { ...l, fixes } : l }

  heard(l: Line, edits: Edit[]): Line {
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
      const e = seen.get(keyOf(fix))
      if (e) e.count++
      else seen.set(keyOf(fix), { line, fix, count: 1 })
    }
    return [...seen.values()]
  }

  private remember(s: Session, ids: Iterable<string>): void {
    const want = new Set(ids)
    this.undos.push({ sid: s.id, fixes: new Map(s.lines.filter(l => want.has(l.id)).map(l => [l.id, l.fixes])), terms: this.vocabulary.terms, refused: new Set(this.refused) })
    this.undos.splice(0, this.undos.length - 20)
  }

  private with(s: Session, change: Map<string, LineFix[]>): Line[] {
    return s.lines.map(l => { const f = change.get(l.id); return f ? { ...l, fixes: f.length ? f : undefined } : l })
  }

  answer(s: Session, fix: LineFix, yes: boolean): { lines: Line[]; say: string } {
    const k = keyOf(fix)
    const [from, to] = core(fix.from, fix.to)
    const touched = s.lines.filter(l => l.fixes?.some(f => f.ask && keyOf(f) === k))
    const others = yes ? s.lines.filter(l => l.src.includes(from) && !touched.includes(l)) : []
    this.remember(s, [...touched, ...others].map(l => l.id))
    if (yes) this.vocabulary.confirm(from, to, 'user')
    else this.refused.add(k)
    const change = new Map(touched.map(l => [l.id, l.fixes!.map(f => (f.ask && keyOf(f) === k ? (yes ? { from: f.from, to: f.to, user: true } : { from: f.from, to: f.to, off: true }) : f))]))
    for (const l of others) change.set(l.id, this.known(l.src, l.fixes))
    return { lines: this.with(s, change), say: yes ? `已改 ${from} → ${to}，记进词库` : `这场不再问 ${from}` }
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

  preview(s: Session, id: string, edited: string): { heard: string; word: string; count: number; swap: boolean; learn: boolean } | undefined {
    const l = s.lines.find(x => x.id === id)
    const e = l && userEdit(shown(l), edited, l.src, l.fixes ?? [])
    if (!e) return undefined
    const word = core(e.fix.from, e.fix.to)[1].trim()
    return { heard: e.heard, word, count: e.swap ? s.lines.filter(x => shown(x).includes(e.fix.from)).length : 1, swap: e.swap, learn: e.swap && !isFact(e.fix.from) && !isFact(word) && !!learnable(e.heard, word) }
  }

  edit(s: Session, id: string, edited: string, everywhere: boolean, learn: boolean): { lines: Line[]; say: string } {
    const l = s.lines.find(x => x.id === id)
    const e = l && userEdit(shown(l), edited, l.src, l.fixes ?? [])
    if (!e) return { lines: s.lines, say: '' }
    const targets = everywhere && e.swap ? s.lines.filter(x => shown(x).includes(e.fix.from)) : [l]
    this.remember(s, targets.map(t => t.id))
    const change = new Map(targets.map(t => {
      const kept = (t.fixes ?? []).filter(f => !(f.from === e.fix.from && f.to === e.fix.to)).map(f => (f.ask && (f.from.includes(e.heard) || e.heard.includes(f.from)) ? { from: f.from, to: f.to, off: true } : f))
      const times = everywhere && e.swap ? apply(t.fixes, t.src).text.split(e.fix.from).length - 1 : 1
      return [t.id, [...kept, ...Array.from({ length: times }, () => ({ ...e.fix }))]]
    }))
    const word = core(e.fix.from, e.fix.to)[1].trim()
    const learned = learn && !!learnable(e.heard, word)
    if (learned) this.vocabulary.confirm(e.heard, word, 'user')
    return { lines: this.with(s, change), say: `已改 ${targets.length} 处${learned ? '，记进词库' : ''}` }
  }

  replaceAll(s: Session, from: string, to: string): { lines: Line[]; count: number } {
    const change = new Map<string, LineFix[]>()
    let count = 0
    for (const l of s.lines) {
      const n = shown(l).split(from).length - 1
      if (!from || !n || to.includes(from)) continue
      count += n
      change.set(l.id, [...(l.fixes ?? []), ...Array.from({ length: n }, () => ({ from, to, user: true }))])
    }
    if (count) this.remember(s, change.keys())
    return { lines: this.with(s, change), count }
  }

  undo(sid: string): Undo | undefined {
    const at = this.undos.findLastIndex(u => u.sid === sid)
    if (at < 0) return undefined
    const [u] = this.undos.splice(at, 1)
    this.refused = u.refused
    this.vocabulary.restore(u.terms)
    return u
  }
}
