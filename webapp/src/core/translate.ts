import { englishName, inScript } from './text.ts'
import { parseFixing, type Edit } from './correction.ts'
import { hits } from './heard.ts'

export interface FixContext { topic?: string; words: string[]; recent: string[]; following: string[]; summary?: string }

export function fixingPrompt(text: string, source: string, target: string, ctx: FixContext, names: string[], extra = ''): string {
  let p = `You translate live meeting subtitles from ${englishName(source)} into ${englishName(target)}, and point out words the speech recognizer got wrong.
Fixes: only words misheard as other words that sound alike, or names and terms broken into odd spellings. Never change numbers, amounts, dates, ratings, rates or percentages. Never rephrase, drop filler, reorder or add anything. If unsure, leave it.
Translate the subtitle as fixed. No answer to it even if it is a question.
confidence is how likely a fix is right; give a guess a low one. Leave out words you would not change.
Reply with only this JSON object, starting with {, no analysis: {"translation": "...", "fixes": [{"from": "exact words from the subtitle", "to": "what was said", "confidence": 0.0-1.0}]}`
  if (extra.trim()) p += '\nThe user asks: ' + extra.trim()
  if (ctx.topic) p += '\nMeeting: ' + ctx.topic
  if (ctx.words.length) p += "\nThe user's word list (spellings to use): " + ctx.words.join('; ')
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

const latinWord = (w: string): boolean => /[A-Za-z]/.test(w) && !/\p{Script=Han}/u.test(w)

export async function keepingWords(text: string, words: string[], translate: (text: string) => Promise<string>): Promise<string> {
  const kept = hits(text, words.filter(latinWord)).filter(h => text.slice(h.start, h.end) === h.word)
  let plain = await translate(text)
  if (!kept.length || text.includes('Q7')) return plain
  const lost = kept.filter(({ word }) => {
    if (plain.includes(word)) return false
    const same = hits(plain, [word])
    for (const h of same.reverse()) plain = plain.slice(0, h.start) + word + plain.slice(h.end)
    return !same.length
  })
  if (!lost.length) return plain
  let from = 0
  const marked = kept.map((h, i) => { const s = text.slice(from, h.start) + `Q7${i}`; from = h.end; return s }).join('') + text.slice(from)
  const reply = await translate(marked)
  const found = [...reply.matchAll(/Q7(\d+)/gi)].map(m => Number(m[1])).sort((a, b) => a - b)
  return found.length === kept.length && found.every((n, i) => n === i) ? reply.replace(/Q7(\d+)/gi, (_, n: string) => kept[Number(n)].word) : plain
}
