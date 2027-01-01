import { isEcho, type Heard } from './echo.ts'
import type { Line } from './models.ts'

export type Way = 'out' | 'in'
export interface Ways { out: boolean; in: boolean }

const FILLER = /^(?:嗯|啊|呃|额|哦|噢|唔|um+|uh+|hmm+|mm+|[\s\p{P}])+$/iu

export const hearable = (text: string): boolean => /[\p{L}\p{N}]/u.test(text) && !FILLER.test(text)

// 只译中文和英文：我说的中文念给对方听，对方说的英文念给我听
export function wayOf(l: Line, on: Ways): Way | undefined {
  if (!hearable(l.src)) return undefined
  if (l.speaker === 'me') return on.out && l.srcLang.startsWith('zh') ? 'out' : undefined
  return on.in && l.srcLang.startsWith('en') ? 'in' : undefined
}

export function interpretPrompt(way: Way, before: Line[], terms: string[], count = 1): string {
  const to = way === 'out' ? 'English' : 'Simplified Chinese'
  let p = `You interpret a live business meeting. Put what the speaker just said into natural spoken ${to}, ready to be read aloud.
Keep every figure, name, date, condition and negation. Add nothing, explain nothing, and never answer a question: interpret it. Be brief, as interpreters are. Drop only fillers and false starts. If it is part of a sentence, interpret just that part.
Reply with the ${to} only.`
  if (count > 1) p += `\nThere are ${count} numbered lines, said one after another. Make them one flowing passage, and reply with the same ${count} numbered lines.`
  if (terms.length) p += '\nTranslate these terms exactly so: ' + terms.join('; ')
  if (before.length) p += '\nSaid just before (already interpreted):\n' + before.map(l => `${l.src}${l.dst ? ` => ${l.dst}` : ''}`).join('\n')
  return p
}

export const numbered = (texts: string[]): string => (texts.length > 1 ? texts.map((t, i) => `${i + 1}. ${t}`).join('\n') : texts[0])

const clean = (text: string): string => text.replace(/[*_#`]/g, '').replace(/\s*\n+\s*/g, ' ').trim()

// 行数对不上时整段放在第一句，念的内容不少
export function spokenLines(reply: string, count: number): string[] {
  if (count === 1) return [clean(reply)]
  const rows = reply.split('\n').map(clean).filter(Boolean)
  const bare = rows.map(r => r.replace(/^\d+[.)、]\s*/, ''))
  return rows.length === count && rows.every((r, i) => r.startsWith(`${i + 1}`)) ? bare : [bare.join(' ')]
}

const SLACK = 1
const PLAYING = 0.3

// 念出去的声音会被“整个系统的声音”或麦克风录回来，这些不是谁说的话。
// 人名和数字常被听走样，整段都落在念的时候就只要求部分相同；念完以后对方复述或追问的要留下
export class Spoken {
  private list: (Heard & { id: string })[] = []
  began(id: string, text: string, t: number): void { this.list = [...this.list.slice(-19), { id, text, start: t, end: Infinity }] }
  ended(id: string, t: number): void { for (const x of this.list) if (x.id === id) x.end = t }
  echo(p: Heard): boolean {
    const near = this.list.filter(x => x.end + SLACK > p.start && x.start - SLACK < p.end)
    if (!near.length || p.start > Math.max(...near.map(x => x.end))) return false
    const inside = p.start >= Math.min(...near.map(x => x.start)) - SLACK && p.end <= Math.max(...near.map(x => x.end)) + SLACK
    return isEcho(p, near, inside ? PLAYING : undefined)
  }
}
