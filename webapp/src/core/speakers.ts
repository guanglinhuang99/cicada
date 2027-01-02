import { clock, type Line, type Notes, type NoteTerm, type Session, type VoiceGuess } from './models.ts'
import { objs, parseObject, str } from './json.ts'
import { shown } from './correction.ts'
import { substantive } from './text.ts'

export function voiceNumbers(lines: Line[], min = 1): Map<number, number> {
  const count = new Map<number, number>()
  const order: number[] = []
  for (const l of lines) {
    if (l.speaker !== 'them' || l.voice === undefined || !substantive(l.src)) continue
    const n = (count.get(l.voice) ?? 0) + 1
    count.set(l.voice, n)
    if (n === min) order.push(l.voice)
  }
  return new Map(order.map((v, i) => [v, i + 1]))
}

export const numbersOf = (s: Session): Map<number, number> => voiceNumbers(s.lines, s.endedAt || s.sourceFile ? 1 : 2)

export function names(s: Session, numbers = numbersOf(s)): Map<number, string> {
  const out = new Map<number, string>()
  for (const [v, n] of numbers) {
    const mine = s.voiceNames?.[v]
    const name = mine ?? s.voiceProfiles?.[v]?.name ?? s.voiceGuesses?.[v]?.name
    if (name) out.set(n, name)
  }
  return out
}

export const label = (n: number, shownNames: Map<number, string>): string => shownNames.get(n) ?? `说话人 ${n}`

export interface Labels { numbers: Map<number, number>; names: Map<number, string>; name: (l: Line) => string; number: (l: Line) => number | undefined; any: boolean }

export function labels(s: Session): Labels {
  const numbers = numbersOf(s)
  const ns = names(s, numbers)
  const number = (l: Line) => (l.speaker === 'them' && l.voice !== undefined ? numbers.get(l.voice) : undefined)
  const name = (l: Line) => {
    if (l.speaker === 'me') return s.voiceNames?.me || '我'
    const n = number(l)
    return n ? label(n, ns) : numbers.size ? '未识别' : s.room ? '现场' : '对方'
  }
  return { numbers, names: ns, name, number, any: numbers.size > 0 }
}

export function renamer(shownNames: Map<number, string>): (t: string) => string {
  return t => (shownNames.size ? t.replace(/(?:说话人|Speaker) ?(\d+)/g, (m, n: string) => shownNames.get(Number(n)) ?? m) : t)
}

export function renamedIn(before: Session, after: Session): Map<string, string> {
  const [a, b] = [labels(before), labels(after)]
  const out = new Map<string, string>()
  for (const [v, n] of a.numbers) {
    const [was, now] = [a.names.get(n), b.names.get(b.numbers.get(v) ?? 0)]
    if (was && now && was.length > 1) out.set(was, now)
  }
  return new Map([...out].filter(([was, now]) => was !== now))
}

export const tag = (n: number): string => `说话人${n}`
export const tagged = (l: Line, who: Labels): string => { const n = who.number(l); return n ? tag(n) : who.name(l) }

export function known(who: Labels): string {
  const list = [...who.names]
  if (!list.length) return ''
  const [n, name] = list[0]
  return `Who they are, as far as is known: ${list.map(([k, v]) => `${tag(k)} = ${v}`).join('; ')}. Always write the label, never the name, for what these people said, think or took on (${tag(n)}, not ${name}): the app shows the name in its place, and the name may still be corrected.`
}

export const voicesOf = (s: Session): number[] => [...numbersOf(s).keys()]

export function namesFor(s: Session, voices?: number[]): Map<number, string> {
  const who = labels(s)
  if (!voices) return who.names
  return new Map(voices.flatMap((v, i): [number, string][] => {
    const n = who.numbers.get(v)
    if (!n) return [[i + 1, '未识别']]
    const name = who.names.get(n) ?? (n === i + 1 ? undefined : tag(n))
    return name ? [[i + 1, name]] : []
  }))
}

function traced(voices: number[], before: Line[], after: Line[]): number[] {
  const now = new Map(after.map(l => [l.id, l.voice]))
  return voices.map(v => {
    const votes = new Map<number, number>()
    for (const l of before) { const to = l.voice === v ? now.get(l.id) : undefined; if (to !== undefined) votes.set(to, (votes.get(to) ?? 0) + 1) }
    return [...votes].sort((a, b) => b[1] - a[1])[0]?.[0] ?? v
  })
}

export function keepVoices(before: Session, after: Session): Session {
  const moved = (voices = voicesOf(before)) => (voices.length ? traced(voices, before.lines, after.lines) : undefined)
  const follow = after.web?.follow
  return { ...after, notes: after.notes && { ...after.notes, voices: moved(after.notes.voices) }, web: follow ? { ...after.web, follow: { ...follow, voices: moved(follow.voices) } } : after.web }
}

export function retag(raw: string, text: string, shownNames: Map<number, string>): string {
  const used = [...raw.matchAll(/说话人 ?(\d+)/g)].flatMap(([label, n]): [string, string][] => { const name = shownNames.get(Number(n)); return name && name.length > 1 ? [[name, label]] : [] }).sort((a, b) => b[0].length - a[0].length)
  return used.reduce((t, [name, label]) => t.replaceAll(name, label), text)
}

export function namedNotes(notes: Notes, shownNames: Map<number, string>): Notes {
  if (!shownNames.size) return notes
  const swap = renamer(shownNames)
  const walk = (v: unknown): unknown => (typeof v === 'string' ? swap(v) : Array.isArray(v) ? v.map(walk) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x)])) : v)
  return walk(notes) as Notes
}

const ROLES = ['首席', '执行官', '主席', '总裁', '董事', '经理', '创始人', '记者', '主持', '研究员', '分析师', '教授', '老师', '教师', '官员', '部长', '议员', '候选人', '嘉宾', '发言人', 'ceo', 'cfo', 'cto', 'host', 'analyst', 'reporter', 'founder']
const people = (terms: NoteTerm[]): string[] => terms.filter(t => ROLES.some(r => t.note.toLowerCase().includes(r))).map(t => t.name)

export function suggestions(s: Session, voice: number): string[] {
  const { numbers, names: ns } = labels(s)
  const n = numbers.get(voice)
  const taken = new Set([...ns].filter(([k]) => k !== n).map(([, v]) => v))
  const attendees = (s.web?.context?.attendees ?? '').split(/[\s、,，;；]+/).filter(Boolean)
  const mine = n ? ns.get(n) : undefined
  const all = [mine, s.voiceGuesses?.[voice]?.name, ...attendees, ...people(s.notes?.terms ?? [])].filter((x): x is string => !!x && !taken.has(x))
  return [...new Set(all)].slice(0, 8)
}

export const NAMING = `Who are the people labelled 说话人N? Name one only when the transcript makes it clear: they introduce themselves on a line labelled with their own 说话人N; someone addresses them by name just before or after they speak ("Thanks, George" right after 说话人1's answer: 说话人1 is George); or others name them as they speak. Greeting someone else at the start of their own turn ("Hi Sarah, I'm Tom" or "大家好，肖老师好，我是左屏") names the person greeted, not the speaker (the speaker is Tom / 左屏). Never invent or extrapolate a nickname from a common word (e.g. "庞杂" is an adjective, not a name "庞哥"). If two different people introduce themselves on lines with the same 说话人N, leave that 说话人N out. A name on a 对方 line, or far from any line of 说话人N (an advert, a clip, people introducing themselves on another show), is not theirs. Speech recognition writes names by ear and often misspells them: for a public figure (an official, an executive, a presenter) recognisable from the name and what is said, write the name as the news spells it ("Jensen Hwang" → "Jensen Huang"); otherwise as written. Leave out anyone you are unsure of. Reply as JSON: {"speakers": [{"speaker": 2, "name": "George", "evidence": "L12"}]}, the evidence being the line with the name; an empty list if none. Check each name's spelling before replying.`

const REACH = 2
const HEAD_CHARS = 4500
const TAIL_CHARS = 9000
const LINE_HEAD = 20
function fitting(lines: Line[], chars: number): number {
  let n = 0
  for (const l of lines) { chars -= shown(l).length + LINE_HEAD; if (chars < 0) break; n++ }
  return n
}
function sample(lines: Line[]): Line[] {
  if (fitting(lines, HEAD_CHARS + TAIL_CHARS) === lines.length) return lines
  const tail = fitting([...lines].reverse(), TAIL_CHARS)
  return [...lines.slice(0, fitting(lines, HEAD_CHARS)), ...lines.slice(lines.length - tail)]
}

export function namingContent(s: Session): string | undefined {
  const { numbers, number } = labels(s)
  if (!numbers.size) return undefined
  const head = 'Meeting transcript. Speakers: 你 = the user; 说话人N = one person on the other side, told apart by voice; 对方 = someone on the other side, not identified.\n'
  return head + sample(s.lines).map((l, i) => `[L${i + 1} ${clock(l.t)} ${l.speaker === 'me' ? '你' : number(l) ? '说话人' + number(l) : '对方'}] ${shown(l)}\n`).join('')
}

const selfGreeting = (name: string, text: string): boolean => text.includes(name + '好') && !['叫', '是', '叫我'].some(p => text.includes(p + name))

export function readNaming(reply: string, s: Session): Record<string, VoiceGuess> {
  const voiceOf = new Map([...numbersOf(s)].map(([v, n]) => [n, v]))
  const lines = sample(s.lines)
  const count = (v: number) => s.lines.filter(l => l.voice === v).length
  const found = new Map<number, VoiceGuess>()
  for (const item of objs(parseObject(reply)?.speakers)) {
    const v = voiceOf.get(Number(item.speaker))
    const name = str(item.name)?.trim()
    const i = Number(String(item.evidence ?? '').match(/\d+/)?.[0] ?? 0) - 1
    if (v === undefined || !name || name.length > 40 || !lines[i]) continue
    const l = lines[i]
    if (l.voice === v && selfGreeting(name, shown(l))) continue
    if (!lines.slice(Math.max(0, i - REACH), i + REACH + 1).some(x => x.speaker === 'them' && x.voice === v)) continue
    const other = [...found].find(([, g]) => g.name === name)?.[0]
    if (other !== undefined) {
      if (count(other) >= count(v)) continue
      found.delete(other)
    }
    const text = shown(l)
    found.set(v, { name, evidence: `${clock(l.t)} “${text.length > 60 ? text.slice(0, 60) + '…' : text}”` })
  }
  return Object.fromEntries(found)
}

export interface Person { voice: number; number: number; seconds: number; clip?: [number, number]; name: string; from?: 'mine' | 'print' | 'like' | 'talk' }

const CLIP = 8

export interface Quote { id: string; t: number; text: string }

const QUOTE = 46
const SELF = /我(?:叫|姓)|我是(?!说|想|觉得|认为|不是|这样|在|这么|希望|怕)|^这里是|\b(?:I'm|I am|my name is|this is) [A-Z]/
const ROLE = /我[^，。！？]{0,10}负责|我们?[^，。！？]{0,4}(?:这边|部门?|团队|中心|公司|组|处)|(?:由|让)?我来(?:汇报|介绍|讲|说|补充|回答|主持|跟进)|我代表|\b(?:my team|our team|our department|I lead|I run)\b/i
const VIEW = /我(?:个人)?(?:认为|觉得|建议|同意|不同意|反对|担心|理解)|\bI (?:think|suggest|agree|disagree)\b/i
const CHAT = /^(?:大家好|喂|你好|谢谢|好的?|嗯|对|可以|能听到|听得到|听见|hello|hi|thanks)/i

export function quotes(s: Session, voice: number, count = 2): Quote[] {
  const people = [s.voiceNames?.[voice], s.voiceGuesses?.[voice]?.name, ...(s.web?.context?.attendees ?? '').split(/[\s、,，;；]+/)].filter((x): x is string => !!x && x.length > 1)
  const from = s.voiceGuesses?.[voice]?.evidence.split(' ')[0]
  const scored = s.lines.flatMap((l, i) => {
    if (l.speaker !== 'them' || l.voice !== voice) return []
    const text = shown(l).trim()
    if (!substantive(text)) return []
    const last = s.lines[i - 1]
    const called = !!last && last.voice !== voice && people.some(p => shown(last).slice(-24).includes(p))
    const score = (clock(l.t) === from ? 6 : 0) + (SELF.test(text) ? 6 : 0) + (ROLE.test(text) ? 4 : 0) + (called ? 4 : 0) + (VIEW.test(text) ? 2 : 0) - (CHAT.test(text) && text.length < 16 ? 4 : 0) + Math.min(text.length, 40) / 40
    return [{ l, text, score }]
  })
  return scored.sort((a, b) => b.score - a.score || a.l.t - b.l.t).slice(0, count).sort((a, b) => a.l.t - b.l.t).map(({ l, text }) => {
    const at = Math.max(0, (SELF.exec(text) ?? ROLE.exec(text) ?? VIEW.exec(text))?.index ?? 0)
    const start = text.length > QUOTE && at > 12 ? Math.min(at - 6, text.length - QUOTE) : 0
    return { id: l.id, t: l.t, text: (start ? '…' : '') + text.slice(start, start + QUOTE) + (start + QUOTE < text.length ? '…' : '') }
  })
}

export function roster(s: Session, words: Record<string, { start: number; end: number }[]>): Person[] {
  const span = (l: Line): [number, number] => { const w = words[l.id]; return w?.length ? [w[0].start, w.at(-1)!.end] : [l.t, l.t + Math.max(1, l.src.length / 5)] }
  return [...numbersOf(s)].map(([voice, number]) => {
    const spans = s.lines.filter(l => l.speaker === 'them' && l.voice === voice).map(span)
    const longest = spans.reduce<[number, number] | undefined>((a, b) => (!a || b[1] - b[0] > a[1] - a[0] ? b : a), undefined)
    const [name, from] = s.voiceNames?.[voice] ? [s.voiceNames[voice], 'mine' as const]
      : s.voiceProfiles?.[voice] ? [s.voiceProfiles[voice].name, 'print' as const]
      : s.web?.suggested?.[voice] ? [s.web.suggested[voice].name, 'like' as const]
      : s.voiceGuesses?.[voice] ? [s.voiceGuesses[voice].name, 'talk' as const] : ['', undefined]
    return { voice, number, name, from, seconds: spans.reduce((n, [a, b]) => n + b - a, 0), clip: longest && [longest[0], Math.min(longest[1], longest[0] + CLIP)] }
  })
}
