import { createContext, useContext, useEffect, useRef, useState } from 'react'
import { useApp } from '../app/app.ts'
import { applyEdit, CONCLUSIONS, newFollowed, newItem, newPoint, newTerm, newTopic, startEdit, TODOS, type EditItem } from '../core/edit.ts'
import { BLANK, counted } from '../core/layout.ts'
import type { Session } from '../core/models.ts'
import { namesIn, orderOf } from '../core/notes.ts'
import { renamer, retag } from '../core/speakers.ts'
import { shown } from '../core/correction.ts'
import { FOLLOW_TITLE } from '../core/series.ts'
import { swapsOf, type Swap } from '../core/spread.ts'
import { Icon, IconButton } from './bits.tsx'

const same = (t: string): string => t
const Typed = createContext<Map<object, [string, string]>>(new Map())

function Field({ raw, name, back, label, onChange, onEnter, focus, big, hint }: { raw: string; name: (t: string) => string; back: (raw: string, t: string) => string; label: string; onChange: (t: string) => void; onEnter?: () => void; focus?: boolean; big?: boolean; hint?: string }) {
  const [first] = useState(() => ({ raw, shown: name(raw) }))
  const box = useRef<HTMLTextAreaElement>(null)
  const typed = useContext(Typed)
  useEffect(() => {
    if (!focus) return
    const b = box.current!
    b.focus()
    const at = b.value.indexOf(BLANK)
    if (at >= 0) b.setSelectionRange(at, at + BLANK.length)
  }, [])
  return <textarea ref={box} rows={1} className={big ? 'big' : ''} aria-label={label} placeholder={hint ?? label} defaultValue={first.shown} onChange={e => { typed.set(box, [first.shown, e.target.value]); onChange(e.target.value === first.shown ? first.raw : back(first.raw, e.target.value)) }}
    onKeyDown={e => { if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing || (big && !onEnter)) return; e.preventDefault(); onEnter?.() }} />
}

export function EditNotes({ s, focus, onClose }: { s: Session; focus?: string; onClose: (swaps?: Swap[]) => void }) {
  const app = useApp()
  const [base] = useState(s)
  const [d] = useState(() => startEdit(s.notes!, s.web?.follow))
  const [who] = useState(() => namesIn(s))
  const [name] = useState(() => renamer(who))
  const back = (raw: string, t: string) => retag(raw, t, who)
  const [, draw] = useState(0)
  const [touched, setTouched] = useState(false)
  const [added, setAdded] = useState(0)
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const put = () => { if (timer.current === undefined) return; clearTimeout(timer.current); timer.current = undefined; const r = applyEdit(base, d); app.mutate(base.id, x => ({ ...x, notes: r.notes, web: { ...x.web, done: r.done, ...(r.follow ? { follow: r.follow } : {}) } })) }
  const change = (f: () => void, redraw = false) => { f(); setTouched(true); if (redraw) draw(n => n + 1); clearTimeout(timer.current); timer.current = setTimeout(put, 400) }
  useEffect(() => { addEventListener('pagehide', put, true); return () => { removeEventListener('pagehide', put, true); put() } }, [])
  const [typed] = useState(() => new Map<object, [string, string]>())
  const finish = () => {
    const corpus = s.lines.map(shown).join('\n')
    const swaps = [...typed.values()].flatMap(([a, b]) => swapsOf(a, b, { words: app.fixes.words(), corpus })).filter(w => w.slip)
    onClose(swaps.filter((w, i) => swaps.findIndex(x => x.from === w.from) === i))
  }
  const undo = () => { clearTimeout(timer.current); timer.current = undefined; app.mutate(base.id, x => ({ ...x, notes: base.notes, web: { ...x.web, done: base.web?.done, ...(base.web?.follow ? { follow: base.web.follow } : {}) } })); onClose() }
  const add = <T extends { key: number }>(list: T[], x: T, after = list.length - 1) => { setAdded(x.key); change(() => list.splice(after + 1, 0, x), true) }
  const drop = <T,>(list: T[], x: T) => change(() => list.splice(list.indexOf(x), 1), true)
  const Remove = ({ what, onClick }: { what: string; onClick: () => void }) => <IconButton icon="trash" label={`删除${what}`} onClick={onClick} />

  const list = (key: string, title: string, o: { columns?: string[]; head?: boolean; todo?: boolean; big?: boolean } = {}) => {
    const items = d.lists[key] ??= []
    const more = (after?: number) => add<EditItem>(items, newItem(o.columns?.length), after)
    return <section key={key}><h4>{title}</h4><ul>{items.map((i, k) => <li key={i.key}>
      <div className="fields">
        {o.columns ? o.columns.map((c, j) => counted(c) ? null : <label key={c}><span>{c}</span><Field raw={i.cells?.[j] ?? ''} name={name} back={back} label={c} focus={i.key === added && j === o.columns!.findIndex(x => !counted(x))} onChange={t => change(() => { (i.cells ??= o.columns!.map(() => ''))[j] = t })} /></label>) : <>
          {(o.head || i.head) && <Field raw={i.head} name={name} back={back} label={`${title}第 ${k + 1} 条的标题`} hint="标题" focus={i.key === added && o.head} onChange={t => change(() => { i.head = t })} />}
          <Field raw={i.text} name={name} back={back} label={`${title}第 ${k + 1} 条`} hint="内容" big={o.big} focus={i.key === added && !o.head} onChange={t => change(() => { i.text = t })} onEnter={o.big ? undefined : () => more(k)} />
          {o.todo && <div className="line"><Field raw={i.owner} name={name} back={back} label={`${title}第 ${k + 1} 条的负责人`} hint="负责人" onChange={t => change(() => { i.owner = t })} /><Field raw={i.due} name={name} back={back} label={`${title}第 ${k + 1} 条的期限`} hint="期限" onChange={t => change(() => { i.due = t })} /></div>}
        </>}
      </div>
      <Remove what={`${title}第 ${k + 1} 条`} onClick={() => drop(items, i)} />
    </li>)}</ul><button type="button" className="add" aria-label={`${title}加一条`} onClick={() => more()}><Icon name="plus" size={14} />{title === '结论' || title === '待办' ? `加${title}` : '加一条'}</button></section>
  }

  const facts = (labels: string[]) => labels.length > 0 && <div className="fields">{labels.map(k => <label key={k}><span>{k}</span><Field raw={d.info[k] ?? ''} name={name} back={back} label={k} hint={BLANK} focus={focus === k} onChange={t => change(() => { d.info[k] = t })} /></label>)}</div>
  const l = base.notes!.layout
  return <Typed value={typed}><div className="notes editing">
    <div className="notes-top"><h3>改纪要</h3><span className="grow" />{touched && <button type="button" onClick={undo}>撤销全部改动</button>}<button type="button" className="primary" onClick={finish}>完成</button></div>
    {l ? <>
      <Field raw={d.heading} name={name} back={back} label="纪要标题" big focus={focus === '#heading'} onChange={t => change(() => { d.heading = t })} onEnter={() => {}} />
      {facts(l.head)}
      {l.parts.map(p => list(p.todo ? TODOS : p.title, p.title, { columns: p.repeat ? undefined : p.columns, head: p.repeat, todo: p.todo, big: p.repeat || p.style === 'text' }))}
      {facts(l.foot)}
    </> : <>
      <section><h4>摘要</h4><Field raw={d.summary} name={name} back={back} label="摘要" big onChange={t => change(() => { d.summary = t })} /></section>
      {orderOf(base.notes!).map(part => {
        if (part === '#topics') return <section key={part}><h4>议题</h4>{d.topics.map((t, n) => <div className="edit-topic" key={t.key}>
          <div className="line"><Field raw={t.title} name={name} back={back} label={`议题 ${n + 1} 的标题`} hint="议题" focus={t.key === added} onChange={x => change(() => { t.title = x })} /><Remove what={`议题 ${n + 1}`} onClick={() => drop(d.topics, t)} /></div>
          <Field raw={t.summary} name={name} back={back} label={`议题 ${n + 1} 的概括`} hint="概括" big onChange={x => change(() => { t.summary = x })} />
          <ul>{t.points.map((p, k) => <li key={p.key}><div className="fields"><Field raw={p.text} name={name} back={back} label={`议题 ${n + 1} 的要点 ${k + 1}`} hint="要点" focus={p.key === added} onChange={x => change(() => { p.text = x })} onEnter={() => add(t.points, newPoint(), k)} /></div><Remove what={`要点 ${k + 1}`} onClick={() => drop(t.points, p)} /></li>)}
            {t.fishbone && <li><div className="fields"><Field raw={t.fishbone.question} name={name} back={back} label={`议题 ${n + 1} 的鱼骨图问题`} hint="为什么" onChange={x => change(() => { t.fishbone!.question = x })} /></div></li>}
            {t.fishbone?.branches.map((b, k) => <li key={`b${k}`}><div className="fields line"><Field raw={b.label} name={name} back={back} label={`议题 ${n + 1} 的原因 ${k + 1}`} hint="原因" onChange={x => change(() => { b.label = x })} /><Field raw={b.detail} name={name} back={back} label={`议题 ${n + 1} 的原因 ${k + 1} 的说明`} hint="说明" onChange={x => change(() => { b.detail = x })} /></div></li>)}</ul>
          <button type="button" className="add" onClick={() => add(t.points, newPoint())}><Icon name="plus" size={14} />加要点</button>
        </div>)}<button type="button" className="add" onClick={() => add(d.topics, newTopic())}><Icon name="plus" size={14} />加议题</button></section>
        if (part === '#conclusions') return list(CONCLUSIONS, '结论')
        if (part === '#todos') return list(TODOS, '待办', { todo: true })
        if (part === '#terms') return <section key={part}><h4>人名和术语</h4><ul>{d.terms.map((t, k) => <li key={t.key}><div className="fields line"><Field raw={t.name} name={name} back={back} label={`术语 ${k + 1}`} hint="名称" focus={t.key === added} onChange={x => change(() => { t.name = x })} /><Field raw={t.note} name={name} back={back} label={`术语 ${k + 1} 的说明`} hint="说明" onChange={x => change(() => { t.note = x })} /></div><Remove what={`术语 ${k + 1}`} onClick={() => drop(d.terms, t)} /></li>)}</ul><button type="button" className="add" onClick={() => add(d.terms, newTerm())}><Icon name="plus" size={14} />加一条</button></section>
        return d.lists[part] || base.notes!.sections?.some(x => x.title === part) ? list(part, part) : null
      })}
    </>}
    {base.web?.follow && <section><h4>{FOLLOW_TITLE}</h4><ul>{d.follow.map((i, k) => { const which = `${FOLLOW_TITLE}第 ${k + 1} 条`; return <li key={i.key}>
      <div className="fields">
        <Field raw={i.show} name={same} back={(_, t) => t} label={which} hint="内容" focus={i.key === added} onChange={t => change(() => { i.show = t })} onEnter={() => add(d.follow, newFollowed(), k)} />
        <div className="line"><Field raw={i.owner} name={same} back={(_, t) => t} label={`${which}的负责人`} hint="负责人" onChange={t => change(() => { i.owner = t })} /><Field raw={i.due} name={same} back={(_, t) => t} label={`${which}的期限`} hint="期限" onChange={t => change(() => { i.due = t })} /></div>
        <Field raw={i.note} name={name} back={back} label={`${which}的进展`} hint="进展" onChange={t => change(() => { i.note = t })} />
      </div>
      <Remove what={which} onClick={() => drop(d.follow, i)} />
    </li> })}</ul><button type="button" className="add" aria-label={`${FOLLOW_TITLE}加一条`} onClick={() => add(d.follow, newFollowed())}><Icon name="plus" size={14} />加一条</button></section>}
  </div></Typed>
}
