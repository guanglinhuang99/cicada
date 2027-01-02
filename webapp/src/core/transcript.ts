import type { Line } from './models.ts'
import { languageOf } from './languages.ts'

export interface Turn { name?: string; t?: number; text: string }
export interface Transcript { turns: Turn[]; timed: boolean; at?: Date }

const TIME = String.raw`(?:\d{1,2}:)?\d{1,2}:\d{2}(?:[.,]\d{1,3})?`
const DATE = String.raw`(?:\d{4}[-/年.]\d{1,2}[-/月.]\d{1,2}日?\s+)?`
const NAME = String.raw`[^\s:：，。！？；、,!?;()（）\[\]【】<>|#*][^:：，。！？；,!?;()（）\[\]【】<>|#*]{0,28}?`
const RANGE = String.raw`(?:\s*(?:-->|[-–—~～至])\s*${DATE}${TIME})?`
const FORMS = [
  new RegExp(String.raw`^(?<name>${NAME})\s*[（(\[【]\s*(?<time>${DATE}${TIME})${RANGE}\s*[）)\]】]\s*[:：]?\s*(?<text>.*)$`),
  new RegExp(String.raw`^[（(\[【]?\s*(?<time>${DATE}${TIME})${RANGE}\s*[）)\]】]\s*(?<name>${NAME})\s*(?:[:：]\s*(?<text>.*))?$`),
  new RegExp(String.raw`^(?<time>${DATE}${TIME})${RANGE}\s+(?<name>${NAME})\s*(?:[:：]\s*(?<text>.*))?$`),
  new RegExp(String.raw`^(?<name>${NAME})\s*[:：]?\s+(?<time>${DATE}${TIME})${RANGE}\s*[:：]?(?:\s+(?<text>.*))?$`),
]
const ALONE = new RegExp(String.raw`^[（(\[【]?\s*(?<time>${DATE}${TIME})${RANGE}\s*[）)\]】]?$`)
const PLAIN = new RegExp(String.raw`^(?<name>${NAME})\s*[:：]\s*(?<text>.*)$`)
const FIELD = /^(?:时间|日期|地点|主题|标题|会议.*|参会.*|与会.*|出席.*|列席.*|缺席.*|主持.?|记录.?|议程|议题.*|摘要|总结|结论|待办.*|行动.*|备注|附件|关键词|背景|目的|目标|说明|注|链接|电话|邮箱|负责人|截止.*|发件人|收件人|抄送|组织者|必需|可选|https?|to|cc|from|subject|date|time|location|agenda|attendees|summary|notes?|action items?|第.*)$/i
const NOBODY = /^(?:未识别.*|未知.*|其他|对方|现场|unknown(?: speaker)?|unidentified)$/i
const NUMBERED = /^(?:说话人|发言人|讲话人|讲者|参会人|嘉宾|用户|speaker|spk|participant)[\s_-]*(?:\d+|[A-Z]|[一二三四五六七八九十]+)?$/i

const bare = (l: string): string => l.replace(/^\s*(?:#{1,6}\s+|>\s*)/, '').replace(/\*\*|__/g, '').replace(/[\u200b\ufeff]/g, '').replace(/\s+/g, ' ').trim()

function seconds(time: string): number {
  const clock = time.replace(',', '.').split(/\s+/).at(-1)!
  return clock.split(':').reduce((n, x) => n * 60 + Number(x), 0)
}

function dateIn(text: string): Date | undefined {
  const m = /(20\d{2})\s?[-/年._]?\s?(\d{1,2})\s?[-/月._]?\s?(\d{1,2})(?:\s?日)?(?:[\s_T(（周星期一二三四五六日天)）-]{0,8}(\d{1,2})[:：时点_-]?(\d{2}))?/.exec(text)
  if (!m) return undefined
  const [y, mo, d, h, mi] = m.slice(1).map(x => Number(x ?? 0))
  const at = new Date(y, mo - 1, d, h < 24 ? h : 0, mi < 60 ? mi : 0)
  return mo >= 1 && mo <= 12 && d >= 1 && at.getDate() === d && at.getTime() < Date.now() + 864e5 ? at : undefined
}

function captions(lines: string[]): Turn[] {
  const out: Turn[] = []
  const cue = new RegExp(String.raw`^(${TIME})\s*-->\s*${TIME}`)
  let on = false
  lines.forEach((l, i) => {
    const m = cue.exec(l)
    if (m) { out.push({ t: seconds(m[1]), text: '' }); on = true; return }
    if (!l) { on = false; return }
    if (!on || !out.length || (/^\d+$/.test(l) && cue.test(lines[i + 1] ?? ''))) return
    const turn = out.at(-1)!
    const who = turn.text ? null : /^<v(?:\.[^ >]*)? ([^>]+)>(.*)$/.exec(l) ?? /^\[([^\]]{1,24})\]\s*(.*)$/.exec(l) ?? PLAIN.exec(l)
    if (who && !FIELD.test(who[1].trim())) turn.name = who[1].trim()
    const text = (who && turn.name ? who[2] : l).replace(/<[^>]+>/g, '').trim()
    turn.text += (turn.text && text ? ' ' : '') + text
  })
  return out.filter(t => t.text)
}

function spoken(lines: string[]): { turns: Turn[]; first: number } {
  const turns: Turn[] = []
  let first = -1
  lines.forEach((l, i) => {
    if (!l) return
    const m = FORMS.map(f => f.exec(l)?.groups).find(g => g && !FIELD.test(g.name.trim()) && /\p{L}/u.test(g.name)) ?? ALONE.exec(l)?.groups
    if (m) { if (first < 0) first = i; turns.push({ name: m.name?.trim(), t: seconds(m.time), text: m.text?.trim() ?? '' }) } else if (turns.length) { const t = turns.at(-1)!; t.text += (t.text ? '\n' : '') + l }
  })
  return { turns: turns.filter(t => t.text), first }
}

function untimed(lines: string[]): { turns: Turn[]; first: number } {
  const turns: Turn[] = []
  let first = -1
  lines.forEach((l, i) => {
    if (!l) return
    const m = PLAIN.exec(l)?.groups
    if (m && !FIELD.test(m.name.trim()) && /\p{L}/u.test(m.name)) { if (first < 0) first = i; turns.push({ name: m.name.trim(), text: m.text.trim() }) } else if (turns.length) { const t = turns.at(-1)!; t.text += (t.text ? '\n' : '') + l }
  })
  return { turns: turns.filter(t => t.text), first }
}

const repeated = (turns: Turn[]): boolean => new Set(turns.map(t => t.name)).size <= turns.length * 0.67
const shape = (raw: string): string[] => raw.replace(/\r\n?/g, '\n').split('\n').map(bare)

export function readTranscript(raw: string, fileName = ''): Transcript | undefined {
  const lines = shape(raw)
  const named = dateIn(fileName)
  const subs = captions(lines)
  if (subs.length >= 2) return { turns: subs, timed: true, at: named }
  const { turns, first } = spoken(lines)
  const words = turns.reduce((n, t) => n + t.text.length, 0)
  if (turns.length >= 3 && repeated(turns) && words >= turns.length * 4) {
    const at = named ?? dateIn(lines.slice(0, first + 1).join('\n'))
    const zero = turns[0].t! > 1800 ? turns[0].t! : 0
    let last = 0
    for (const t of turns) { last = Math.max(last, t.t! - zero); t.t = last }
    if (zero && at && !at.getHours() && !at.getMinutes()) at.setSeconds(zero)
    return { turns, timed: true, at }
  }
  const plain = untimed(lines)
  const counts = new Map<string, number>()
  for (const t of plain.turns) counts.set(t.name!, (counts.get(t.name!) ?? 0) + 1)
  const body = lines.slice(plain.first).filter(Boolean).length
  if (plain.turns.length >= 6 && [...counts.values()].filter(n => n > 1).length >= 2 && repeated(plain.turns) && plain.turns.length >= body * 0.4) return { turns: plain.turns, timed: false, at: named ?? dateIn(lines.slice(0, plain.first).join('\n')) }
  return undefined
}

const PACE = 0.22
const PIECE = 90

function pieces(text: string): string[] {
  const out: string[] = []
  for (const row of text.split('\n')) {
    let now = ''
    for (const s of row.match(/[^。！？!?；;]+[。！？!?；;]*["”』」]?|[。！？!?；;]+/g) ?? []) {
      if (now && now.length + s.length > PIECE) { out.push(now.trim()); now = '' }
      now += s
    }
    if (now.trim()) out.push(now.trim())
  }
  return out
}

export function linesOf(t: Transcript, id: () => string): { lines: Line[]; names: Record<number, string>; seconds: number } {
  const voices = new Map<string, number>()
  const names: Record<number, string> = {}
  const lines: Line[] = []
  let now = 0
  t.turns.forEach((turn, i) => {
    const start = turn.t ?? now
    const all = pieces(turn.text)
    const total = all.reduce((n, x) => n + x.length, 0)
    const next = t.turns[i + 1]?.t
    const span = Math.min(total * PACE + 0.5, next !== undefined && next > start ? next - start : Infinity)
    const me = turn.name === '我'
    let voice: number | undefined
    if (turn.name && !me && !NOBODY.test(turn.name)) {
      voice = voices.get(turn.name) ?? voices.size
      if (!voices.has(turn.name)) { voices.set(turn.name, voice); if (!NUMBERED.test(turn.name)) names[voice] = turn.name }
    }
    let said = 0
    for (const text of all) {
      lines.push({ id: id(), t: Math.round((start + span * said / Math.max(1, total)) * 100) / 100, speaker: me ? 'me' : 'them', src: text, srcLang: languageOf(text), dstLang: 'zh-CN', voice, via: me ? undefined : 'room' })
      said += text.length
    }
    now = start + span
  })
  return { lines, names, seconds: now }
}
