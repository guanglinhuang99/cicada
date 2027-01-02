import { useMemo, useState } from 'react'
import { useApp } from '../app/app.ts'
import { clock, displayTitle, lengthText, pad, type Session } from '../core/models.ts'
import { matches, terms } from '../core/search.ts'
import { moved } from '../core/series.ts'
import { isDone, todoKey } from '../core/todos.ts'
import { shown } from '../core/correction.ts'
import { Icon, IconButton } from './bits.tsx'
import { Cat } from './Cat.tsx'

const DAY = 86400000
function group(s: Session, now: Date): string {
  const d = new Date(s.startedAt)
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()
  const t = d.getTime()
  if (t >= today) return '今天'
  if (t >= today - DAY) return '昨天'
  if (t >= today - ((now.getDay() + 6) % 7) * DAY) return '本周'
  return d.getFullYear() === now.getFullYear() ? `${d.getMonth() + 1}月` : `${d.getFullYear()}年${d.getMonth() + 1}月`
}

function when(s: Session): string {
  const d = new Date(s.startedAt)
  return `${d.getMonth() + 1}月${d.getDate()}日 ${pad(d.getHours())}:${pad(d.getMinutes())} · ${lengthText(s)}`
}

export function Sidebar({ onSettings, onImport, onNew, onPick, onTodos, onAsk, page }: { onAsk: () => void; onTodos: () => void; onSettings: () => void; onImport: () => void; onNew: () => void; onPick: (id: string, q?: string) => void; page: string | null }) {
  const app = useApp()
  const [query, setQuery] = useState('')
  const [hello, setHello] = useState(false)
  const q = query.trim()
  const found = useMemo(() => {
    if (!q) return undefined
    return app.list.flatMap(s => {
      const ts = terms(q, s.notes?.terms)
      const lines = s.lines.filter(l => matches(l, ts))
      const inNotes = s.notes && JSON.stringify([s.notes.summary, s.notes.topics, s.notes.conclusions, s.notes.todos, s.notes.sections, s.notes.heading, s.notes.info]).toLowerCase().includes(q.toLowerCase())
      return lines.length || inNotes || displayTitle(s).toLowerCase().includes(q.toLowerCase()) ? [{ s, line: lines[0], count: lines.length }] : []
    })
  }, [q, app.snapshot()])
  const left = useMemo(() => { const on = moved(app.list); return app.list.reduce((n, s) => n + (s.id === app.live?.id ? 0 : (s.notes?.todos ?? []).filter((t, i) => !isDone(s, i) && !on.has(todoKey(s.id, t.text))).length), 0) }, [app.snapshot()])
  const now = new Date()
  const groups: [string, Session[]][] = []
  for (const s of app.list) { if (s.id === app.live?.id) continue; const g = group(s, now); if (groups.at(-1)?.[0] === g) groups.at(-1)![1].push(s); else groups.push([g, [s]]) }
  const item = (s: Session, extra?: string) => {
    const job = app.jobs.get(s.id)
    return (
      <button type="button" key={s.id} className="record" aria-current={!page && app.selected === s.id} onClick={() => onPick(s.id, q || undefined)}>
        <b>{displayTitle(s)}</b><span>{job ? `${job.text}${job.done ? ` ${Math.round(job.done * 100)}%` : ''}` : extra ?? when(s)}</span>
      </button>
    )
  }
  return (
    <nav className="side" aria-label="会议">
      <div className="brand" onPointerEnter={() => setHello(true)} onPointerLeave={() => setHello(false)}><Cat size={54} pace={app.live && !hello ? Infinity : 2} mood={app.live ? (app.live.paused ? 'rest' : 'listen') : hello ? 'wave' : app.jobs.size ? 'write' : 'idle'} /><b>喵记</b><IconButton icon="left" label="隐藏左侧栏" className="hide-side" onClick={() => app.set({ hiddenList: true })} /></div>
      <label className="search"><Icon name="search" /><input type="search" placeholder="搜索会议" value={query} onChange={e => setQuery(e.target.value)} aria-label="搜索会议" /></label>
      <button type="button" className="new" onClick={onNew} disabled={!!app.live}><Icon name="plus" />新建会议</button>
      <button type="button" className="all-todos" aria-current={page === 'todos'} onClick={onTodos}><Icon name="check" />待办{left > 0 && <small>{left}</small>}</button>
      <button type="button" className="all-todos" aria-current={page === 'ask'} onClick={onAsk}><Icon name="chat" />提问</button>
      <div className="records">
        {app.live && !q && <button type="button" className="record live" aria-current={!page && app.selected === app.live.id} onClick={() => onPick(app.live!.id)}><b><i className="dot" />{displayTitle(app.live.session)}</b><span>正在进行 · {clock(app.live.time)}</span></button>}
        {found ? (found.length ? found.map(f => item(f.s, f.line ? `${f.count} 处 · ${shown(f.line).slice(0, 24)}` : undefined)) : <p className="empty">没有找到</p>)
          : groups.map(([g, list]) => <section key={g}><h3>{g}</h3>{list.map(s => item(s))}</section>)}
      </div>
      <div className="side-end">
        <button type="button" onClick={onImport}><Icon name="import" />导入</button>
        <button type="button" onClick={onSettings} aria-current={!!page && page !== 'todos' && page !== 'ask'}><Icon name="gear" />设置</button>
      </div>
    </nav>
  )
}
