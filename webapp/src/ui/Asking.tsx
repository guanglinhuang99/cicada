import { ReportButton } from './Report.tsx'
import { useState } from 'react'
import { useApp, type Question } from '../app/app.ts'
import { cited, hiding, isNone, read, type Ref } from '../core/ask.ts'
import { clock, displayTitle, type Session } from '../core/models.ts'
import { Icon, IconButton } from './bits.tsx'
import { Cat } from './Cat.tsx'
import { Empty } from './motion.tsx'

const EVERY = '*'
type Jump = (id: string, t: number) => void

function Source({ r, here, onJump }: { r: Ref; here?: string; onJump: Jump }) {
  const app = useApp()
  const s = app.get(r.sid)
  if (!s) return null
  const d = new Date(s.startedAt)
  return <button type="button" className="source" title={`看「${displayTitle(s)}」${clock(r.t)} 的原话`} onClick={() => onJump(r.sid, r.t)}>{r.sid !== here && `${d.getMonth() + 1}月${d.getDate()}日 `}{clock(r.t)}</button>
}

function Answer({ x, scope, onJump }: { x: Question; scope: string; onJump: Jump }) {
  const app = useApp()
  const none = isNone(x.text)
  const blocks = none || (x.state === 'asking' && hiding(x.text)) ? [] : read(x.text, x.refs)
  return <article className="answer">
    <header><b>{x.q}</b><IconButton icon="close" label={x.state === 'asking' ? '停止' : '去掉这条'} onClick={() => app.dropQuestion(scope, x.id)} /></header>
    {blocks.map((b, i) => <p key={i} className={b.point ? 'point' : ''}>{b.bits.map((y, k) => ('ref' in y ? <Source key={k} r={y.ref} here={x.all ? undefined : scope} onJump={onJump} /> : y.bold ? <b key={k}>{y.text}</b> : <span key={k}>{y.text}</span>))}</p>)}
    {x.state === 'asking' && !blocks.length && <p className="busy" role="status"><Cat mood="think" size={40} /><span className="shine">正在找答案</span></p>}
    {x.state === 'done' && none && <p>{x.all ? '开过的会里没有找到。' : '这场会里没有找到。'}{!x.all && app.list.some(s => s.id !== scope && s.lines.length) && <button type="button" className="link" onClick={() => { app.dropQuestion(scope, x.id); void app.question(scope, x.q, true) }}>在所有会议里找</button>}</p>}
    {x.state === 'done' && !none && !cited(blocks) && <p className="help">没有找到对应的原话，请自己核对。</p>}
    {x.state === 'failed' && <div className="alert"><p>{x.message}</p><button type="button" onClick={() => { app.dropQuestion(scope, x.id); void app.question(scope, x.q, x.all) }}>重试</button><ReportButton what={x.message ?? ''} /></div>}
  </article>
}

export function Asking({ s, onJump }: { s?: Session; onJump: Jump }) {
  const app = useApp()
  const scope = s?.id ?? EVERY
  const [text, setText] = useState('')
  const [wide, setAll] = useState(!s)
  const all = wide || !s?.lines.length
  const asked = app.questions.get(scope) ?? []
  const more = app.list.some(x => x.id !== s?.id && x.lines.length)
  const go = () => { if (!text.trim()) return; void app.question(scope, text, all); setText('') }
  return <div className="ask">
    <form className={asked.some(x => x.state === 'asking') ? 'beam' : ''} onSubmit={e => { e.preventDefault(); go() }}>
      {s && more && <select aria-label="在哪里找" value={all ? 'all' : 'one'} onChange={e => setAll(e.target.value === 'all')}><option value="one">这场会</option><option value="all">所有会议</option></select>}
      <input aria-label="提问" value={text} placeholder={s ? '想问什么' : '例如：上次说的敞口上限是多少'} onChange={e => setText(e.target.value)} />
      <button className="icon" aria-label="问" title="问" disabled={!text.trim()}><Icon name="send" /></button>
    </form>
    {!s && !asked.length && <div className="empty with-cat"><Cat mood="wave" size={170} /></div>}
    {asked.length > 0 && <div className="answers">{[...asked].reverse().map(x => <Answer key={x.id} x={x} scope={scope} onJump={onJump} />)}</div>}
  </div>
}

export function AskPage({ onOpen, onSettings }: { onOpen: Jump; onSettings: () => void }) {
  const app = useApp()
  return <div className="scroll"><div className="todos">
    <header className="line"><h1>提问</h1></header>
    {!app.ai ? <div className="notice"><p>填好 AI 接口后，可以向开过的会议提问。</p><button type="button" onClick={onSettings}>设置 AI 接口</button></div>
      : app.list.some(s => s.lines.length) ? <Asking onJump={onOpen} /> : <Empty mood="rest">开过会以后，可以在这里问会上说过的事。</Empty>}
  </div></div>
}
