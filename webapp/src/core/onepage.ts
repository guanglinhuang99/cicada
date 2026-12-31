import { timeline } from './due.ts'
import { docTitle, header, itemText } from './export.ts'
import { escape, FIGURES, fishHtml, lined, timesHtml } from './figures.ts'
import { bullet, factsOf, grid, outline } from './layout.ts'
import { displayTitle, type NoteItem, type Session } from './models.ts'
import { orderOf, shortenedTitle, shownNotes } from './notes.ts'
import { isDone } from './todos.ts'

export interface Piece { id: string; name: string; html: string; on: boolean; unsure: string[] }

const WIDTH = 560
const SCALE = 2.5
const unsure = (items: NoteItem[]): string[] => items.filter(i => !i.support).map(i => itemText(i))
const bullets = (items: NoteItem[]): string => `<ul class="dots">${items.map(i => `<li>${lined(itemText(i))}</li>`).join('')}</ul>`
const ticks = (items: NoteItem[], done: (n: number) => boolean): string => `<dl class="times plain">${items.map((i, k) => `<dd${done(k) ? ' class="done"' : ''}>${lined(itemText(i))}</dd>`).join('')}</dl>`

export function pieces(s: Session): Piece[] {
  const n = shownNotes(s)
  if (!n) return []
  const done = (i: number) => isDone(s, i)
  const out: Piece[] = []
  const add = (id: string, name: string, html: string, on: boolean, doubts: string[] = [], heading = name) => out.push({ id, name, html: `<section>${heading && `<h2>${escape(heading)}</h2>`}${html}</section>`, on, unsure: doubts })
  if (n.layout) {
    outline(n).forEach((p, k) => {
      if (!p.items.length) return
      const rows = p.columns && grid(p, done)
      const html = rows ? `<table>${rows.map((r, i) => `<tr>${r.map(t => `<${i ? 'td' : 'th'}>${lined(t)}</${i ? 'td' : 'th'}>`).join('')}</tr>`).join('')}</table>`
        : p.todo ? ticks(p.items, done) : p.style === 'bullets' ? bullets(p.items) : p.items.map((i, j) => `<p>${lined(bullet(p.style, j) + itemText(i))}</p>`).join('')
      add(`part${k}`, p.title || (p.todo ? '待办' : '正文'), html, true, unsure(p.items), p.title)
    })
    return out
  }
  if (n.summary) add('summary', '摘要', `<p class="lead">${lined(n.summary)}</p>`, true, [], '')
  for (const part of orderOf(n)) {
    if (part === '#topics') {
      const fish = n.topics.flatMap(t => t.fishbone ?? [])
      if (fish.length) add('causes', '原因分析', fish.map(fishHtml).join(''), true, fish.flatMap(f => f.branches.filter(b => !b.support).map(b => b.label)))
      if (n.topics.length) add('topics', '议题', `<ol>${n.topics.map(t => `<li><b>${escape(shortenedTitle(t.title))}</b>${t.summary ? `<span>${lined(t.summary)}</span>` : ''}</li>`).join('')}</ol>`, !n.conclusions.length && !fish.length)
    } else if (part === '#conclusions') { if (n.conclusions.length) add('conclusions', '结论', bullets(n.conclusions), true, unsure(n.conclusions)) } else if (part === '#todos') {
      const stops = timeline(n.todos, s.startedAt)
      if (n.todos.length) add('todos', '待办', stops ? timesHtml(stops, done) : ticks(n.todos, done), true, unsure(n.todos))
    } else if (part !== '#terms') {
      const items = n.sections?.find(x => x.title === part)?.items ?? []
      if (items.length) add(part, part, bullets(items), false, unsure(items))
    }
  }
  const rank = ['summary', 'conclusions', 'causes', 'todos']
  const at = (p: Piece) => { const i = rank.indexOf(p.id); return i < 0 ? rank.length : i }
  return out.sort((a, b) => at(a) - at(b))
}

const CSS = `*{box-sizing:border-box}.page{--soft:#6b5b4d;width:${WIDTH}px;padding:34px 34px 30px;background:#fff;color:#26170e;font:17px/1.65 system-ui,"PingFang SC","Microsoft YaHei",sans-serif;overflow-wrap:anywhere}.page h1{margin:0;font-size:28px;line-height:1.35}.page .meta{margin:4px 0 0;color:var(--soft);font-size:14px}.page header{padding-bottom:18px;border-bottom:2px solid #0b7b77}.page section{margin-top:22px}.page h2{margin:0 0 8px;font-size:18px;color:#0b6f6b}.page p{margin:0 0 6px}.page .lead{margin:0}.page ul.dots,.page ol{margin:0;padding-left:24px}.page .dots li,.page ol li{margin-bottom:5px}.page .dots ::marker,.page ol ::marker{color:#0b7b77;font-weight:700}.page ol span{display:block;color:var(--soft);font-size:16px}.page table{width:100%;border-collapse:collapse;font-size:15px}.page th,.page td{border:1px solid #eae3d9;padding:6px 9px;text-align:left;vertical-align:top}.page th{background:#eef8f6;white-space:nowrap}.page td:not(:first-child){min-width:76px}${FIGURES}.page .fish{--card:#faf7f2;margin:0 0 14px}.page .times{margin-bottom:0}.page .plain{border:0;margin:0;padding:0}`

export function pageHtml(s: Session, chosen: Piece[]): string {
  const n = shownNotes(s)
  const facts = n?.layout ? factsOf(n, n.layout.head).filter(([k, v]) => n.info?.[k] && v).map(([k, v]) => `<p class="meta">${escape(k)}：${lined(v)}</p>`).join('') : ''
  return `<div xmlns="http://www.w3.org/1999/xhtml" class="page"><style>${CSS}</style><header><h1>${escape(n?.layout ? docTitle(s, n) : displayTitle(s))}</h1>${facts || `<p class="meta">${escape(header(s))}</p>`}</header>${chosen.map(p => p.html).join('')}</div>`
}

export async function draw(page: string): Promise<Blob> {
  const host = document.createElement('div')
  host.style.cssText = 'position:fixed;left:-9999px;top:0;color-scheme:light'
  host.attachShadow({ mode: 'open' }).innerHTML = page
  document.body.append(host)
  const height = Math.ceil(host.shadowRoot!.querySelector('.page')!.getBoundingClientRect().height)
  host.remove()
  const scale = Math.min(SCALE, 16000 / height)
  const img = new Image()
  img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH * scale}" height="${height * scale}" viewBox="0 0 ${WIDTH} ${height}"><foreignObject width="${WIDTH}" height="${height}">${page}</foreignObject></svg>`)}`
  await img.decode()
  const c = document.createElement('canvas')
  c.width = Math.round(WIDTH * scale)
  c.height = Math.round(height * scale)
  const g = c.getContext('2d')!
  g.fillStyle = '#fff'
  g.fillRect(0, 0, c.width, c.height)
  g.drawImage(img, 0, 0, c.width, c.height)
  return new Promise((ok, no) => c.toBlob(b => (b ? ok(b) : no(new Error('没能画出图片'))), 'image/png'))
}
