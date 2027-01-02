import { clock, displayTitle, duration, notesEmpty, pad, recordName, type FishboneBranch, type NoteItem, type Notes, type Session } from './models.ts'
import { shown } from './correction.ts'
import { orderOf, shortenedTitle, shownNotes, withOwner } from './notes.ts'
import { bullet, factsOf, grid, outline } from './layout.ts'
import { labels, type Labels } from './speakers.ts'
import { isDone } from './todos.ts'
import { followText, FOLLOW_TITLE, shownFollow } from './series.ts'

export type Scope = 'notes' | 'transcript' | 'both'

interface Local { y: number; mo: number; d: number; h: number; mi: number; s: number; offset: number }

function local(isoTime: string, timeZone?: string): Local {
  const at = new Date(isoTime)
  if (!timeZone) return { y: at.getFullYear(), mo: at.getMonth() + 1, d: at.getDate(), h: at.getHours(), mi: at.getMinutes(), s: at.getSeconds(), offset: -at.getTimezoneOffset() }
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' }).formatToParts(at).map(x => [x.type, Number(x.value)]))
  const utc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second)
  return { y: p.year, mo: p.month, d: p.day, h: p.hour, mi: p.minute, s: p.second, offset: Math.round((utc - Math.floor(at.getTime() / 1000) * 1000) / 60000) }
}

function stamp(isoTime: string, tz?: string): string {
  const l = local(isoTime, tz)
  const m = Math.abs(l.offset)
  return `${l.y}-${pad(l.mo)}-${pad(l.d)}T${pad(l.h)}:${pad(l.mi)}:${pad(l.s)}${l.offset < 0 ? '-' : '+'}${pad(Math.floor(m / 60))}:${pad(m % 60)}`
}

export function safeName(name: string): string {
  const trim = (s: string) => s.replace(/^[ .]+|[ .]+$/g, '')
  const out = trim(name.replace(/[/\\:*?"<>|#^[\]\u0000-\u001f]/g, ' ').split(/\s+/).join(' '))
  let size = 0
  let cut = ''
  for (const c of out) {
    size += new TextEncoder().encode(c).length
    if (size > 120) return trim(cut)
    cut += c
  }
  return out
}

export function stem(s: Session, tz?: string): string {
  const l = local(s.startedAt, tz)
  const safe = safeName(recordName(s))
  return `${l.y}-${pad(l.mo)}-${pad(l.d)} ${pad(l.h)}${pad(l.mi)}${safe ? ' ' + safe : ''}`
}

export function fileName(name: string, taken: (n: string) => boolean, ext = '.md'): string {
  for (let n = 1; ; n++) {
    const c = n === 1 ? `${name}${ext}` : `${name} ${n}${ext}`
    if (!taken(c)) return c
  }
}

export function quote(s: string): string {
  return '"' + [...s].map(c => ({ '\\': '\\\\', '"': '\\"', '\n': '\\n', '\r': '\\r', '\t': '\\t' })[c] ?? (c < ' ' ? '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0') : c)).join('') + '"'
}

export function frontmatter(s: Session, tz?: string): string {
  const ended = s.endedAt ?? s.startedAt
  const point = (x: string) => [...x].map(c => c.codePointAt(0)!)
  const languages = [...new Set(s.lines.map(l => l.srcLang))].sort((a, b) => { const x = point(a); const y = point(b); const i = x.findIndex((c, k) => c !== y[k]); return i < 0 ? x.length - y.length : x[i] - (y[i] ?? -1) })
  return [
    '---', 'cicada: 1', `id: ${quote(s.id)}`, `title: ${quote(recordName(s))}`, `started: ${quote(stamp(s.startedAt, tz))}`, `ended: ${quote(stamp(ended, tz))}`,
    `minutes: ${Math.max(0, Math.floor((Date.parse(ended) - Date.parse(s.startedAt)) / 60000))}`, `languages: [${languages.map(quote).join(', ')}]`,
    `source: "${s.sourceFile ? 'file' : 'meeting'}"`, `notes: "${notesEmpty(s.notes) ? 'none' : s.notes!.final ? 'final' : 'draft'}"`, 'tags: ["cicada"]', '---', '',
  ].join('\n')
}

export function header(s: Session): string {
  const d = new Date(s.startedAt)
  const mins = Math.floor(duration(s) / 60)
  return `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日 ${pad(d.getHours())}:${pad(d.getMinutes())} · ${mins < 1 ? '不到 1 分钟' : `${mins} 分钟`}`
}

const cell = (t: string): string => t.replace(/\|/g, '\\|').replace(/\n/g, '<br>')
const table = (rows: string[][]): string => rows.map((r, i) => `| ${r.map(cell).join(' | ')} |\n${i ? '' : `|${' --- |'.repeat(r.length)}\n`}`).join('')
export const itemText = (i: NoteItem): string => (i.head ? i.head + (/[：:。]$/.test(i.head) || !i.text ? '' : '：') : '') + withOwner(i)

export function layoutMarkdown(n: Notes, done: (n: number) => boolean = () => false): string {
  const l = n.layout!
  const facts = (labels: string[], boxed?: boolean) => { const f = factsOf(n, labels); return !f.length ? '' : boxed ? table([['', ''], ...f]) + '\n' : f.map(([k, v]) => `**${k}**：${v}  \n`).join('') + '\n' }
  let out = facts(l.head, l.table)
  for (const p of outline(n)) {
    if (p.title) out += `## ${p.title}\n\n`
    if (!p.items.length) out += p.title ? '无\n\n' : ''
    else if (p.columns) out += table(grid(p, done)) + '\n'
    else out += p.items.map((i, k) => (p.todo ? `- ${done(k) ? '[x] ' : '[ ] '}${itemText(i)}\n` : p.style === 'bullets' ? `- ${itemText(i)}\n` : `${bullet(p.style, k)}${itemText(i)}\n${p.style === 'numbers' ? '' : '\n'}`)).join('') + '\n'
  }
  return (out + facts(l.foot)).replace(/\n{3,}/g, '\n\n')
}

export const branchText = (b: FishboneBranch): string => [b.label, b.detail].filter(Boolean).join('：')

export const docTitle = (s: Session, n?: Notes): string => (n?.layout ? n.heading : undefined) ?? displayTitle(s)

export function notesMarkdown(n: Notes, done: (n: number) => boolean = () => false): string {
  let out = `## 纪要\n\n${n.summary}\n\n`
  const list = (title: string, items: NoteItem[], mark: (n: number) => string = () => '') => { if (items.length) out += `### ${title}\n\n${items.map((i, k) => `- ${mark(k)}${withOwner(i)}\n`).join('')}\n` }
  for (const part of orderOf(n)) {
    if (part === '#topics') for (const t of n.topics) {
      out += `### ${clock(t.start)} ${shortenedTitle(t.title)}\n\n${t.summary ? t.summary + '\n\n' : ''}${t.points.map(p => `- ${p}\n`).join('')}`
      if (t.fishbone) out += `\n**${t.fishbone.question || '为什么'}**\n\n${t.fishbone.branches.map(b => `- ${branchText(b)}\n`).join('')}`
      out += '\n'
    } else if (part === '#conclusions') list('结论', n.conclusions)
    else if (part === '#todos') list('待办', n.todos, i => (done(i) ? '[x] ' : '[ ] '))
    else if (part === '#terms') { if (n.terms.length) out += `### 人名和术语\n\n${n.terms.map(t => `- **${t.name}** ${t.note}\n`).join('')}\n` } else list(part, n.sections?.find(s => s.title === part)?.items ?? [])
  }
  return out
}

function followMarkdown(s: Session): string {
  const items = shownFollow(s)
  return items.length ? `### ${FOLLOW_TITLE}\n\n${items.map(i => `- ${i.state === 'done' ? '[x] ' : '[ ] '}${followText(i)}\n`).join('')}\n` : ''
}

const minutes = (s: Session, n: Notes): string => (n.layout ? layoutMarkdown(n, i => isDone(s, i)) : notesMarkdown(n, i => isDone(s, i)) + followMarkdown(s))

export const saysWho = (s: Session, who: Labels): boolean => !s.sourceFile || who.any

export function markdown(s: Session, scope: Scope = 'both'): string {
  const who = labels(s)
  const n = shownNotes(s)
  const formed = scope !== 'transcript' && n?.layout
  let out = formed ? `# ${docTitle(s, n)}\n\n` : `# ${displayTitle(s)}\n\n${header(s)}\n\n`
  if (n && scope !== 'transcript') out += minutes(s, n) + (scope === 'both' ? '## 文字记录\n\n' : '')
  if (scope === 'notes') return out
  for (const l of s.lines) {
    const text = shown(l)
    out += `**[${clock(l.t)}]${saysWho(s, who) ? ' ' + who.name(l) : ''}**  \n${text}\n${l.dst && l.dst !== text ? `> ${l.dst}\n` : ''}\n`
  }
  return out
}

export function txt(s: Session, scope: Scope = 'both'): string {
  const who = labels(s)
  const n = shownNotes(s)
  const formed = scope !== 'transcript' && n?.layout
  let out = formed ? `${docTitle(s, n)}\n\n` : `${displayTitle(s)}\n${header(s)}\n\n`
  if (n && scope !== 'transcript') out += minutes(s, n).replace(/^\|(?: +\| +\||(?: --- \|)+)\n/gm, '').replace(/^\| (.*) \|$/gm, (_, r: string) => r.replace(/<br>/g, ' ').split(/ (?<!\\)\| /).join('　')).replace(/ {2}$/gm, '').replace(/^#+ /gm, '').replace(/\*\*(.+?)\*\*/g, '$1').replace(/^- \[ \] /gm, '□ ').replace(/^- \[x\] /gm, '☑ ').replace(/^- /gm, '· ')
  if (scope === 'notes') return out
  for (const l of s.lines) {
    const text = shown(l)
    const t = clock(l.t)
    out += `${t.length === 5 ? '00:' + t : t.padStart(8, '0')} ${saysWho(s, who) ? who.name(l) + '：' : ''}${text}\n${l.dst && l.dst !== text ? `         ${l.dst}\n` : ''}`
  }
  return out
}

export function srt(s: Session): string {
  const who = labels(s)
  const ts = (t: number) => { const ms = Math.round(Math.max(0, t) * 1000); return `${pad(Math.floor(ms / 3600000))}:${pad(Math.floor(ms / 60000) % 60)}:${pad(Math.floor(ms / 1000) % 60)},${String(ms % 1000).padStart(3, '0')}` }
  return s.lines.map((l, i) => {
    const end = Math.max(l.t + 1, Math.min(s.lines[i + 1]?.t ?? l.t + 4, l.t + 8))
    const text = shown(l)
    return `${i + 1}\n${ts(l.t)} --> ${ts(end)}\n${l.speaker === 'me' || who.any ? `[${who.name(l)}] ` : ''}${text}\n${l.dst && l.dst !== text ? l.dst + '\n' : ''}\n`
  }).join('')
}

export function wavHeader(samples: number, rate = 16000): Uint8Array<ArrayBuffer> {
  const b = new DataView(new ArrayBuffer(44))
  const put = (o: number, s: string) => { for (let i = 0; i < 4; i++) b.setUint8(o + i, s.charCodeAt(i)) }
  put(0, 'RIFF'); b.setUint32(4, 36 + samples * 2, true); put(8, 'WAVE'); put(12, 'fmt '); b.setUint32(16, 16, true); b.setUint16(20, 1, true); b.setUint16(22, 1, true)
  b.setUint32(24, rate, true); b.setUint32(28, rate * 2, true); b.setUint16(32, 2, true); b.setUint16(34, 16, true); put(36, 'data'); b.setUint32(40, samples * 2, true)
  return new Uint8Array(b.buffer)
}
