import { useState } from 'react'
import { useApp } from '../app/app.ts'
import { clock, displayTitle, type Session } from '../core/models.ts'
import { FOLLOW_TITLE, ready, shownFollow, fate, type Left } from '../core/series.ts'
import { todoKey } from '../core/todos.ts'
import { Icon, Modal } from './bits.tsx'
import { Cat } from './Cat.tsx'

const Tick = ({ text, on, onChange }: { text: string; on: boolean; onChange: (on: boolean) => void }) => <button type="button" role="checkbox" aria-checked={on} aria-label={`做完了：${text}`} className="tick" onClick={() => onChange(!on)}><Icon name="check" size={14} /></button>
const Who = ({ i }: { i: { owner?: string; due?: string } }) => (i.owner || i.due ? <span className="owner">{[i.owner, i.due].filter(Boolean).join(' · ')}</span> : null)

export function LeftList({ items }: { items: Left[] }) {
  const app = useApp()
  const [first] = useState(items)
  const key = (i: Left) => todoKey(i.sid, i.text)
  const has = (list: Left[], i: Left) => list.some(x => key(x) === key(i))
  const rows = [...first, ...items.filter(i => !has(first, i))]
  return <ul className="left">{rows.map(i => { const on = !has(items, i); return <li key={key(i)} className={`todo ${on ? 'done' : ''}`}><Tick text={i.show} on={on} onChange={v => app.mark(i.sid, i.text, v)} /><span className="note-text"><span className="what">{i.show}</span><Who i={i} /></span></li> })}</ul>
}

export function Followed({ s, onJump, onOpen }: { s: Session; onJump: (t: number) => void; onOpen: (id: string) => void }) {
  const app = useApp()
  const f = s.web?.follow
  const busy = app.catching.has(s.id)
  if (!f?.items.length && !busy) return null
  const from = f && app.get(f.from)
  const d = f && new Date(f.at)
  return <section className="follow"><h4>{FOLLOW_TITLE}{from && d && <button type="button" className="link" title={`打开「${displayTitle(from)}」`} onClick={() => onOpen(from.id)}>{d.getMonth() + 1}月{d.getDate()}日</button>}</h4>
    {busy && <p className="busy" role="status"><Cat mood="search" size={34} /><span className="shine">正在核对进展</span></p>}
    {f && <ul>{shownFollow(s).map(i => <li key={todoKey(i.sid, i.text)} className={`todo ${i.state === 'done' ? 'done' : ''}`}><Tick text={i.show} on={i.state === 'done'} onChange={on => app.mark(i.sid, i.text, on)} />
      <div><span className="note-text"><span className="what">{i.show}</span><Who i={i} /></span>
        <p className={`fate ${i.state}`}><b>{fate(i)}</b>{i.state !== 'silent' && i.note && (i.t === undefined ? i.note : <button type="button" title={`回到 ${clock(i.t)} 的原话`} onClick={() => onJump(i.t!)}>{i.note}<small>{clock(i.t)}</small></button>)}</p></div></li>)}</ul>}
  </section>
}

export function AfterSelect({ value, onChange, before }: { value: string; onChange: (id: string) => void; before?: Session }) {
  const app = useApp()
  const all = app.list.filter(x => ready(x) && x.id !== before?.id && (!before || x.startedAt < before.startedAt))
  const list = all.filter((x, i) => i < 30 || x.id === value)
  return <select aria-label="接着哪场会" value={value} onChange={e => onChange(e.target.value)}><option value="">不接着</option>{list.map(x => { const d = new Date(x.startedAt); const t = displayTitle(x); const date = `${d.getMonth() + 1}月${d.getDate()}日`; return <option key={x.id} value={x.id}>{t.includes(date) ? t : `${date} ${t}`}</option> })}</select>
}

export function AfterModal({ s, onClose }: { s: Session; onClose: () => void }) {
  const app = useApp()
  const now = app.priorOf(s)?.id ?? ''
  const [id, setId] = useState(now)
  return <Modal title="接着哪场会" onClose={onClose}>
    <p className="body">选好后，喵记会核对那场会留下的事，在纪要里写明哪些做完了、哪些还没有。</p>
    <AfterSelect value={id} onChange={setId} before={s} />
    <footer><button type="button" onClick={onClose}>取消</button><button type="button" className="primary" onClick={() => { if (id !== now || !s.web?.follow) void app.follow(s.id, id).catch(app.fail); onClose() }}>确定</button></footer>
  </Modal>
}
