import type { NoteItem, Session } from './models.ts'
import { shownNotes } from './notes.ts'

const plain = (t: string): string => t.toLowerCase().replace(/[\s\p{P}\p{S}]+/gu, '')
const pairs = (t: string): string[] => { const s = plain(t); return s.length < 2 ? [s] : Array.from({ length: s.length - 1 }, (_, i) => s.slice(i, i + 2)) }

export const SAME = 0.6

export function alike(a: string, b: string): number {
  const x = pairs(a)
  const y = pairs(b)
  const left = [...y]
  let same = 0
  for (const p of x) { const i = left.indexOf(p); if (i >= 0) { same++; left.splice(i, 1) } }
  return 2 * same / (x.length + y.length)
}

export const isDone = (s: Session, n: number): boolean => { const t = s.notes?.todos[n]?.text; return t !== undefined && !!s.web?.done?.includes(t) }

export function tickText(s: Session, text: string, on: boolean): Session {
  const done = (s.web?.done ?? []).filter(t => t !== text)
  if (on) done.push(text)
  return { ...s, web: { ...s.web, done: done.length ? done : undefined } }
}

export function carry(done: string[] | undefined, todos: NoteItem[]): string[] | undefined {
  if (!done?.length) return undefined
  const free = todos.map(t => t.text)
  const out: string[] = []
  const take = (find: (t: string) => string | undefined, from: string[]) => from.filter(d => { const t = find(d); if (t === undefined) return true; free.splice(free.indexOf(t), 1); out.push(t); return false })
  const rest = take(d => free.find(t => t === d), done)
  take(d => { const best = free.map(t => [alike(d, t), t] as const).sort((a, b) => b[0] - a[0])[0]; return best && best[0] >= SAME ? best[1] : undefined }, rest)
  return out.length ? out : undefined
}

export interface Todo { sid: string; n: number; raw: string; text: string; owner?: string; due?: string; t?: number; done: boolean }
export const todoKey = (sid: string, text: string): string => `${sid}|${text}`
export const todosOf = (s: Session): Todo[] => (shownNotes(s)?.todos ?? []).map((i, n) => ({ sid: s.id, n, raw: s.notes!.todos[n].text, text: i.text, owner: i.owner, due: i.due, t: i.t, done: isDone(s, n) }))
export const owners = (list: Todo[]): string[] => [...new Set(list.flatMap(t => (t.owner ?? '').split(/[、,，/和]/)).map(x => x.trim()).filter(x => x && !/^(说话人|未识别|对方)/.test(x)))].sort((a, b) => a.localeCompare(b, 'zh'))
