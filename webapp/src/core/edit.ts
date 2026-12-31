import type { Fishbone, NoteItem, Notes, NoteTerm, NoteTopic, Session } from './models.ts'

export interface EditItem { key: number; was?: NoteItem; head: string; text: string; owner: string; due: string; cells?: string[] }
export interface EditTopic { key: number; was?: NoteTopic; title: string; summary: string; points: { key: number; text: string; t: number | null }[]; fishbone?: Fishbone }
export interface EditTerm { key: number; was?: NoteTerm; name: string; note: string }
export interface Draft { heading: string; summary: string; info: Record<string, string>; topics: EditTopic[]; terms: EditTerm[]; lists: Record<string, EditItem[]> }

export const CONCLUSIONS = '#conclusions'
export const TODOS = '#todos'

let last = 0
const key = (): number => ++last

const item = (was: NoteItem): EditItem => ({ key: key(), was, head: was.head ?? '', text: was.text, owner: was.owner ?? '', due: was.due ?? '', cells: was.cells && [...was.cells] })
export const newItem = (columns?: number): EditItem => ({ key: key(), head: '', text: '', owner: '', due: '', cells: columns ? Array<string>(columns).fill('') : undefined })
export const newTopic = (): EditTopic => ({ key: key(), title: '', summary: '', points: [] })
export const newPoint = (): EditTopic['points'][number] => ({ key: key(), text: '', t: null })
export const newTerm = (): EditTerm => ({ key: key(), name: '', note: '' })

export function startEdit(n: Notes): Draft {
  const lists: Draft['lists'] = { [CONCLUSIONS]: n.conclusions.map(item), [TODOS]: n.todos.map(item) }
  for (const p of n.layout?.parts ?? []) if (!p.todo) lists[p.title] = []
  for (const s of n.sections ?? []) lists[s.title] = s.items.map(item)
  return {
    heading: n.heading ?? '', summary: n.summary, info: { ...n.info }, lists,
    topics: n.topics.map(was => ({ key: key(), was, title: was.title, summary: was.summary, points: was.points.map((text, i) => ({ key: key(), text, t: was.pointTimes?.[i] ?? null })), fishbone: was.fishbone && { ...was.fishbone, branches: was.fishbone.branches.map(b => ({ ...b })) } })),
    terms: n.terms.map(was => ({ key: key(), was, name: was.name, note: was.note })),
  }
}

function itemOf(e: EditItem): NoteItem | undefined {
  const [head, owner, due] = [e.head, e.owner, e.due].map(x => x.trim() || undefined)
  const cells = e.cells?.map(c => c.trim())
  let text = e.text.trim()
  if (cells) {
    const old = e.was?.cells ?? []
    const same = old.findIndex(c => c && c === e.was?.text)
    if (!e.was || !old.every((c, i) => c === cells[i])) text = (same >= 0 ? cells[same] : '') || cells.filter(Boolean).join('，')
  }
  if (!text && !head) return undefined
  const was = e.was
  const changed = !was || was.text !== text || was.head !== head || was.owner !== owner || was.due !== due || JSON.stringify(was.cells) !== JSON.stringify(cells)
  return changed ? { ...was, text, head, owner, due, cells, support: Math.max(1, was?.support ?? 0) } : was
}

export function applyEdit(base: Session, d: Draft): { notes: Notes; done?: string[] } {
  const n = base.notes!
  const items = (name: string): NoteItem[] => (d.lists[name] ?? []).map(itemOf).filter(x => !!x)
  const done = new Set(base.web?.done)
  const kept: string[] = []
  for (const e of Object.values(d.lists).flat()) { const now = itemOf(e); if (now && e.was && done.has(e.was.text)) kept.push(now.text) }
  const names = n.layout ? n.layout.parts.filter(p => !p.todo).map(p => p.title) : (n.sections ?? []).map(s => s.title)
  const topics = d.topics.map((t): NoteTopic | undefined => {
    const points = t.points.map(p => ({ ...p, text: p.text.trim() })).filter(p => p.text)
    const title = t.title.trim()
    if (!title && !t.summary.trim() && !points.length) return undefined
    const branches = t.fishbone?.branches.filter(b => b.label.trim() || b.detail.trim())
    return { start: t.was?.start ?? d.topics.slice(0, d.topics.indexOf(t)).findLast(x => x.was)?.was?.start ?? base.lines[0]?.t ?? 0, title, summary: t.summary.trim(), points: points.map(p => p.text), pointTimes: points.some(p => p.t !== null) ? points.map(p => p.t) : undefined, fishbone: t.fishbone && branches?.length ? { ...t.fishbone, branches } : undefined }
  }).filter(x => !!x)
  return {
    notes: {
      ...n, edited: true, summary: d.summary.trim(), heading: n.layout ? d.heading.trim() || undefined : n.heading, info: n.layout ? Object.fromEntries(Object.entries(d.info).map(([k, v]) => [k, v.trim()])) : n.info,
      topics, conclusions: items(CONCLUSIONS), todos: items(TODOS), sections: names.length ? names.map(title => ({ title, items: items(title) })) : undefined,
      terms: d.terms.filter(t => t.name.trim()).map(t => ({ heard: t.was?.heard ?? [], name: t.name.trim(), note: t.note.trim() })),
    },
    done: kept.length ? kept : undefined,
  }
}
