import { arr, bool, num, obj, objs, str, strs, writeJson, type Obj } from './json.ts'

export interface LineFix { from: string; to: string; ask?: boolean; off?: boolean; user?: boolean; review?: boolean; also?: string }
export interface Line {
  id: string; t: number; speaker: 'them' | 'me'; src: string; dst?: string; rough?: boolean
  srcLang: string; dstLang: string; voice?: number; via?: string; fixes?: LineFix[]; sure?: string[]
}
export interface VoiceGuess { name: string; evidence: string }
export interface VoiceProfileRef { id: string; name: string; similarity: number }
export interface NoteItem { text: string; owner?: string; due?: string; support: number; t?: number; head?: string; cells?: string[] }
export interface NoteTerm { name: string; note: string; heard: string[] }
export interface FishboneBranch { label: string; detail: string; t?: number; support: number }
export interface Fishbone { question: string; branches: FishboneBranch[] }
export interface NoteTopic { start: number; title: string; summary: string; points: string[]; pointTimes?: (number | null)[]; fishbone?: Fishbone }
export interface NoteSection { title: string; items: NoteItem[] }
export interface Look { font?: string; size?: number; bold?: boolean; center?: boolean; indent?: number; line?: number; exact?: boolean }
export type PartStyle = 'text' | 'bullets' | 'numbers' | 'cn' | 'table'
export interface LayoutPart { title: string; style: PartStyle; guide: string; columns?: string[]; todo?: boolean; repeat?: boolean; plain?: boolean }
export interface Layout {
  title: string; head: string[]; foot: string[]; table?: boolean; number: 'none' | 'cn' | 'digit'; parts: LayoutPart[]
  look?: { title?: Look; heading?: Look; body?: Look; margins?: number[] }
}
export interface Notes {
  title?: string; summary: string; topics: NoteTopic[]; conclusions: NoteItem[]; todos: NoteItem[]; terms: NoteTerm[]
  sections?: NoteSection[]; layout?: Layout; heading?: string; info?: Record<string, string>; template?: string; covered: number; final: boolean; updatedAt?: string; edited?: boolean; voices?: number[]
}
export interface MeetingContext { attendees: string; agenda: string; background: string; words: string[]; speakers?: number; after?: string }
export interface Followed { sid: string; text: string; show: string; owner?: string; due?: string; question?: boolean; state: 'done' | 'open' | 'silent'; note?: string; t?: number; same?: string }
export interface Follow { from: string; at: string; title: string; items: Followed[]; voices?: number[] }
export interface Pending { step: 'text' | 'voices' | 'notes' | 'follow' | 'review'; template?: string; after?: number }
export interface Gap { track: Track; from: number; to: number }
export interface WebExtra { gaps?: Gap[]; heard?: Partial<Record<Track, number>>; context?: MeetingContext; locks?: Record<string, number>; merged?: number[]; refined?: boolean; confirmed?: boolean; tracks?: Track[]; language?: string; suggested?: Record<string, VoiceProfileRef>; refused?: string[]; seconds?: number; done?: string[]; pending?: Pending; checked?: boolean; follow?: Follow; untimed?: boolean }
export type Track = 'mic' | 'remote'
export interface Session {
  id: string; title: string; startedAt: string; endedAt?: string; lines: Line[]; hasAudio: boolean; notes?: Notes
  renamed?: boolean; voiceNames?: Record<string, string>; voiceGuesses?: Record<string, VoiceGuess>
  voiceProfiles?: Record<string, VoiceProfileRef>; sourceFile?: string; sourcePath?: string; importing?: boolean; room?: boolean
  web?: WebExtra; [extra: string]: unknown
}

export const emptyNotes = (): Notes => ({ summary: '', topics: [], conclusions: [], todos: [], terms: [], covered: 0, final: false })
export const notesEmpty = (n?: Notes): boolean => !n || (!n.edited && !n.summary && !n.topics.length)
export const iso = (d: Date): string => d.toISOString().replace(/\.\d+Z$/, 'Z')

const readFix = (o: Obj): LineFix => ({ from: str(o.from) ?? '', to: str(o.to) ?? '', ask: bool(o.ask), off: bool(o.off), user: bool(o.user), review: bool(o.review), also: str(o.also) })

function readLine(o: Obj): Line {
  const fixes = objs(o.fixes).map(readFix)
  return {
    id: str(o.id) ?? '', t: num(o.t) ?? 0, speaker: o.speaker === 'me' ? 'me' : 'them', src: str(o.src) ?? '', dst: str(o.dst), rough: bool(o.rough),
    srcLang: str(o.srcLang) ?? '', dstLang: str(o.dstLang) ?? '', voice: num(o.voice), via: str(o.via), fixes: fixes.length ? fixes : undefined, sure: Array.isArray(o.sure) ? strs(o.sure) : undefined,
  }
}

const readItem = (o: Obj): NoteItem => ({ text: str(o.text) ?? '', owner: str(o.owner), due: str(o.due), support: num(o.support) ?? 0, t: num(o.t), head: str(o.head), cells: Array.isArray(o.cells) ? strs(o.cells) : undefined })

const STYLES: PartStyle[] = ['text', 'bullets', 'numbers', 'cn', 'table']
const labels = (v: unknown): string[] => [...new Set(strs(v).map(x => x.trim().replace(/[：:]$/, '')).filter(Boolean))].slice(0, 12)

export function readLayout(o: Obj): Layout {
  const parts: LayoutPart[] = []
  for (const p of objs(o.parts)) {
    const title = str(p.title)?.trim()
    if (!title || parts.some(x => x.title === title) || parts.length >= 16) continue
    const columns = labels(p.columns)
    const repeat = p.repeat === true || undefined
    const style = STYLES.find(x => x === p.style) ?? 'text'
    parts.push({ title, style: repeat ? 'text' : style === 'table' && !columns.length ? 'bullets' : style, guide: str(p.guide)?.trim() ?? '', columns: style === 'table' && !repeat && columns.length ? columns : undefined, todo: (p.todo === true && !repeat && !parts.some(x => x.todo)) || undefined, repeat, plain: (p.plain === true && !repeat) || undefined })
  }
  return { title: str(o.title)?.trim() ?? '', head: labels(o.head), foot: labels(o.foot), table: o.table === true || undefined, number: o.number === 'cn' || o.number === 'digit' ? o.number : 'none', parts, look: obj(o.look) as Layout['look'] }
}

export function readNotes(o: Obj): Notes {
  const sections = objs(o.sections).map(s => ({ title: str(s.title) ?? '', items: objs(s.items).map(readItem) }))
  return {
    title: str(o.title), summary: str(o.summary) ?? '',
    topics: objs(o.topics).map(t => {
      const f = obj(t.fishbone)
      return {
        start: num(t.start) ?? 0, title: str(t.title) ?? '', summary: str(t.summary) ?? '', points: strs(t.points),
        pointTimes: Array.isArray(t.pointTimes) ? t.pointTimes.map(x => num(x) ?? null) : undefined,
        fishbone: f && { question: str(f.question) ?? '', branches: objs(f.branches).map(b => ({ label: str(b.label) ?? '', detail: str(b.detail) ?? '', t: num(b.t), support: num(b.support) ?? 0 })) },
      }
    }),
    conclusions: objs(o.conclusions).map(readItem), todos: objs(o.todos).map(readItem),
    terms: objs(o.terms).map(t => ({ name: str(t.name) ?? '', note: str(t.note) ?? '', heard: strs(t.heard) })),
    sections: sections.length ? sections : undefined, layout: obj(o.layout) && readLayout(obj(o.layout)!), heading: str(o.heading), info: obj(o.info) as Record<string, string> | undefined, template: str(o.template),
    covered: num(o.covered) ?? 0, final: bool(o.final) ?? false, updatedAt: str(o.updatedAt), edited: bool(o.edited), voices: Array.isArray(o.voices) ? o.voices.map(x => num(x) ?? -1) : undefined,
  }
}

export function readSession(o: Obj): Session {
  const notes = obj(o.notes)
  return {
    ...o, id: str(o.id) ?? '', title: str(o.title) ?? '', startedAt: str(o.startedAt) ?? iso(new Date(0)), endedAt: str(o.endedAt),
    lines: arr(o.lines).map(obj).filter(l => !!l).map(readLine), hasAudio: bool(o.hasAudio) ?? false, notes: notes && readNotes(notes),
    renamed: bool(o.renamed), voiceNames: obj(o.voiceNames) as Record<string, string> | undefined,
    voiceGuesses: obj(o.voiceGuesses) as Record<string, VoiceGuess> | undefined, voiceProfiles: obj(o.voiceProfiles) as Record<string, VoiceProfileRef> | undefined,
    sourceFile: str(o.sourceFile), sourcePath: str(o.sourcePath), importing: bool(o.importing), room: bool(o.room), web: obj(o.web) as WebExtra | undefined,
  }
}

export const writeSession = (s: Session): string => writeJson(s)

export const duration = (s: Session): number =>
  s.endedAt ? Math.max(0, (Date.parse(s.endedAt) - Date.parse(s.startedAt)) / 1000) : s.lines.at(-1)?.t ?? 0

export const pad = (n: number): string => String(n).padStart(2, '0')

export function clock(t: number): string {
  const s = Math.floor(Math.max(0, t))
  return s >= 3600 ? `${Math.floor(s / 3600)}:${pad(Math.floor(s / 60) % 60)}:${pad(s % 60)}` : `${pad(Math.floor(s / 60))}:${pad(s % 60)}`
}

export function sessionId(d: Date): string {
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`
}

export const defaultTitle = (d: Date): string => `会议 ${d.getMonth() + 1}月${d.getDate()}日 ${pad(d.getHours())}:${pad(d.getMinutes())}`

export const isRenamed = (s: Session): boolean => s.renamed ?? !s.title.startsWith('会议 ')

export function recordName(s: Session): string {
  if (isRenamed(s)) return s.title
  return s.notes?.title || s.sourceFile?.replace(/\.[^.]+$/, '') || ''
}

export function displayTitle(s: Session): string {
  if (isRenamed(s)) return s.title
  const d = new Date(s.startedAt)
  if (s.notes?.title) {
    const year = d.getFullYear() === new Date().getFullYear() ? '' : `${d.getFullYear()}年`
    return `${year}${d.getMonth() + 1}月${d.getDate()}日 ${s.notes.title}`
  }
  return s.sourceFile ? s.sourceFile.replace(/\.[^.]+$/, '') : defaultTitle(d)
}

export function lengthText(s: Session): string {
  const m = Math.floor(duration(s) / 60)
  if (m < 1) return '不到 1 分钟'
  return m < 60 ? `${m} 分钟` : m % 60 ? `${Math.floor(m / 60)} 小时 ${m % 60} 分` : `${m / 60} 小时`
}
