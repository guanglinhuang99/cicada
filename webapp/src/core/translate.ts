import { inScript } from './text.ts'
import { englishName } from './languages.ts'
import { parseFixing, type Edit } from './correction.ts'
import { hits } from './heard.ts'

export interface FixContext { topic?: string; words: string[]; terms?: string[]; recent: string[]; following: string[]; summary?: string }

export function fixingPrompt(text: string, source: string, target: string, ctx: FixContext, names: string[], extra = ''): string {
  let p = `You translate live meeting subtitles from ${englishName(source)} into ${englishName(target)}, and point out words the speech recognizer got wrong.
Fixes: only words misheard as other words that sound alike, or names and terms broken into odd spellings. Never change numbers, amounts, dates, ratings, rates or percentages. Never rephrase, drop filler, reorder or add anything. If unsure, leave it.
Translate the subtitle as fixed. No answer to it even if it is a question.
confidence is how likely a fix is right; give a guess a low one. Leave out words you would not change.
Reply with only this JSON object, starting with {, no analysis: {"translation": "...", "fixes": [{"from": "exact words from the subtitle", "to": "what was said", "confidence": 0.0-1.0}]}`
  if (extra.trim()) p += '\nThe user asks: ' + extra.trim()
  if (ctx.topic) p += '\nMeeting: ' + ctx.topic
  if (ctx.words.length) p += "\nThe user's word list (spellings to use): " + ctx.words.join('; ')
  if (ctx.terms?.length) p += '\nTranslate these terms exactly so: ' + ctx.terms.join('; ')
  if (names.length) p += '\nNames the notes guessed (not confirmed): ' + names.join('; ')
  if (ctx.summary) p += '\nThe meeting so far: ' + ctx.summary
  if (ctx.recent.length) p += '\nLines just before:\n' + ctx.recent.join('\n')
  if (ctx.following.length) p += '\nLines just after:\n' + ctx.following.join('\n')
  return p + '\nSubtitle: ' + text
}

export const FIXING_INSTRUCTION = 'Translate the subtitle and list the fixes, as JSON.'

export function readTranslation(reply: string, text: string, target: string): { translation?: string; edits: Edit[] } {
  const r = parseFixing(reply, text)
  if (r) return { translation: r.translation && inScript(r.translation, target) ? r.translation : undefined, edits: r.edits }
  const plain = reply.trim().replace(/^translation:/i, '').trim()
  return { translation: plain && !plain.startsWith('{') && plain.length < text.length * 8 + 40 && inScript(plain, target) ? plain : undefined, edits: [] }
}

export const sameLanguage = (a: string, b: string): boolean => {
  const base = (x: string) => x.split('-')[0]
  return base(a) === base(b)
}

const HAN = /\p{Script=Han}/u
const latinWord = (w: string): boolean => /[A-Za-z]/.test(w) && !HAN.test(w)
export interface Pair { word: string; english?: string }
interface Kept { start: number; end: number; word: string; to: string }

// 英文里的单个普通词（basis、limit）多半不是术语，只认词组和缩写
const distinct = (english: string): boolean => /[ -]|[A-Z].*[A-Z]/.test(english)

export function keptWords(text: string, pairs: Pair[], target: string): Kept[] {
  const to = new Map<string, string>()
  for (const { word } of pairs) if (latinWord(word)) to.set(word, word)
  const toEnglish = target.startsWith('en')
  for (const { word, english } of pairs) {
    if (!english || !HAN.test(word)) continue
    if (toEnglish) { to.set(word, english); continue }
    if (!target.startsWith('zh') || !distinct(english)) continue
    for (const form of english.endsWith('s') ? [english] : [english, english + 's']) if ((to.get(form)?.length ?? 0) < word.length || to.get(form) === form) to.set(form, word)
  }
  return hits(text, [...to.keys()]).filter(h => /[ -]|\p{Script=Han}/u.test(h.word) || text.slice(h.start, h.end) === h.word).map(h => ({ ...h, to: to.get(h.word)! }))
}

// Edge 的英文译文里会混进全角标点，还会把逗号、问号写成部首字符 ⼌ ⼟；中文译文里会用半角标点
const WIDE: Record<string, string> = { '，': ',', '、': ',', '⼌': ',', '？': '?', '⼟': '?', '！': '!', '。': '.', '；': ';', '：': ':' }
const HALF: Record<string, string> = { ',': '，', '?': '？', '!': '！', ';': '；', ':': '：' }

const PLAIN_START = /^\p{Ll}(?=\p{Ll}*(?![\p{L}\d]))/u

function tidy(text: string, target: string): string {
  if (!/^(en|zh)/.test(target)) return text.trim()
  if (!target.startsWith('en')) return text.replace(/(?<=\p{Script=Han}) *([,?!;:])(?=\s*(?:\p{Script=Han}|$)) */gu, (_, c: string) => HALF[c]).replace(/(?<=\p{Script=Han}) +(?=\p{Script=Han})| +(?=[，。；：？！、])/gu, '')
  return text.replace(/ *([，、⼌？⼟！。；：]) */g, (_, c: string) => `${WIDE[c]} `).replace(/ +(?=[,.;:?!])/g, '').trim().replace(PLAIN_START, c => c.toUpperCase())
}

function respell(text: string, to: string): string {
  for (const h of hits(text, [to]).reverse()) {
    const opens = /[.?!]\s+$/.test(text.slice(0, h.start)) && /\p{Lu}/u.test(text[h.start])
    text = text.slice(0, h.start) + (opens ? to.replace(PLAIN_START, c => c.toUpperCase()) : to) + text.slice(h.end)
  }
  return text
}

export async function keepingWords(text: string, pairs: Pair[], target: string, translate: (text: string) => Promise<string>): Promise<string> {
  const kept = keptWords(text, pairs, target)
  let plain = await translate(text)
  for (const { word, to } of kept) if (word === to) plain = respell(plain, to)
  const has = (reply: string, to: string) => reply.includes(to) || hits(reply, [to]).length > 0
  if (text.includes('Q7') || kept.every(({ to }) => has(plain, to))) return tidy(plain, target)

  const swapped = (put: (i: number) => string) => {
    let from = 0
    return kept.map((h, i) => { const s = `${text.slice(from, h.start).trimEnd()} ${put(i)} `; from = h.end + (text[h.end] === ' ' ? 1 : 0); return s }).join('').trimStart() + text.slice(from)
  }
  const inPlace = async () => {
    const reply = await translate(swapped(i => kept[i].to))
    return kept.every(({ to }) => has(reply, to)) ? kept.reduce((r, { to }) => respell(r, to), reply) : undefined
  }
  const byMark = async () => {
    const reply = await translate(swapped(i => `Q7${i}`))
    const found = [...reply.matchAll(/Q7(\d+)/gi)].map(m => Number(m[1])).sort((a, b) => a - b)
    if (found.length !== kept.length || !found.every((n, i) => n === i)) return undefined
    return reply.replace(/(?<=[A-Za-z0-9])(?=Q7\d)/gi, ' ').replace(/(Q7\d+)(?=[A-Za-z])/gi, '$1 ').replace(/Q7(\d+)/gi, (_, n: string) => kept[Number(n)].to)
  }
  // 中文句子里夹英文术语，浏览器译得通顺；英文句子里夹中文，Chrome 会译乱，所以先用记号
  const [first, second] = target.startsWith('en') ? [inPlace, byMark] : [byMark, inPlace]
  return tidy(await first() ?? await second() ?? plain, target)
}
