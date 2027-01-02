import { useState } from 'react'
import { useApp } from '../app/app.ts'
import { displayTitle } from '../core/models.ts'
import { moved } from '../core/series.ts'
import { owners, todoKey, todosOf, type Todo } from '../core/todos.ts'
import { Icon, Segmented } from './bits.tsx'
import { Empty } from './motion.tsx'

export function Todos({ onOpen }: { onOpen: (id: string, t?: number) => void }) {
  const app = useApp()
  const [show, setShow] = useState<'open' | 'done'>('open')
  const [who, setWho] = useState('')
  const [kept, setKept] = useState<Set<string>>(new Set())
  const key = (t: Todo) => todoKey(t.sid, t.raw)
  const on = moved(app.list)
  const all = app.list.filter(s => s.id !== app.live?.id).map(s => ({ s, todos: todosOf(s).filter(t => !on.has(key(t))) })).filter(g => g.todos.length)
  const names = owners(all.flatMap(g => g.todos))
  const groups = all.map(g => ({ ...g, todos: g.todos.filter(t => (t.done === (show === 'done') || kept.has(key(t))) && (!who || t.owner?.includes(who))) })).filter(g => g.todos.length)
  const mark = (t: Todo) => { setKept(new Set([...kept, key(t)])); app.mark(t.sid, t.raw, !t.done) }
  return <div className="scroll"><div className="todos">
    <header className="line"><h1>待办</h1><span className="grow" />
      {names.length > 1 && <select aria-label="负责人" value={who} onChange={e => setWho(e.target.value)}><option value="">所有人</option>{names.map(n => <option key={n}>{n}</option>)}</select>}
      <Segmented label="完成情况" value={show} options={[['open', '未完成'], ['done', '已完成']]} onChange={v => { setKept(new Set()); setShow(v) }} />
    </header>
    {groups.map(({ s, todos }) => { const d = new Date(s.startedAt); return <section className="card" key={s.id}>
      <h2><button type="button" onClick={() => onOpen(s.id)}>{displayTitle(s)}</button><small>{d.getMonth() + 1}月{d.getDate()}日</small></h2>
      <ul>{todos.map(t => <li key={t.n} className={`todo ${t.done ? 'done' : ''}`}>
        <button type="button" role="checkbox" aria-checked={t.done} aria-label={`做完了：${t.text}`} className="tick" onClick={() => mark(t)}><Icon name="check" size={14} /></button>
        <button type="button" className="note-text" title="看原话" onClick={() => onOpen(s.id, t.t)}><span className="what">{t.text}</span>{(t.owner || t.due) && <span className="owner">{[t.owner, t.due].filter(Boolean).join(' · ')}</span>}</button>
      </li>)}</ul>
    </section> })}
    {!groups.length && <Empty mood={all.length && show === 'open' ? 'done' : 'rest'}>{!all.length ? '写好纪要后，各场会议的待办会列在这里。' : who ? `${who}没有${show === 'done' ? '已完成' : '未完成'}的待办` : show === 'done' ? '暂时没有已完成的待办' : '都做完了'}</Empty>}
  </div></div>
}
