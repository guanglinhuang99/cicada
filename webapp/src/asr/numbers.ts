import type { Word } from './types.ts'

const DIGIT: Record<string, number> = { 零: 0, 〇: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 }
const UNIT: Record<string, number> = { 十: 10, 百: 100, 千: 1000 }
const D = '[零〇一二两三四五六七八九]'
const SMALL = `(?:${D}千零?)?(?:${D}百零?)?(?:${D}?十)?${D}?`
const PERCENT = new RegExp(`^(负?)百分之(${SMALL})(?:点(${D}+))?$`)
const DECIMAL = new RegExp(`^(${SMALL})点(${D}+)$`)
const WHOLE = new RegExp(`^(${SMALL})$`)
const RUN = /^[零〇一二三四五六七八九]{3,}$/
const CHAR = /^[零〇一二两三四五六七八九十百千点负分之]$/
const VAGUE = /[几数多上成]/

function value(s: string): number | undefined {
  if (!s) return undefined
  let total = 0
  let digit = -1
  let last = Infinity
  let zero = false
  for (const c of s) {
    if (c in UNIT) {
      if (UNIT[c] >= last) return undefined
      total += (digit < 0 ? 1 : digit) * UNIT[c]
      last = UNIT[c]
      digit = -1
      zero = false
    } else {
      if (digit > 0) return undefined
      digit = DIGIT[c]
      if (digit === 0) zero = true
    }
  }
  if (digit > 0 && last > 10 && last !== Infinity && !zero) return undefined
  return total + Math.max(0, digit)
}

const digits = (s: string): string => [...s].map(c => DIGIT[c]).join('')

function written(s: string, before: string, after: string): string | undefined {
  let m = PERCENT.exec(s)
  if (m) { const v = value(m[2]); return v === undefined ? undefined : `${m[1] ? '-' : ''}${v}${m[3] ? `.${digits(m[3])}` : ''}%` }
  if (VAGUE.test(before) || VAGUE.test(after)) return undefined
  m = DECIMAL.exec(s)
  if (m && m[1] && !/[分刻钟半]/.test(after)) { const v = value(m[1]); return v === undefined ? undefined : `${v}.${digits(m[2])}` }
  if (RUN.test(s)) return digits(s)
  m = WHOLE.exec(s)
  if (!m || s.length < 2) return undefined
  const v = value(s)
  return v !== undefined && v >= 10 ? String(v) : undefined
}

export function numbers(ws: Word[]): Word[] {
  const out: Word[] = []
  for (let i = 0; i < ws.length;) {
    let k = i
    let text = ''
    while (k < ws.length) {
      const [, body, mark] = /^(.*?)([\p{P}\p{S}]*)$/u.exec(ws[k].text)!
      if (!CHAR.test(body)) break
      text += body
      k++
      if (mark) break
    }
    const w = k > i + 1 ? written(text, ws[i - 1]?.text.at(-1) ?? '', ws[k]?.text[0] ?? '') : undefined
    if (w === undefined) { out.push(...ws.slice(i, Math.max(k, i + 1))); i = Math.max(k, i + 1); continue }
    out.push({ text: w + /[\p{P}\p{S}]*$/u.exec(ws[k - 1].text)![0], start: ws[i].start, end: ws[k - 1].end })
    i = k
  }
  return out
}
