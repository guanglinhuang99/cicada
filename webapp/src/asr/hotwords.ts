const DIGITS = '零一二三四五六七八九'
const LATIN = /[A-Z0-9']/

function reading(n: number): string {
  if (n < 10) return DIGITS[n]
  let out = ''
  let gap = false
  for (const [unit, name] of [[1000, '千'], [100, '百'], [10, '十'], [1, '']] as const) {
    const q = Math.floor(n / unit) % 10
    if (q) { out += (gap && out ? '零' : '') + DIGITS[q] + name; gap = false } else gap = true
  }
  return out.replace(/^一十/, '十')
}

export function spoken(word: string): string[] {
  const w = plain(word)
  if (!/\d/.test(w)) return [w]
  const each = w.replace(/\d/g, d => DIGITS[Number(d)])
  const whole = w.replace(/\d+/g, d => (d.length <= 4 && d[0] !== '0' ? reading(Number(d)) : [...d].map(c => DIGITS[Number(c)]).join('')))
  return [...new Set([w, whole, each])]
}

export const plain = (s: string): string => s.normalize('NFKC').toUpperCase().replace(/[^\p{L}\p{N}']/gu, '')

interface Node { next: Map<string, Node>; fail: Node; gain: number; end: boolean; steps?: Map<number, Step> }
interface Step { to: Node; bonus: number }

const node = (gain: number): Node => { const n = { next: new Map(), gain, end: false } as unknown as Node; n.fail = n; return n }

export class Hotwords {
  readonly root = node(0)
  readonly forms = new Map<string, string>()
  readonly longest: number = 0
  private tokens: Token[]

  constructor(words: string[], score: number, tokens: Token[]) {
    this.tokens = tokens
    for (const w of words) for (const s of spoken(w)) {
      if ([...s].length < 2) continue
      if (!this.forms.has(s)) this.forms.set(s, w)
      this.longest = Math.max(this.longest, s.length)
      let at = this.root
      for (const c of s) {
        let n = at.next.get(c)
        if (!n) at.next.set(c, n = node((at.end ? 0 : at.gain) + score))
        at = n
      }
      at.end = true
    }
    const queue = [...this.root.next.values()]
    for (const n of queue) n.fail = this.root
    for (let i = 0; i < queue.length; i++) for (const [c, n] of queue[i].next) {
      let f = queue[i].fail
      while (f !== this.root && !f.next.has(c)) f = f.fail
      n.fail = f.next.get(c) ?? this.root
      queue.push(n)
    }
  }

  private walk(from: Node, t: Token): Step {
    let at = from
    let bonus = 0
    let first = true
    for (const c of t.plain) {
      const start = first ? t.start || !LATIN.test(c) : false
      while (at !== this.root && !at.next.has(c)) { bonus += (at.fail.end ? 0 : at.fail.gain) - (at.end ? 0 : at.gain); at = at.fail }
      const n = at.next.get(c)
      if (n && (at !== this.root || start)) { bonus += n.gain - (at.end ? 0 : at.gain); at = n }
      first = false
    }
    return { to: at, bonus }
  }

  steps(from: Node): Map<number, Step> {
    if (from.steps) return from.steps
    const out = new Map<number, Step>()
    const out_ = this.leave(from)
    this.tokens.forEach((t, id) => {
      if (!t.plain) return
      const s = this.walk(from, t)
      if (s.to !== this.root || s.bonus !== out_) out.set(id, s)
    })
    return (from.steps = out)
  }

  leave(from: Node): number { return from.end ? 0 : -from.gain }
}

export type State = Node
export interface Token { text: string; plain: string; start: boolean }

export function readTokens(text: string): Token[] {
  const out: Token[] = []
  for (const line of text.split('\n')) {
    const at = line.lastIndexOf(' ')
    if (at < 0) continue
    const raw = line.slice(0, at)
    const special = /^<.*>$/.test(raw)
    out[Number(line.slice(at + 1))] = { text: special ? '' : raw.replace('▁', ''), plain: special ? '' : plain(raw.replace('▁', '')), start: raw.startsWith('▁') }
  }
  return out
}
