import { kid, readXml, type Tag } from './xml.ts'
import { unzip } from './zip.ts'

export interface Material { text: string; title?: string; people: string[] }
export interface Attached { name: string; bytes: Uint8Array<ArrayBuffer> }
export interface Mail extends Material { files: Attached[] }

const NOT_PEOPLE = /会议室|视频会议|@|https?:|会议链接|meeting room|conference|undisclosed/i

export function peopleOf(list: string): string[] {
  const parts = list.split(/[;；]/.test(list) ? /[;；\n]+/ : /[、,，\n]+/)
  const out: string[] = []
  for (const p of parts) {
    const n = p.replace(/<[^>]*>|[（(][^）)]*[）)]|\[[^\]]*\]|["“”']/g, ' ').replace(/^\s*(?:mailto:|MAILTO:)/, '').replace(/\s+/g, ' ').trim()
    const name = /^[A-Za-z.' -]+, ?[A-Za-z.' -]+$/.test(n) ? n.split(/, ?/).reverse().join(' ') : n
    if (name.length > 1 && name.length <= 24 && /\p{L}/u.test(name) && !/\d/.test(name) && !NOT_PEOPLE.test(name) && !out.includes(name)) out.push(name)
  }
  return out
}

const LABEL = String.raw`[ \t>*]*(?:%)[ \t*]*[:：][ \t*]*`
const labelled = (names: string): RegExp => new RegExp(`^${LABEL.replace('%', names)}(.+)$`, 'gim')
const TITLE = labelled('主题|标题|会议名称|会议主题|会议标题|subject')
const PEOPLE = labelled('参会人|参会人员|与会人|与会人员|参会|出席|出席人|出席人员|参加人|参加人员|收件人|抄送|发件人|组织者|主持人|汇报人|必需|可选|to|cc|from|organizer|required|optional|attendees|required attendees|optional attendees')

const clean = (t: string): string => t.replace(/^(?:\s*(?:re|fw|fwd|回复|转发|答复|邀请|updated|invitation)\s*[:：])+/i, '').trim()

export function readText(text: string): Material {
  const title = [...text.matchAll(TITLE)].map(m => clean(m[1])).find(t => t.length > 1 && t.length <= 60)
  return { text, title, people: [...new Set([...text.matchAll(PEOPLE)].flatMap(m => peopleOf(m[1])))] }
}

export function readIcs(ics: string): Material {
  const lines = ics.replace(/\r?\n[ \t]/g, '').split(/\r?\n/)
  const from = lines.findIndex(l => /^BEGIN:VEVENT/i.test(l))
  if (from < 0) throw new Error('这份日历文件里没有会议')
  const to = lines.findIndex((l, i) => i > from && /^END:VEVENT/i.test(l))
  let title = ''
  let about = ''
  const people: string[] = []
  for (const l of lines.slice(from, to < 0 ? undefined : to)) {
    const m = /^([A-Z-]+)((?:;[^=;:]+=(?:"[^"]*"|[^;:]*))*):(.*)$/i.exec(l)
    if (!m) continue
    const value = m[3].replace(/\\n/gi, '\n').replace(/\\([,;\\])/g, '$1').trim()
    const cn = /;CN=(?:"([^"]*)"|([^;:]*))/i.exec(m[2])
    const name = m[1].toUpperCase()
    if (name === 'SUMMARY') title = clean(value)
    else if (name === 'DESCRIPTION') about ||= value
    else if ((name === 'ATTENDEE' || name === 'ORGANIZER') && !/CUTYPE=(?:ROOM|RESOURCE)/i.test(m[2])) people.push(...peopleOf(`${cn?.[1] ?? cn?.[2] ?? ''};`))
  }
  const said = readText(about)
  return { title: title || said.title, people: [...new Set([...people, ...said.people])], text: [title, about].filter(Boolean).join('\n') }
}

const bytesOf = (s: string): Uint8Array<ArrayBuffer> => Uint8Array.from(s, c => c.charCodeAt(0))
function decoded(b: Uint8Array, charset = 'utf-8'): string {
  try { return new TextDecoder(/^gb/i.test(charset) ? 'gb18030' : charset).decode(b) } catch { return new TextDecoder().decode(b) }
}
const quoted = (s: string): Uint8Array<ArrayBuffer> => bytesOf(s.replace(/=\r?\n/g, '').replace(/=([\dA-F]{2})/gi, (_, h) => String.fromCharCode(parseInt(h, 16))))
const base64 = (s: string): Uint8Array<ArrayBuffer> => { try { return bytesOf(atob(s.replace(/[^A-Za-z\d+/]/g, ''))) } catch { return new Uint8Array() } }

function headerText(s: string): string {
  const joined = s.replace(/\?=\s+=\?/g, '?==?')
  const out = joined.replace(/=\?([^?]+)\?([BQ])\?([^?]*)\?=/gi, (_, set, how, body) => decoded(/b/i.test(how) ? base64(body) : quoted(body.replace(/_/g, ' ')), set))
  return out === joined && /[\x80-\xff]/.test(s) ? decoded(bytesOf(s)) : out
}

export const plainHtml = (h: string): string => readTags(h.replace(/<(style|script|head)\b[\s\S]*?<\/\1>/gi, '').replace(/<(?:br|\/p|\/div|\/tr|\/li|\/h\d)\b[^>]*>/gi, '\n').replace(/<\/t[dh]>/gi, ' ').replace(/<[^>]+>/g, ''))
const readTags = (t: string): string => t.replace(/&nbsp;/gi, ' ').replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n))).replace(/&(lt|gt|amp|quot);/g, (_, k) => ({ lt: '<', gt: '>', amp: '&', quot: '"' })[k as string]!).replace(/[ \t]+/g, ' ').replace(/\n\s*\n+/g, '\n').trim()

export function readMail(bytes: Uint8Array): Mail {
  let raw = ''
  for (let i = 0; i < bytes.length; i += 8192) raw += String.fromCharCode(...bytes.subarray(i, i + 8192))
  const files: Attached[] = []
  const invites: Material[] = []
  const bodies: { html: boolean; text: string }[] = []
  const walk = (part: string, depth: number): Record<string, string> => {
    const cut = /\r?\n\r?\n/.exec(part)
    const head: Record<string, string> = {}
    for (const l of part.slice(0, cut?.index).replace(/\r?\n[ \t]+/g, ' ').split(/\r?\n/)) { const at = l.indexOf(':'); if (at > 0) head[l.slice(0, at).toLowerCase()] ??= l.slice(at + 1).trim() }
    const body = cut ? part.slice(cut.index + cut[0].length) : ''
    const type = head['content-type'] ?? 'text/plain'
    const of = (h: string | undefined, k: string) => { const m = new RegExp(`${k}\\*?=(?:"([^"]*)"|([^;\\s]*))`, 'i').exec(h ?? ''); return m ? m[1] ?? m[2] : undefined }
    const edge = of(type, 'boundary')
    if (/^multipart\//i.test(type) && edge && depth < 6) { for (const p of body.split(`--${edge}`).slice(1)) if (!p.startsWith('--')) walk(p.replace(/^\r?\n/, ''), depth + 1); return head }
    const how = (head['content-transfer-encoding'] ?? '').toLowerCase()
    const data = how === 'base64' ? base64(body) : how === 'quoted-printable' ? quoted(body) : bytesOf(body)
    const named = of(head['content-disposition'], 'filename') ?? of(type, 'name')
    const name = named && (/^[\w-]*''/.test(named) ? decodeURIComponent(named.replace(/^[\w-]*''/, '')) : headerText(named))
    if (/^text\/calendar/i.test(type)) { try { invites.push(readIcs(decoded(data, of(type, 'charset')))) } catch { return head } } else if (name) files.push({ name, bytes: data })
    else if (/^text\/(?:plain|html)/i.test(type)) { const html = /html/i.test(type); const text = decoded(data, of(type, 'charset')); bodies.push({ html, text: html ? plainHtml(text) : text }) }
    return head
  }
  const head = walk(raw, 0)
  const body = (bodies.find(b => !b.html && b.text.trim()) ?? bodies.find(b => b.html))?.text ?? ''
  const said = readText(body)
  const title = invites[0]?.title || clean(headerText(head.subject ?? '')) || said.title
  const people = ['from', 'to', 'cc'].flatMap(k => peopleOf(`${headerText(head[k] ?? '').replace(/>\s*,/g, '>;')};`))
  return { title, people: [...new Set([...invites.flatMap(i => i.people), ...people, ...said.people])], text: [title, body, ...invites.map(i => i.text)].filter(Boolean).join('\n'), files }
}

const inside = (t: Tag, name: string): Tag[] => t.kids.flatMap(k => (k.name === name ? [k] : inside(k, name)))
export async function readPptx(bytes: Uint8Array<ArrayBuffer>): Promise<string> {
  const files = await unzip(bytes, n => /^ppt\/slides\/slide\d+\.xml$/.test(n))
  const order = (n: string) => Number(/\d+/.exec(n)![0])
  const pages = [...files].sort(([a], [b]) => order(a) - order(b)).map(([, b]) => inside(kid(readXml(new TextDecoder().decode(b)), 'p:sld') ?? { name: '', attrs: {}, kids: [], text: '' }, 'a:p').map(p => inside(p, 'a:t').map(t => t.text).join('').trim()).filter(Boolean).join('\n'))
  if (!pages.length) throw new Error('这个文件不是 PPT')
  return pages.filter(Boolean).join('\n\n')
}
