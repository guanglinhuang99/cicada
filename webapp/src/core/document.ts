import { clock, displayTitle, type Notes, type NoteItem, type Session } from './models.ts'
import { shown } from './correction.ts'
import { header, saysWho, type Scope } from './export.ts'
import { orderOf, shortenedTitle, shownNotes, withOwner } from './notes.ts'
import { labels } from './speakers.ts'
import { isDone } from './todos.ts'
import { zip } from './zip.ts'

type Kind = 'title' | 'meta' | 'h1' | 'h2' | 'h3' | 'p' | 'bullet' | 'todo' | 'done' | 'who' | 'said' | 'dst'
interface Block { kind: Kind; text: string; lead?: string }

function noteBlocks(n: Notes, done: (n: number) => boolean): Block[] {
  const out: Block[] = [{ kind: 'h1', text: '纪要' }, { kind: 'p', text: n.summary }]
  const list = (title: string, items: NoteItem[], kind: (n: number) => Kind = () => 'bullet') => { if (items.length) out.push({ kind: 'h2', text: title }, ...items.map((i, k) => ({ kind: kind(k), text: withOwner(i) }))) }
  for (const part of orderOf(n)) {
    if (part === '#topics') for (const t of n.topics) {
      out.push({ kind: 'h2', text: `${clock(t.start)} ${shortenedTitle(t.title)}` })
      if (t.summary) out.push({ kind: 'p', text: t.summary })
      for (const text of t.points) out.push({ kind: 'bullet', text })
      if (t.fishbone) out.push({ kind: 'h3', text: t.fishbone.question || '为什么' }, ...t.fishbone.branches.map((b): Block => ({ kind: 'bullet', text: `${b.label}：${b.detail}` })))
    } else if (part === '#conclusions') list('结论', n.conclusions)
    else if (part === '#todos') list('待办', n.todos, i => (done(i) ? 'done' : 'todo'))
    else if (part === '#terms') { if (n.terms.length) out.push({ kind: 'h2', text: '人名和术语' }, ...n.terms.map((t): Block => ({ kind: 'bullet', lead: t.name, text: ` ${t.note}` }))) } else list(part, n.sections?.find(s => s.title === part)?.items ?? [])
  }
  return out
}

export function blocks(s: Session, scope: Scope = 'both'): Block[] {
  const who = labels(s)
  const n = shownNotes(s)
  const out: Block[] = [{ kind: 'title', text: displayTitle(s) }, { kind: 'meta', text: header(s) }]
  if (n && scope !== 'transcript') out.push(...noteBlocks(n, i => isDone(s, i)))
  if (scope === 'notes') return out
  if (n && scope === 'both') out.push({ kind: 'h1', text: '文字记录' })
  for (const l of s.lines) {
    const text = shown(l)
    out.push({ kind: 'who', text: `${clock(l.t)}${saysWho(s, who) ? ' ' + who.name(l) : ''}` }, { kind: 'said', text })
    if (l.dst && l.dst !== text) out.push({ kind: 'dst', text: l.dst })
  }
  return out
}

const escape = (t: string): string => t.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!)

const STYLES: Record<Kind, { name: string; size: number; before?: number; after: number; bold?: boolean; color?: string; level?: number; keep?: boolean; indent?: boolean }> = {
  title: { name: 'Title', size: 40, after: 80, bold: true }, meta: { name: 'Meeting Info', size: 20, after: 240, color: '5A5F6B' },
  h1: { name: 'heading 1', size: 30, before: 320, after: 120, bold: true, level: 0, keep: true }, h2: { name: 'heading 2', size: 24, before: 200, after: 80, bold: true, level: 1, keep: true }, h3: { name: 'heading 3', size: 22, before: 120, after: 60, bold: true, level: 2, keep: true },
  p: { name: 'Body Text', size: 22, after: 100 }, bullet: { name: 'List Bullet', size: 22, after: 40, indent: true }, todo: { name: 'Todo', size: 22, after: 40, indent: true }, done: { name: 'Done', size: 22, after: 40, indent: true, color: '5A5F6B' },
  who: { name: 'Speaker', size: 18, before: 120, after: 20, bold: true, color: '5A5F6B', keep: true }, said: { name: 'Said', size: 22, after: 40 }, dst: { name: 'Translation', size: 22, after: 40, color: '5A5F6B' },
}
const MARK: Partial<Record<Kind, string>> = { bullet: '•', todo: '☐', done: '☑' }
const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"'
const FONTS = '<w:rFonts w:ascii="Arial" w:hAnsi="Arial" w:cs="Arial" w:eastAsia="Microsoft YaHei"/>'
const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'

export function docx(s: Session, scope: Scope = 'both'): Uint8Array<ArrayBuffer> {
  const run = (t: string, bold = false) => t.split('\n').map((x, i) => `<w:r>${bold ? '<w:rPr><w:b/></w:rPr>' : ''}${i ? '<w:br/>' : ''}<w:t xml:space="preserve">${escape(x)}</w:t></w:r>`).join('')
  const body = blocks(s, scope).map(b => `<w:p><w:pPr><w:pStyle w:val="${b.kind}"/></w:pPr>${MARK[b.kind] ? `<w:r><w:t>${MARK[b.kind]}</w:t><w:tab/></w:r>` : ''}${b.lead ? run(b.lead, true) : ''}${run(b.text)}</w:p>`).join('')
  const styles = Object.entries(STYLES).map(([id, x]) => `<w:style w:type="paragraph" w:styleId="${id}"><w:name w:val="${x.name}"/><w:qFormat/><w:pPr>${x.keep ? '<w:keepNext/>' : ''}${x.indent ? '<w:tabs><w:tab w:val="left" w:pos="360"/></w:tabs>' : ''}<w:spacing w:before="${x.before ?? 0}" w:after="${x.after}"/>${x.indent ? '<w:ind w:left="360" w:hanging="360"/>' : ''}${x.level === undefined ? '' : `<w:outlineLvl w:val="${x.level}"/>`}</w:pPr><w:rPr>${FONTS}${x.bold ? '<w:b/>' : ''}${x.color ? `<w:color w:val="${x.color}"/>` : ''}<w:sz w:val="${x.size}"/><w:szCs w:val="${x.size}"/></w:rPr></w:style>`).join('')
  return zip([
    ['[Content_Types].xml', `${XML}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/></Types>`],
    ['_rels/.rels', `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL}/officeDocument" Target="word/document.xml"/></Relationships>`],
    ['word/_rels/document.xml.rels', `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL}/styles" Target="styles.xml"/></Relationships>`],
    ['word/styles.xml', `${XML}<w:styles ${W}><w:docDefaults><w:rPrDefault><w:rPr>${FONTS}<w:lang w:val="en-US" w:eastAsia="zh-CN"/></w:rPr></w:rPrDefault></w:docDefaults>${styles}</w:styles>`],
    ['word/document.xml', `${XML}<w:document ${W}><w:body>${body}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1304" w:right="1304" w:bottom="1304" w:left="1304" w:header="720" w:footer="720" w:gutter="0"/></w:sectPr></w:body></w:document>`],
  ])
}

const TAG: Record<Kind, string> = { title: 'h1', meta: 'p', h1: 'h2', h2: 'h3', h3: 'h4', p: 'p', bullet: 'li', todo: 'li', done: 'li', who: 'p', said: 'p', dst: 'p' }

export function html(s: Session, scope: Scope = 'both'): string {
  let list = ''
  let body = ''
  for (const b of blocks(s, scope)) {
    const now = TAG[b.kind] === 'li' ? (b.kind === 'done' ? 'todo' : b.kind) : ''
    if (list && list !== now) body += '</ul>\n'
    if (now && list !== now) body += `<ul class="${now}">\n`
    list = now
    if (b.text || b.lead) body += `<${TAG[b.kind]} class="${b.kind}">${b.lead ? `<b>${escape(b.lead)}</b>` : ''}${escape(b.text).replace(/\n/g, '<br>')}</${TAG[b.kind]}>\n`
  }
  if (list) body += '</ul>\n'
  return `<!DOCTYPE html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'"><title>${escape(displayTitle(s))}</title>
<style>:root{color-scheme:light dark;--ink:#15171c;--soft:#5a5f6b;--ground:#fff}@media(prefers-color-scheme:dark){:root{--ink:#eceef2;--soft:#a3a8b4;--ground:#1b1d22}}body{max-width:760px;margin:0 auto;padding:40px 20px 80px;background:var(--ground);color:var(--ink);font:16px/1.7 system-ui,"PingFang SC","Microsoft YaHei",sans-serif;overflow-wrap:anywhere}h1{font-size:28px;line-height:1.3;margin:0 0 4px}h2{font-size:21px;margin:40px 0 8px}h3{font-size:17px;margin:24px 0 4px}h4{font-size:16px;margin:12px 0 4px}p{margin:0 0 8px}ul{margin:0 0 12px;padding-left:22px}ul.todo{list-style:"☐ "}li.done{list-style:"☑ ";color:var(--soft)}.meta,.who,.dst{color:var(--soft)}.who{font-size:13px;margin:16px 0 0}.said,.dst{margin:0}</style></head><body>
${body}</body></html>
`
}
