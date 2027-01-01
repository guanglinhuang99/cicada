import { tally } from './languages.ts'

export const isHan = (c: string): boolean => /\p{Script=Han}/u.test(c)
export const isCjk = (c: string): boolean => /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u.test(c)
export const allHan = (s: string): boolean => s.length > 0 && [...s].every(isHan)

export function inScript(text: string, target: string): boolean {
  const { letters, han, kana, hangul } = tally(text)
  if (!letters) return true
  if (/^zh/.test(target)) return han > 0 && (kana + hangul) * 3 <= letters
  if (/^ja/.test(target)) return han + kana > 0 && hangul * 2 <= letters
  if (/^ko/.test(target)) return hangul > 0
  return (han + kana + hangul) * 2 <= letters
}

export function writtenIn(text: string, language: string): boolean {
  const { letters, han, kana, hangul } = tally(text)
  if (!letters) return true
  return /Chinese/.test(language) ? han * 5 >= letters && (kana + hangul) * 3 <= letters : (han + kana + hangul) * 2 < letters
}

export function units(text: string): string[] {
  const out: string[] = []
  let word = ''
  const flush = () => { if (word) out.push(word); word = '' }
  for (const c of text.toLowerCase()) {
    if (isCjk(c)) { flush(); out.push(c) } else if (/[\p{L}\p{N}]/u.test(c)) word += c
    else flush()
  }
  flush()
  return out
}

export function substantive(text: string): boolean {
  if (text.split(/\s+/).filter(w => /\p{L}/u.test(w)).length >= 3) return true
  return [...text].filter(isCjk).length >= 4
}

// 韩文按空格分词，不能像中文、日文那样连着写
const solid = (c: string): boolean => isCjk(c) && !/\p{Script=Hangul}/u.test(c)

export function joinWords(parts: string[]): string {
  let out = ''
  for (const p of parts) {
    const t = p.trim()
    if (!t) continue
    const last = out.at(-1)
    const tight = !last || solid(last) || /[。！？，、；：”）（“《]/.test(last)
    out += (tight || /^[\s,.!?;:%。！？，、；：）”》]/.test(t) || (solid(t[0]) && solid(last)) ? '' : ' ') + t
  }
  return out
}

const DIGITS = '零一二三四五六七八九'
export function numeral(n: number, chinese: boolean): string {
  if (!chinese || n < 1 || n > 99) return String(n)
  const [tens, ones] = [Math.floor(n / 10), n % 10]
  return `${tens > 1 ? DIGITS[tens] : ''}${tens ? '十' : ''}${ones ? DIGITS[ones] : ''}`
}
