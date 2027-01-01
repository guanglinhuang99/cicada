import type { Line, LineFix, Session } from './models.ts'
import { apply, applied, core, findWord } from './correction.ts'
import { foreign } from './languages.ts'
import type { TimedWord } from './lines.ts'

export interface Check { key: string; line: string; t: number; start: number; end: number; now: string; other: string[]; fix?: LineFix }

const MOST = 30
const HAN = '零〇一二两三四五六七八九十百千'
const UNIT = '(?:个?百分点|个?基点|个点|亿元?|万亿元?|万元?|千元|元|块钱?|美元|港币|倍|年|月份?|日|号|天|期|季度|%|％|bp\\b|BP\\b)'
const FIGURE = new RegExp(`(?<![A-Za-z\\d.])(?:第[${HAN}\\d]+[次期季届名批]|百分之[${HAN}\\d]+(?:[点.][${HAN}\\d]+)?|\\d[\\d,]*(?:\\.\\d+)?\\s?(?:[万亿]${UNIT}?|${UNIT})?|[${HAN}]+点[${HAN}]+(?:[万亿]${UNIT}?|${UNIT})?|[${HAN}]+(?:[万亿]${UNIT}?|${UNIT})|(?:A{2,3}|BBB|BB|CCC)[+-]?(?![A-Za-z]))`, 'g')
const ABROAD = new RegExp(`(?<![A-Za-z\\d.])(?:[\\d${HAN}][\\d${HAN}.,]*\\s?(?:[兆億万]+円?|円|パーセント|ポイント|年度?|月|日)|\\d+(?:[.,\\s]\\d+)*\\s?(?:[조억만]+\\s?원?|원|퍼센트|년|월|일|%|％|€|Prozent|Mio\\.?|Mrd\\.?|Millionen|Milliarden|Euro|pour cent|millions?|milliards?|euros?)?)`, 'g')
const PLAIN = /^(?:\d|[一二两三四五六七八九十]|百分之百|[一两三几](?:年|天|月|号|日|倍|期|季度|块|元)|第[一二三]名)$/

export function figures(text: string, lang?: string): [number, number][] {
  const out: [number, number][] = []
  for (const m of text.matchAll(foreign(lang) ? ABROAD : FIGURE)) {
    if (PLAIN.test(m[0])) continue
    const last = out.at(-1)
    if (last && last[1] === m.index) last[1] += m[0].length
    else out.push([m.index, m.index + m[0].length])
  }
  return out
}

const spot = (from: string, text: string): number => { const i = findWord(from, text); return i < 0 ? text.indexOf(from) : i }
const weight = (c: Check): number => (c.fix!.also === undefined ? 100 : 0) + Math.min(9, Math.max(c.now.length, ...c.other.map(o => o.length)))

export function doubtful(s: Session): Check[] {
  const out: Check[] = []
  const seen = new Set<string>()
  for (const l of s.lines) for (const fix of l.fixes ?? []) {
    if (!fix.ask) continue
    const [now, to] = fix.review ? [fix.from, fix.to] : core(fix.from, fix.to)
    if (!fix.review && seen.has(`${now}|${to}`)) continue
    seen.add(`${now}|${to}`)
    const { text } = apply(l.fixes, l.src)
    const start = spot(now, text)
    if (start >= 0) out.push({ key: `${l.id}|${fix.from}|${fix.to}`, line: l.id, t: l.t, start, end: start + now.length, now, other: [to, ...(fix.also ? [fix.also] : [])], fix })
  }
  return out
}

export const mostDoubtful = (s: Session): Check[] => {
  const best = new Set(doubtful(s).sort((a, b) => weight(b) - weight(a)).slice(0, MOST))
  const order = new Map(s.lines.map((l, i) => [l.id, i]))
  return [...best].sort((a, b) => order.get(a.line)! - order.get(b.line)! || a.start - b.start)
}

const near = (text: string, start: number, end: number): string => text.slice(Math.max(0, start - 6), end + 6)

export function unchecked(s: Session): Check[] {
  return s.lines.flatMap(l => {
    const { text } = apply(l.fixes, l.src)
    const said = l.fixes?.filter(f => (f.user && applied(f)) || f.ask).map(f => (f.ask ? f.from : f.to)) ?? []
    return figures(text, l.srcLang).flatMap(([start, end]): Check[] => {
      const now = text.slice(start, end)
      if (l.sure?.includes(near(text, start, end)) || said.some(x => { const at = text.indexOf(x); return at >= 0 && at < end && at + x.length > start })) return []
      return [{ key: `${l.id}|${start}|${now}`, line: l.id, t: l.t, start, end, now, other: [] }]
    })
  })
}

export const confirmed = (l: Line, c: Check): Line => ({ ...l, sure: [...l.sure ?? [], near(apply(l.fixes, l.src).text, c.start, c.end)] })

const BEFORE = 1.5
export function clip(l: Line, words: TimedWord[] | undefined, c: Check, text: string): [number, number] {
  if (!words?.length) return [Math.max(0, l.t - 0.3), l.t + Math.max(4, text.length * 0.3)]
  const first = words[0].start
  const last = words.at(-1)!.end
  const total = words.reduce((n, w) => n + w.text.length, 0)
  const at = (offset: number) => {
    let n = offset / Math.max(1, text.length) * total
    for (const w of words) { if (n <= w.text.length) return w.start + (w.end - w.start) * n / Math.max(1, w.text.length); n -= w.text.length }
    return last
  }
  return [Math.max(0, first - 0.3, at(c.start) - BEFORE), Math.min(last + 0.5, at(c.end) + BEFORE)]
}
