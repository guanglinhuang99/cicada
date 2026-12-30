export const isHan = (c: string): boolean => /\p{Script=Han}/u.test(c)
export const isCjk = (c: string): boolean => /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u.test(c)
export const allHan = (s: string): boolean => s.length > 0 && [...s].every(isHan)

function count(text: string): [number, number] {
  let letters = 0
  let cjk = 0
  for (const c of text) {
    if (/\p{L}/u.test(c)) letters++
    if (isCjk(c)) cjk++
  }
  return [letters, cjk]
}

export function inScript(text: string, target: string): boolean {
  const [letters, cjk] = count(text)
  if (!letters) return true
  return /^zh/.test(target) ? cjk > 0 : cjk * 2 <= letters
}

export function writtenIn(text: string, language: string): boolean {
  const [letters, cjk] = count(text)
  if (!letters) return true
  return /Chinese/.test(language) ? cjk * 5 >= letters : cjk * 2 < letters
}

export function lineLang(text: string): string {
  const [letters, cjk] = count(text)
  if (letters && cjk * 5 < letters) return 'en'
  return 'zh-CN'
}

export const ENGLISH_NAMES: Record<string, string> = { 'zh-CN': 'Simplified Chinese', 'zh-Hans': 'Simplified Chinese', en: 'English' }
export const englishName = (code: string): string => ENGLISH_NAMES[code] ?? code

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

export function joinWords(parts: string[]): string {
  let out = ''
  for (const p of parts) {
    const t = p.trim()
    if (!t) continue
    const last = out.at(-1)
    const tight = !last || isCjk(last) || /[。！？，、；：”）（“《]/.test(last)
    out += (tight || /^[\s,.!?;:%。！？，、；：）”》]/.test(t) || (isCjk(t[0]) && isCjk(last)) ? '' : ' ') + t
  }
  return out
}

const DIGITS = '零一二三四五六七八九'
export function numeral(n: number, chinese: boolean): string {
  if (!chinese || n < 1 || n > 99) return String(n)
  const [tens, ones] = [Math.floor(n / 10), n % 10]
  return `${tens > 1 ? DIGITS[tens] : ''}${tens ? '十' : ''}${ones ? DIGITS[ones] : ''}`
}
