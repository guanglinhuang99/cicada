import { clock, displayTitle, type Fishbone, type Look, type Notes, type NoteItem, type Session } from './models.ts'
import { shown } from './correction.ts'
import { docTitle, header, itemText, saysWho, type Scope } from './export.ts'
import { bullet, factsOf, grid, outline } from './layout.ts'
import { orderOf, shortenedTitle, shownNotes, withOwner } from './notes.ts'
import { labels } from './speakers.ts'
import { followText, FOLLOW_TITLE, shownFollow } from './series.ts'
import { isDone } from './todos.ts'
import { zip } from './zip.ts'

type Kind = 'title' | 'meta' | 'h1' | 'h2' | 'h3' | 'p' | 'bullet' | 'todo' | 'done' | 'who' | 'said' | 'dst' | 'cell'
interface Block { kind: Kind; text: string; lead?: string; rows?: string[][]; top?: boolean; fish?: Fishbone }

function noteBlocks(n: Notes, done: (n: number) => boolean): Block[] {
  const out: Block[] = [{ kind: 'h1', text: '纪要' }, { kind: 'p', text: n.summary }]
  const list = (title: string, items: NoteItem[], kind: (n: number) => Kind = () => 'bullet') => { if (items.length) out.push({ kind: 'h2', text: title }, ...items.map((i, k) => ({ kind: kind(k), text: withOwner(i) }))) }
  for (const part of orderOf(n)) {
    if (part === '#topics') for (const t of n.topics) {
      out.push({ kind: 'h2', text: `${clock(t.start)} ${shortenedTitle(t.title)}` })
      if (t.summary) out.push({ kind: 'p', text: t.summary })
      for (const text of t.points) out.push({ kind: 'bullet', text })
      if (t.fishbone) out.push({ kind: 'cell', text: t.fishbone.question || '为什么', fish: t.fishbone })
    } else if (part === '#conclusions') list('结论', n.conclusions)
    else if (part === '#todos') list('待办', n.todos, i => (done(i) ? 'done' : 'todo'))
    else if (part === '#terms') { if (n.terms.length) out.push({ kind: 'h2', text: '人名和术语' }, ...n.terms.map((t): Block => ({ kind: 'bullet', lead: t.name, text: ` ${t.note}` }))) } else list(part, n.sections?.find(s => s.title === part)?.items ?? [])
  }
  return out
}

function layoutBlocks(n: Notes, done: (n: number) => boolean): Block[] {
  const l = n.layout!
  const facts = (labels: string[], boxed?: boolean): Block[] => { const f = factsOf(n, labels); return boxed && f.length ? [{ kind: 'cell', text: '', rows: f }] : f.map(([k, v]) => ({ kind: 'p', lead: `${k}：`, text: v })) }
  const out = facts(l.head, l.table)
  for (const p of outline(n)) {
    if (p.title) out.push({ kind: 'h1', text: p.title })
    if (!p.items.length) out.push(...(p.title ? [{ kind: 'p', text: '无' } as Block] : []))
    else if (p.columns) out.push({ kind: 'cell', text: '', top: true, rows: grid(p, done) })
    else out.push(...p.items.map((i, k): Block => ({ kind: p.todo ? (done(k) ? 'done' : 'todo') : p.style === 'bullets' ? 'bullet' : 'p', text: p.todo ? itemText(i) : bullet(p.style, k) + itemText(i) })))
  }
  return [...out, ...facts(l.foot)]
}

export function blocks(s: Session, scope: Scope = 'both'): Block[] {
  const who = labels(s)
  const n = shownNotes(s)
  const formed = scope !== 'transcript' && n?.layout
  const out: Block[] = formed ? [{ kind: 'title', text: docTitle(s, n) }] : [{ kind: 'title', text: displayTitle(s) }, { kind: 'meta', text: header(s) }]
  if (n && scope !== 'transcript') out.push(...(formed ? layoutBlocks : noteBlocks)(n, i => isDone(s, i)))
  if (n && scope !== 'transcript' && !formed && s.web?.follow?.items.length) out.push({ kind: 'h2', text: FOLLOW_TITLE }, ...shownFollow(s).map((i): Block => ({ kind: i.state === 'done' ? 'done' : 'todo', text: followText(i) })))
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

interface Style { name: string; size: number; before?: number; after: number; bold?: boolean; color?: string; level?: number; keep?: boolean; indent?: boolean; look?: Look }
const STYLES: Record<Kind, Style> = {
  title: { name: 'Title', size: 40, after: 80, bold: true }, meta: { name: 'Meeting Info', size: 20, after: 240, color: '5A5F6B' },
  h1: { name: 'heading 1', size: 30, before: 320, after: 120, bold: true, level: 0, keep: true }, h2: { name: 'heading 2', size: 24, before: 200, after: 80, bold: true, level: 1, keep: true }, h3: { name: 'heading 3', size: 22, before: 120, after: 60, bold: true, level: 2, keep: true },
  p: { name: 'Body Text', size: 22, after: 100 }, bullet: { name: 'List Bullet', size: 22, after: 40, indent: true }, todo: { name: 'Todo', size: 22, after: 40, indent: true }, done: { name: 'Done', size: 22, after: 40, indent: true, color: '5A5F6B' },
  who: { name: 'Speaker', size: 18, before: 120, after: 20, bold: true, color: '5A5F6B', keep: true }, said: { name: 'Said', size: 22, after: 40 }, dst: { name: 'Translation', size: 22, after: 40, color: '5A5F6B' }, cell: { name: 'Table Text', size: 21, before: 40, after: 40 },
}
const MARK: Partial<Record<Kind, string>> = { bullet: '•', todo: '☐', done: '☑' }
const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"'
const fonts = (east = 'Microsoft YaHei', west = 'Arial') => `<w:rFonts w:ascii="${west}" w:hAnsi="${west}" w:cs="${west}" w:eastAsia="${escape(east)}"/>`
const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'

function styled(s: Session, scope: Scope): Record<Kind, Style> {
  const l = scope === 'transcript' ? undefined : s.notes?.layout
  if (!l) return STYLES
  const { title, heading, body } = l.look ?? {}
  const size = body?.size ?? 24
  const as = (k: Kind, look: Look | undefined, o: Partial<Style> = {}) => ({ ...STYLES[k], size, ...o, ...(look?.size ? { size: look.size } : {}), look })
  const flat = body && { ...body, indent: undefined, center: undefined }
  const list = { after: 0, color: undefined }
  return {
    ...STYLES, title: as('title', { center: true, ...title }, { size: 36, after: 240, bold: title?.bold ?? !title }), h1: as('h1', { ...body, bold: undefined, center: undefined, ...heading }, { before: 120, after: 60, bold: heading?.bold ?? !heading }),
    p: as('p', body && { ...body, center: undefined }, list), bullet: as('bullet', flat, list), todo: as('todo', flat, list), done: as('done', flat, { after: 0 }), cell: as('cell', flat && { ...flat, line: undefined }, { size: Math.min(size, 24) }),
  }
}

const BORDER = ['top', 'left', 'bottom', 'right', 'insideH', 'insideV'].map(x => `<w:${x} w:val="single" w:sz="4" w:space="0" w:color="auto"/>`).join('')
const INSET = '<w:tblCellMar><w:left w:w="120" w:type="dxa"/><w:right w:w="120" w:type="dxa"/></w:tblCellMar>'

export function docx(s: Session, scope: Scope = 'both'): Uint8Array<ArrayBuffer> {
  const run = (t: string, bold = false) => t.split('\n').map((x, i) => `<w:r>${bold ? '<w:rPr><w:b/></w:rPr>' : ''}${i ? '<w:br/>' : ''}<w:t xml:space="preserve">${escape(x)}</w:t></w:r>`).join('')
  const kinds = styled(s, scope)
  const look = scope === 'transcript' ? undefined : s.notes?.layout?.look
  const [top, right, bottom, left] = look?.margins ?? [1304, 1304, 1304, 1304]
  const wide = 11906 - left - right
  const table = (b: Block) => {
    const most = b.rows![0].map((_, k) => Math.min(24, Math.max(3, ...b.rows!.map(r => r[k]?.length ?? 0))))
    const widths = b.top ? most.map((n, k) => (!b.rows![0][k] ? 500 : Math.floor((wide - (b.rows![0][0] ? 0 : 500)) * n / most.reduce((x, y, j) => x + (b.rows![0][j] ? y : 0), 0)))) : [Math.floor(wide * 0.22), Math.floor(wide * 0.78)]
    return `<w:tbl><w:tblPr><w:tblW w:w="${wide}" w:type="dxa"/><w:tblBorders>${BORDER}</w:tblBorders><w:tblLayout w:type="fixed"/>${INSET}</w:tblPr><w:tblGrid>${widths.map(w => `<w:gridCol w:w="${w}"/>`).join('')}</w:tblGrid>${b.rows!.map((r, i) => `<w:tr>${b.top && !i ? '<w:trPr><w:tblHeader/></w:trPr>' : ''}${r.map((t, k) => `<w:tc><w:tcPr><w:tcW w:w="${widths[k]}" w:type="dxa"/></w:tcPr><w:p><w:pPr><w:pStyle w:val="cell"/></w:pPr>${run(t, b.top ? !i : !k)}</w:p></w:tc>`).join('')}</w:tr>`).join('')}</w:tbl><w:p><w:pPr><w:pStyle w:val="cell"/></w:pPr></w:p>`
  }
  const fish = (b: Block) => {
    const rib = 500
    const card = Math.floor(wide / 2) - rib
    const widths = [card, rib, rib, card]
    const line = (side: string, size: number, color: string) => `<w:${side} w:val="single" w:sz="${size}" w:space="0" w:color="${color}"/>`
    const cell = (w: number, borders: string, inner: string, o: { fill?: string; span?: boolean; next?: boolean; space?: string } = {}) => `<w:tc><w:tcPr><w:tcW w:w="${w}" w:type="dxa"/>${o.span ? '<w:gridSpan w:val="4"/>' : ''}${borders ? `<w:tcBorders>${borders}</w:tcBorders>` : ''}${o.fill ? `<w:shd w:val="clear" w:color="auto" w:fill="${o.fill}"/>` : ''}</w:tcPr><w:p><w:pPr><w:pStyle w:val="cell"/>${o.next ? '<w:keepNext/>' : ''}${o.space ? `<w:spacing ${o.space}/>` : ''}${o.span ? '<w:jc w:val="center"/>' : ''}</w:pPr>${inner}</w:p></w:tc>`
    const row = (cells: string) => `<w:tr><w:trPr><w:cantSplit/></w:trPr>${cells}</w:tr>`
    const all = b.fish!.branches
    const rows = Array.from({ length: Math.ceil(all.length / 2) }, (_, i) => {
      const pair = [all[i * 2], all[i * 2 + 1]]
      const half = (upper: boolean) => {
        const next = upper || i * 2 + 2 < all.length
        const side = (x: Fishbone['branches'][number] | undefined) => cell(card, x ? line(upper ? 'top' : 'bottom', 36, 'FFFFFF') : '', x ? run(upper ? x.label : x.detail, upper) : '', { fill: x && 'F3F4F6', next, space: upper ? 'w:before="60" w:after="20"' : 'w:before="20" w:after="60"' })
        const bone = (x: Fishbone['branches'][number] | undefined, spine: string) => { const edge = [upper && x ? line('bottom', 12, '1FAFA5') : '', line(spine, 18, '1FAFA5')]; return cell(rib, (spine === 'left' ? edge.reverse() : edge).join(''), '', { next }) }
        return row(side(pair[0]) + bone(pair[0], 'right') + bone(pair[1], 'left') + side(pair[1]))
      }
      return half(true) + half(false)
    }).join('')
    return `<w:tbl><w:tblPr><w:tblW w:w="${2 * (card + rib)}" w:type="dxa"/><w:tblLayout w:type="fixed"/>${INSET}</w:tblPr><w:tblGrid>${widths.map(w => `<w:gridCol w:w="${w}"/>`).join('')}</w:tblGrid>${row(cell(2 * (card + rib), line('top', 48, 'FFFFFF'), run(b.text, true), { fill: 'DDF1EE', span: true, next: true }))}${rows}</w:tbl><w:p><w:pPr><w:pStyle w:val="cell"/></w:pPr></w:p>`
  }
  const body = blocks(s, scope).map(b => (b.fish ? fish(b) : b.rows ? table(b) : `<w:p><w:pPr><w:pStyle w:val="${b.kind}"/></w:pPr>${MARK[b.kind] ? `<w:r><w:t>${MARK[b.kind]}</w:t><w:tab/></w:r>` : ''}${b.lead ? run(b.lead, true) : ''}${run(b.text)}</w:p>`)).join('')
  const styles = Object.entries(kinds).map(([id, x]) => `<w:style w:type="paragraph" w:styleId="${id}"><w:name w:val="${x.name}"/><w:qFormat/><w:pPr>${x.keep ? '<w:keepNext/>' : ''}${x.indent ? '<w:tabs><w:tab w:val="left" w:pos="360"/></w:tabs>' : ''}<w:spacing w:before="${x.before ?? 0}" w:after="${x.after}"${x.look?.line ? ` w:line="${x.look.line}" w:lineRule="${x.look.exact ? 'exact' : 'auto'}"` : ''}/>${x.indent ? '<w:ind w:left="360" w:hanging="360"/>' : x.look?.indent ? `<w:ind w:firstLineChars="${Math.round(x.look.indent * 100)}" w:firstLine="${Math.round(x.look.indent * x.size * 10)}"/>` : ''}${x.look?.center ? '<w:jc w:val="center"/>' : ''}${x.level === undefined ? '' : `<w:outlineLvl w:val="${x.level}"/>`}</w:pPr><w:rPr>${x.look?.font ? fonts(x.look.font, 'Times New Roman') : fonts()}${x.bold ? '<w:b/>' : ''}${x.color ? `<w:color w:val="${x.color}"/>` : ''}<w:sz w:val="${x.size}"/><w:szCs w:val="${x.size}"/></w:rPr></w:style>`).join('')
  return zip([
    ['[Content_Types].xml', `${XML}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/></Types>`],
    ['_rels/.rels', `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL}/officeDocument" Target="word/document.xml"/></Relationships>`],
    ['word/_rels/document.xml.rels', `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL}/styles" Target="styles.xml"/></Relationships>`],
    ['word/styles.xml', `${XML}<w:styles ${W}><w:docDefaults><w:rPrDefault><w:rPr>${fonts()}<w:lang w:val="en-US" w:eastAsia="zh-CN"/></w:rPr></w:rPrDefault></w:docDefaults>${styles}</w:styles>`],
    ['word/document.xml', `${XML}<w:document ${W}><w:body>${body}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="${top}" w:right="${right}" w:bottom="${bottom}" w:left="${left}" w:header="720" w:footer="720" w:gutter="0"/></w:sectPr></w:body></w:document>`],
  ])
}

const TAG: Record<Kind, string> = { title: 'h1', meta: 'p', h1: 'h2', h2: 'h3', h3: 'h4', p: 'p', bullet: 'li', todo: 'li', done: 'li', who: 'p', said: 'p', dst: 'p', cell: 'p' }

export function html(s: Session, scope: Scope = 'both'): string {
  let list = ''
  let body = ''
  for (const b of blocks(s, scope)) {
    const now = TAG[b.kind] === 'li' ? (b.kind === 'done' ? 'todo' : b.kind) : ''
    if (list && list !== now) body += '</ul>\n'
    if (now && list !== now) body += `<ul class="${now}">\n`
    list = now
    if (b.fish) body += `<figure><figcaption>${escape(b.text)}</figcaption><ul>${b.fish.branches.map(x => `<li><b>${escape(x.label)}</b>${x.detail ? `<span>${escape(x.detail)}</span>` : ''}</li>`).join('')}</ul></figure>\n`
    else if (b.rows) body += `<table>${b.rows.map((r, i) => `<tr>${r.map((t, k) => { const h = b.top ? !i : !k; return `<${h ? 'th' : 'td'}>${escape(t).replace(/\n/g, '<br>')}</${h ? 'th' : 'td'}>` }).join('')}</tr>`).join('')}</table>\n`
    else if (b.text || b.lead) body += `<${TAG[b.kind]} class="${b.kind}">${b.lead ? `<b>${escape(b.lead)}</b>` : ''}${escape(b.text).replace(/\n/g, '<br>')}</${TAG[b.kind]}>\n`
  }
  if (list) body += '</ul>\n'
  return `<!DOCTYPE html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'"><title>${escape(displayTitle(s))}</title>
<style>:root{color-scheme:light dark;--ink:#15171c;--soft:#5a5f6b;--ground:#fff}@media(prefers-color-scheme:dark){:root{--ink:#eceef2;--soft:#a3a8b4;--ground:#1b1d22}}body{max-width:760px;margin:0 auto;padding:40px 20px 80px;background:var(--ground);color:var(--ink);font:16px/1.7 system-ui,"PingFang SC","Microsoft YaHei",sans-serif;overflow-wrap:anywhere}h1{font-size:28px;line-height:1.3;margin:0 0 4px}h2{font-size:21px;margin:40px 0 8px}h3{font-size:17px;margin:24px 0 4px}h4{font-size:16px;margin:12px 0 4px}p{margin:0 0 8px}ul{margin:0 0 12px;padding-left:22px}ul.todo{list-style:"☐ "}li.done{list-style:"☑ ";color:var(--soft)}.meta,.who,.dst{color:var(--soft)}.who{font-size:13px;margin:16px 0 0}.said,.dst{margin:0}table{border-collapse:collapse;width:100%;margin:0 0 14px}th,td{border:1px solid color-mix(in srgb,var(--soft) 45%,transparent);padding:6px 10px;text-align:left;vertical-align:top}th{white-space:nowrap}figure{--bone:#1fafa5;--card:color-mix(in srgb,var(--soft) 9%,transparent);margin:14px 0 18px;display:flex;flex-direction:column;align-items:center;break-inside:avoid;print-color-adjust:exact;-webkit-print-color-adjust:exact}figcaption{padding:7px 16px;border-radius:7px;background:color-mix(in srgb,var(--bone) 18%,transparent);font-weight:700;text-align:center}figure ul{box-sizing:border-box;width:100%;margin:0;padding:22px 0 8px;list-style:none;display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px 44px;background:linear-gradient(var(--bone),var(--bone)) center/2px 100% no-repeat}figure li{position:relative;align-content:center;padding:8px 12px;border-radius:7px;background:var(--card);font-size:15px;line-height:1.6}figure li::after{content:"";position:absolute;top:50%;left:100%;width:29px;height:2px;background:var(--bone);transform-origin:0 50%;transform:rotate(-40deg)}figure li:nth-child(even)::after{left:auto;right:100%;transform-origin:100% 50%;transform:rotate(40deg)}figure span{display:block;color:var(--soft)}${scope !== 'transcript' && s.notes?.layout ? 'h1{text-align:center;margin-bottom:20px}' : ''}</style></head><body>
${body}</body></html>
`
}
