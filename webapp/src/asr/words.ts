import type { Word } from './types.ts'
import { numbers } from './numbers.ts'
import { plain, type Hotwords, type Token } from './hotwords.ts'
import type { Heard } from './xasr.ts'

const LONGEST = 0.32
const LAG = 0.35
const CJK = /\p{Script=Han}/u
const MARK = /^[\p{P}\p{S}]+$/u
const LETTERS = /^[A-Z]+$/
const TAIL = /[\p{P}\p{S}]+$/u
const JOIN_GAP = 0.6

export function toWords(late: Heard[], tokens: Token[], hotwords: Hotwords, end: number): Word[] {
  const heard = late.map(h => ({ id: h.id, at: Math.max(0, h.at - LAG) }))
  const out: Word[] = []
  let fresh = true
  heard.forEach(({ id, at }, i) => {
    const t = tokens[id]
    if (!t) return
    if (!t.text) { fresh = true; return }
    const last = out.at(-1)
    const until = Math.min(heard[i + 1]?.at ?? end, at + LONGEST)
    if (!last && MARK.test(t.text)) return
    if (last && MARK.test(t.text) && !(t.text === "'" && !t.start)) { last.text += t.text; fresh = true; return }
    if (last && !t.start && !fresh && !CJK.test(t.text)) { last.text += t.text; last.end = Math.max(last.end, until) } else out.push({ text: t.text, start: at, end: until })
    fresh = CJK.test(t.text)
  })
  return polish(out, hotwords)
}

export const polish = (ws: Word[], hotwords: Hotwords): Word[] => numbers(letters(canonical(ws, hotwords)))

function merge(ws: Word[], text: string): Word {
  return { text: text + (TAIL.exec(ws.at(-1)!.text)?.[0] ?? ''), start: ws[0].start, end: ws.at(-1)!.end }
}

function canonical(ws: Word[], hotwords: Hotwords): Word[] {
  if (!hotwords.forms.size) return ws
  const out: Word[] = []
  for (let i = 0; i < ws.length;) {
    let text = ''
    let found: [number, string] | undefined
    for (let k = i; k < ws.length && text.length < hotwords.longest; k++) {
      text += plain(ws[k].text)
      const word = hotwords.forms.get(text)
      if (word && /[\p{Script=Latin}\d]/u.test(word)) found = [k + 1, word]
      if (TAIL.test(ws[k].text) && !/[，,、]$/.test(ws[k].text)) break
    }
    if (found) { out.push(merge(ws.slice(i, found[0]), found[1])); i = found[0] } else out.push(ws[i++])
  }
  return out
}

function letters(ws: Word[]): Word[] {
  const out: Word[] = []
  for (let i = 0; i < ws.length;) {
    let k = i
    while (k < ws.length && LETTERS.test(ws[k].text.replace(TAIL, '')) && (k === i || (!TAIL.test(ws[k - 1].text) && ws[k].start - ws[k - 1].start < JOIN_GAP))) k++
    const run = ws.slice(i, k)
    const bare = run.map(w => w.text.replace(TAIL, ''))
    if (run.length > 1 && bare.some(t => t.length === 1) && !bare.every(t => t === 'I')) { out.push(merge(run, bare.join(''))); i = k } else { out.push(ws[i]); i++ }
  }
  return out
}
