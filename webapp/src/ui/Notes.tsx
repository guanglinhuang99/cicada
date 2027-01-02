import { ReportButton } from './Report.tsx'
import { useState, type ReactNode } from 'react'
import { useApp } from '../app/app.ts'
import { clock, type Fishbone, type Notes, type NoteItem, type NoteTopic, type Session } from '../core/models.ts'
import { OPEN_ITEMS, orderOf, shortenedTitle, shownNotes, templateOf, TEMPLATES } from '../core/notes.ts'
import { BLANK, bullet, factsOf, outline } from '../core/layout.ts'
import { timeline, type Stop } from '../core/due.ts'
import { isDone } from '../core/todos.ts'
import type { Swap } from '../core/spread.ts'
import { Confirm, Icon, IconButton } from './bits.tsx'
import { EditNotes } from './EditNotes.tsx'
import { Asking } from './Asking.tsx'
import { Followed } from './Left.tsx'
import { Cat } from './Cat.tsx'
import { Dial, useCheer } from './motion.tsx'
import { SpreadModal } from './Spread.tsx'
import { LearnTemplate } from './Templates.tsx'

const NUMBER = /((?<![A-Za-z]|说话人\s?\d*)[0-9０-９][0-9０-９,.，]*(?:\s?(?:%|％|亿元|万元|亿|万|元|个百分点|BP|bp|倍|天|个月|年|月|日))*)/g
const Rich = ({ text }: { text: string }) => <>{text.split(NUMBER).map((p, i) => (i % 2 ? <b className="num" key={i}>{p}</b> : p))}</>

const Fish = ({ f, draft, onJump }: { f: Fishbone; draft?: boolean; onJump: (t: number) => void }) => <figure className="fish" aria-label={`鱼骨图：${f.question || '为什么'}`}>
  <figcaption>{f.question || '为什么'}</figcaption>
  <ul>{f.branches.map((b, i) => <li key={i} className={!b.support && !draft ? 'thin' : ''}><Said t={b.t} weak={!b.support && !draft} onJump={onJump}><b>{b.label}</b>{b.detail && <span><Rich text={b.detail} /></span>}</Said></li>)}</ul>
</figure>

function Topic({ t, n, last, draft, onJump }: { t: NoteTopic; n: number; last: boolean; draft?: boolean; onJump: (t: number) => void }) {
  const [open, setOpen] = useState(last || !!t.fishbone)
  const more = t.points.length > 0 || t.fishbone
  return (
    <li className="topic">
      <button type="button" className="topic-head" aria-expanded={open} onClick={() => setOpen(!open)} disabled={!more}><i>{String(n).padStart(2, '0')}</i><b>{shortenedTitle(t.title)}</b>{more && <Icon name="down" size={13} />}</button>
      <button type="button" className="at" onClick={() => onJump(t.start)}>{clock(t.start)}</button>
      {t.summary && <p><Rich text={t.summary} /></p>}
      {open && <>
        {t.points.length > 0 && <ul>{t.points.map((p, i) => <li key={i}><Said t={t.pointTimes?.[i] ?? undefined} onJump={onJump}><Rich text={p} /></Said></li>)}</ul>}
        {t.fishbone && <Fish f={t.fishbone} draft={draft} onJump={onJump} />}
      </>}
    </li>
  )
}

const Said = ({ t, onJump, children, weak }: { t?: number; onJump: (t: number) => void; children: ReactNode; weak?: boolean }) =>
  t === undefined ? <span className="note-text">{children}{weak && <em className="weak">没找到原话</em>}</span> : <button type="button" className="note-text" title={`回到 ${clock(t)} 的原话`} onClick={() => onJump(t)}>{children}<small>{clock(t)}</small></button>

const Tick = ({ text, on, onChange }: { text: string; on: boolean; onChange: (on: boolean) => void }) => <button type="button" role="checkbox" aria-checked={on} aria-label={`做完了：${text}`} className="tick" onClick={() => onChange(!on)}><Icon name="check" size={14} /></button>

const Facts = ({ n, labels, box, draft, onFill }: { n: Notes; labels: string[]; box?: boolean; draft?: boolean; onFill?: (field: string) => void }) => (labels.length ? <dl className={`facts ${box ? 'boxed' : ''}`}>{factsOf(n, labels).filter(([, v]) => !draft || v !== BLANK).map(([k, v]) => <div key={k}><dt>{k}</dt><dd className={v === BLANK ? 'blank' : ''}>{v === BLANK && onFill ? <button type="button" className="fill" aria-label={`填写${k}`} onClick={() => onFill(k)}>{v}</button> : v}</dd></div>)}</dl> : null)

function Paper({ n, onJump, done, onDone, draft, onFill }: { n: Notes; onJump: (t: number) => void; done: (n: number) => boolean; onDone?: (n: number, on: boolean) => void; draft?: boolean; onFill?: (field: string) => void }) {
  const l = n.layout!
  return <article className="paper">
    {n.heading && <h2>{onFill && n.heading.includes(BLANK) ? <button type="button" className="fill" title="填写标题" onClick={() => onFill('#heading')}>{n.heading}</button> : n.heading}</h2>}
    <Facts n={n} labels={l.head} box={l.table} draft={draft} onFill={onFill} />
    {outline(n).filter(p => p.items.length || (p.title && !draft)).map((p, x) => <section key={x + p.title}>{p.title && <h4>{p.title}</h4>}
      {!p.items.length ? <p className="help">会上没有提到</p> : p.columns ? <div className="grid"><table><thead><tr>{p.todo && <th aria-label="做完了" />}{p.columns.map(c => <th key={c}>{c}</th>)}</tr></thead><tbody>{p.items.map((i, k) => <tr key={k} className={p.todo && done(k) ? 'done' : ''}>{p.todo && <td>{onDone && <Tick text={i.text} on={done(k)} onChange={on => onDone(k, on)} />}</td>}{i.cells!.map((c, j) => <td key={j} className={i.t === undefined ? '' : 'can'} title={i.t === undefined ? undefined : `回到 ${clock(i.t)} 的原话`} onClick={() => { if (i.t !== undefined && !getSelection()?.toString()) onJump(i.t) }}><span className="what">{c}</span></td>)}</tr>)}</tbody></table></div>
        : <ul className={p.style === 'bullets' && !p.todo ? 'dots' : ''}>{p.items.map((i, k) => <li key={k} className={p.todo && onDone ? `todo ${done(k) ? 'done' : ''}` : ''}>{p.todo && onDone && <Tick text={i.text} on={done(k)} onChange={on => onDone(k, on)} />}<Said t={i.t} weak={!i.support && !draft} onJump={onJump}><span className="what">{!p.todo && bullet(p.style, k)}{i.head && <b>{i.head}{!i.text || /[：:。]$/.test(i.head) ? '' : '：'}</b>}<Rich text={i.text} /></span>{(i.owner || i.due) && <span className="owner">{[i.owner, i.due].filter(Boolean).join(' · ')}</span>}</Said></li>)}</ul>}
    </section>)}
    <Facts n={n} labels={l.foot} draft={draft} onFill={onFill} />
  </article>
}

const Item = ({ i, k, due = i.due, done, onDone, draft, onJump }: { i: NoteItem; k: number; due?: string; done?: (n: number) => boolean; onDone?: (n: number, on: boolean) => void; draft?: boolean; onJump: (t: number) => void }) => <li className={onDone ? `todo ${done?.(k) ? 'done' : ''}` : ''}>{onDone && <Tick text={i.text} on={!!done?.(k)} onChange={on => onDone(k, on)} />}<Said t={i.t} weak={!i.support && !draft} onJump={onJump}><span className="what"><Rich text={i.text} /></span>{(i.owner || due) && <span className="owner">{[i.owner, due].filter(Boolean).join(' · ')}</span>}</Said></li>

const Items = ({ title, items, stops, onJump, box, done, onDone, draft }: { draft?: boolean; stops?: Stop[]; title: string; items: NoteItem[]; onJump: (t: number) => void; box?: boolean; done?: (n: number) => boolean; onDone?: (n: number, on: boolean) => void }) => (
  <section className={box ? 'note-card' : ''}><h4>{title}</h4>{stops ? <ol className="times">{stops.map(s => <li key={s.label}><h5>{s.label}</h5><ul>{s.items.map(x => <Item key={x.n} i={x.i} k={x.n} due={x.due ?? ''} {...{ done, onDone, draft, onJump }} />)}</ul></li>)}</ol> : items.length ? <ul>{items.map((i, k) => <Item key={k} {...{ i, k, done, onDone, draft, onJump }} />)}</ul> : <p className="help">会上没有提到</p>}</section>
)

export function NotesPanel({ s, onJump, onOpen, onSettings }: { s: Session; onJump: (t: number) => void; onOpen: (id: string, t?: number) => void; onSettings: () => void }) {
  const app = useApp()
  const st = app.notesState.get(s.id)
  const draft = st?.state === 'updating' ? st.draft : undefined
  const n = shownNotes(draft ? { ...s, notes: draft } : s)
  const live = app.live?.id === s.id
  const [learning, setLearning] = useState(false)
  const [editing, setEditing] = useState<{ focus?: string }>()
  const [again, setAgain] = useState<string>()
  const [swaps, setSwaps] = useState<Swap[]>()
  const mark = (i: number, on: boolean) => { const text = s.notes?.todos[i]?.text; if (text !== undefined) app.mark(s.id, text, on) }
  const busy = st?.state === 'updating'
  const cheer = useCheer(busy) && !!s.notes && !st && !live
  const templates = [...TEMPLATES, ...app.settings.templates]
  const current = templateOf(s.notes?.template ?? app.settings.template, app.settings.templates)
  const write = (id: string) => { app.set({ template: id }); void app.makeNotes(s.id, live ? 'fresh' : 'final', id) }
  const go = (id: string) => (s.notes?.edited ? setAgain(id) : write(id))
  const fill = live || busy ? undefined : (focus: string) => setEditing({ focus })
  if (editing && !live && s.notes) return <EditNotes s={s} focus={editing.focus} onClose={w => { setEditing(undefined); if (w?.length) setSwaps(w) }} />
  return (
    <div className="notes">
      <div className="notes-top">
        <h3>纪要</h3>{((busy && n) || cheer) && <Cat mood={cheer ? 'done' : 'write'} size={44} />}<span className="grow" />
        {(app.ai || n) && <><select aria-label="纪要模板" value={current.id} disabled={busy} onChange={e => { if (e.target.value === '+') setLearning(true); else if (n) go(e.target.value); else app.set({ template: e.target.value }) }}>{templates.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}{app.ai && <option value="+">＋ 用以前的纪要新建</option>}</select>
        {n && !live && <IconButton icon="edit" label="改纪要" disabled={busy || app.catching.has(s.id)} onClick={() => setEditing({})} />}
        {n && <IconButton icon="redo" label="重新生成纪要" disabled={busy || !s.lines.length} onClick={() => go(current.id)} />}</>}
      </div>
      {app.ai && (s.lines.length > 0 || live) && <Asking s={s} onJump={(id, t) => (id === s.id ? onJump(t) : onOpen(id, t))} />}
      {busy && (n ? <p className="busy"><span className="shine">{draft ? '正在写纪要' : '正在更新纪要'}</span></p> : <div className="busy big"><Dial /><span className="shine">正在写纪要</span></div>)}
      {st?.state === 'failed' && <div className="alert"><p>{st.message}</p>{st.kind === 'config' || st.kind === 'key' || st.kind === 'model' || st.kind === 'cors' ? <button type="button" onClick={onSettings}>去设置</button> : <button type="button" onClick={() => go(current.id)}>重试</button>}<ReportButton what={st.message} /></div>}
      {!n && !busy && !st && <div className="notes-empty">
        {!app.ai ? <><p>填好 AI 接口后，这里会自动写出摘要、议题、结论和待办。不填也可以照常录音和转写。</p><button type="button" onClick={onSettings}>设置 AI 接口</button></>
          : live ? <p>{{ live: '说上几句后，这里会开始写纪要。', after: '会议结束后，这里会自动写出纪要。', off: '会议结束后可以生成纪要。' }[app.settings.notesWhen]}</p>
            : s.lines.length ? <><Cat size={120} /><button type="button" className="primary" onClick={() => go(current.id)}>生成纪要</button></> : null}
      </div>}
      {n && n.layout && <Paper n={n} onJump={onJump} done={i => !draft && isDone(s, i)} onDone={draft ? undefined : mark} draft={!!draft} onFill={fill} />}
      {n && !n.layout && <>
        {n.summary && <p className="summary"><Rich text={n.summary} /></p>}
        {orderOf(n).map(part => {
          if (part === '#topics') return n.topics.length ? <section key={part}><h4>议题</h4><ol className="topics">{n.topics.map((t, i) => <Topic key={`${i}${draft ? '' : t.title}`} t={t} n={i + 1} last={!!draft || i === n.topics.length - 1} draft={!!draft} onJump={onJump} />)}</ol></section> : null
          if (part === '#conclusions') return n.conclusions.length ? <Items key={part} title="结论" items={n.conclusions} onJump={onJump} box draft={!!draft} /> : null
          if (part === '#todos') return n.todos.length ? <Items key={part} title="待办" items={n.todos} stops={draft ? undefined : timeline(n.todos, s.startedAt)} onJump={onJump} box done={i => isDone(s, i)} onDone={draft ? undefined : mark} draft={!!draft} /> : null
          if (part === '#terms') return n.terms.length ? <section key={part}><h4>人名和术语</h4><dl>{n.terms.map(t => <div key={t.name}><dt>{t.name}</dt><dd>{t.note}{!app.vocabulary.find(t.name) && <button type="button" className="link" onClick={() => { app.vocabulary.add([{ word: t.name, heard: t.heard, source: 'notes', fixes: 0 }]); app.say(`已把「${t.name}」加进词库`) }}>加进词库</button>}</dd></div>)}</dl></section> : null
          const sec = n.sections?.find(x => x.title === part)
          return sec && (sec.items.length || (!draft && part !== OPEN_ITEMS)) ? <Items key={part} title={part} items={sec.items} onJump={onJump} draft={!!draft} /> : null
        })}
      </>}
      <Followed s={s} onJump={onJump} onOpen={onOpen} />
      {again && <Confirm title="重新生成这份纪要？" text="你改过的内容会被新写的纪要替换，不能恢复。" action="重新生成" onClose={() => setAgain(undefined)} onYes={() => write(again)} />}
      {swaps && <SpreadModal s={s} swaps={swaps} onClose={() => setSwaps(undefined)} />}
      {learning && <LearnTemplate onClose={() => setLearning(false)} onUse={live || !s.lines.length ? undefined : go} />}
    </div>
  )
}
