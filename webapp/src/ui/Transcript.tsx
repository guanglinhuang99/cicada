import { memo, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { app, useApp } from '../app/app.ts'
import { clock, type Line, type LineFix, type Session, type Track } from '../core/models.ts'
import { apply, applied, core, label as fixLabel, shown } from '../core/correction.ts'
import { labels } from '../core/speakers.ts'
import { lineHits } from '../core/heard.ts'
import { spans, terms } from '../core/search.ts'
import { Icon, IconButton, Pop } from './bits.tsx'
import { player } from './player.ts'
import { hue, VoiceEditor } from './VoiceEditor.tsx'

interface Asked { voice?: number; lineId?: string; at: DOMRect }
type Show = 'both' | 'source' | 'target'

function Text({ line, find, hot, onFix }: { line: Line; find: string[]; hot: string[]; onFix: (f: LineFix, at: DOMRect) => void }) {
  const { text, marks } = apply(line.fixes, line.src)
  const hits = find.length ? spans(text, find) : []
  const heard = lineHits(line, hot)
  const cuts = [...new Set([0, text.length, ...marks.flat(), ...hits.flat(), ...heard.flatMap(h => [h.start, h.end])])].sort((a, b) => a - b)
  return <>{cuts.slice(1).map((end, i) => {
    const start = cuts[i]
    const part = text.slice(start, end)
    const fixed = marks.find(m => m[0] <= start && end <= m[1])
    const hit = hits.some(h => h[0] <= start && end <= h[1])
    const body = hit ? <mark>{part}</mark> : heard.some(h => h.start <= start && end <= h.end) ? <span className="hot">{part}</span> : part
    if (!fixed) return <span key={start}>{body}</span>
    const f = line.fixes!.find(x => applied(x) && x.to === text.slice(...fixed)) ?? line.fixes!.find(applied)!
    return <button type="button" className="fixed" key={start} title={`原来识别成：${f.from}`} onClick={e => { e.stopPropagation(); onFix(f, e.currentTarget.getBoundingClientRect()) }}>{body}</button>
  })}</>
}

function Editor({ sid, line, onDone }: { sid: string; line: Line; onDone: () => void }) {
  const [text, setText] = useState(shown(line))
  const s = app.get(sid)!
  const p = app.fixes.preview(s, line.id, text)
  const [everywhere, setEverywhere] = useState(true)
  const [learn, setLearn] = useState(true)
  const go = () => { if (p) app.applyFixes(sid, app.fixes.edit(s, line.id, text, everywhere && p.count > 1, learn && p.learn)); onDone() }
  return (
    <form className="editor" onSubmit={e => { e.preventDefault(); go() }} onClick={e => e.stopPropagation()}>
      <textarea autoFocus rows={Math.max(2, Math.ceil(text.length / 38))} value={text} onChange={e => setText(e.target.value)} aria-label="修改这段文字" onKeyDown={e => { if (e.key === 'Escape') onDone(); if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) go() }} />
      {shown(line) !== line.src && <p className="help">原始识别：{line.src}</p>}
      <div className="editor-end">
        {p?.swap && p.count > 1 && <label className="check"><input type="checkbox" checked={everywhere} onChange={e => setEverywhere(e.target.checked)} />全文 {p.count} 段都改</label>}
        {p?.learn && <label className="check"><input type="checkbox" checked={learn} onChange={e => setLearn(e.target.checked)} />以后「{p.heard}」都改成「{p.word}」</label>}
        <span className="grow" /><button type="button" onClick={onDone}>取消</button><button className="primary" disabled={!p}>保存</button>
      </div>
    </form>
  )
}

const LineView = memo(function LineView({ sid, line, name, number, head, says, show, find, hot, playing, editing, canPlay, onWho, onFix, onEdit }: {
  sid: string; line: Line; name: string; number?: number; head: boolean; says: boolean; show: Show; find: string[]; hot: string[]; playing: boolean; editing: boolean; canPlay: boolean
  onWho: (a: Asked) => void; onFix: (l: Line, f: LineFix, at: DOMRect) => void; onEdit: (id: string | null) => void
}) {
  const source = show !== 'target' || !line.dst
  const text = shown(line)
  const named = head && says
  const tone = line.speaker === 'me' ? 'me' : number ? `c${(number - 1) % 6}` : ''
  const time = <button type="button" className="time" disabled={!canPlay} title={canPlay ? '从这里播放' : undefined} onClick={() => void player.play(sid, line.t)}>{clock(line.t)}</button>
  return (
    <div id={`l-${line.id}`} className={`line-view ${named ? 'head' : ''} ${playing ? 'playing' : ''}`}>
      {named ? <span className={`face ${tone}`} aria-hidden="true">{initial(name)}</span> : time}
      <div className="said">
        {named && <button type="button" className={line.speaker === 'me' ? 'who me' : hue(number)} onClick={e => onWho({ voice: line.voice, lineId: line.id, at: e.currentTarget.getBoundingClientRect() })}>{name}</button>}{named && time}
        {editing ? <Editor sid={sid} line={line} onDone={() => onEdit(null)} /> : <div className={canPlay ? 'text can' : 'text'} onClick={() => { if (canPlay && !getSelection()?.toString()) void player.play(sid, line.t) }}>
          {source && <p className={line.dst && show === 'both' ? 'src' : ''}><Text line={line} find={find} hot={hot} onFix={(f, at) => onFix(line, f, at)} /></p>}
          {show !== 'source' && line.dst && line.dst !== text && <p className="dst">{line.dst}</p>}
        </div>}
      </div>
      {!editing && <span className="line-acts">{!named && <IconButton icon="person" label="这段是谁说的" onClick={e => onWho({ voice: line.voice, lineId: line.id, at: e.currentTarget.getBoundingClientRect() })} />}<IconButton icon="edit" label="修改文字" onClick={() => onEdit(line.id)} /></span>}
    </div>
  )
})

const GAP = 20
const initial = (name: string): string => name.match(/^说话人\s*(\d+)$/)?.[1] ?? [...name.trim()][0] ?? ''

export function Transcript({ s, query, hot, jump }: { s: Session; query: string; hot: string[]; jump?: { t: number; n: number } }) {
  const app = useApp()
  useSyncExternalStore(player.subscribe, player.snapshot)
  const live = app.live?.id === s.id ? app.live : undefined
  const who = labels(s)
  const [asked, setAsked] = useState<Asked>()
  const [fix, setFix] = useState<{ line: Line; fix: LineFix; at: DOMRect }>()
  const [editing, setEditing] = useState<string | null>(null)
  const [away, setAway] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  const find = useMemo(() => terms(query, s.notes?.terms), [query, s.notes])
  const now = player.id === s.id && (player.playing || player.time > 0) ? player.time : -1
  const at = now >= 0 ? s.lines.findLastIndex(l => l.t <= now + 0.05) : -1
  const asking = app.fixes.pending(s)[0]
  const partials = live ? (['remote', 'mic'] as Track[]).map(t => ({ t, text: live.partial(t), start: live.lane(t).at })).filter(p => p.text).sort((a, b) => a.start - b.start) : []
  const scroller = () => box.current?.closest<HTMLElement>('.scroll')

  useEffect(() => {
    const el = scroller()
    if (!el || !live) return
    const f = () => setAway(el.scrollHeight - el.scrollTop - el.clientHeight > 120)
    el.addEventListener('scroll', f, { passive: true })
    return () => el.removeEventListener('scroll', f)
  }, [!!live])
  const grown = `${s.lines.length}|${partials.map(p => p.text).join('|')}`
  useEffect(() => { if (live && app.settings.follow && !away && !editing) { const el = scroller(); if (el) el.scrollTop = el.scrollHeight } }, [grown])
  useEffect(() => { if (at >= 0 && player.playing && app.settings.follow) document.getElementById(`l-${s.lines[at].id}`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }) }, [at])
  useEffect(() => {
    if (!jump) return
    const i = s.lines.findLastIndex(l => l.t <= jump.t + 0.05)
    const el = document.getElementById(`l-${s.lines[Math.max(0, i)]?.id}`)
    el?.scrollIntoView({ block: 'center' })
    el?.classList.remove('flash')
    void el?.offsetWidth
    el?.classList.add('flash')
  }, [jump])
  const first = useRef('')
  useEffect(() => {
    if (!find.length || first.current === query) return
    first.current = query
    const l = s.lines.find(x => spans(shown(x), find).length)
    if (l) document.getElementById(`l-${l.id}`)?.scrollIntoView({ block: 'center' })
  }, [query, s.id])

  const stable = useRef({ onWho: setAsked, onFix: (line: Line, f: LineFix, r: DOMRect) => setFix({ line, fix: f, at: r }), onEdit: setEditing })
  const says = !s.sourceFile || who.any
  return (
    <div ref={box} className="transcript" style={{ fontSize: app.settings.textSize }}>
      {who.any && <div className="voices">{[...who.numbers].map(([v, n]) => <button type="button" className={`chip ${hue(n)}`} key={v} onClick={e => setAsked({ voice: v, at: e.currentTarget.getBoundingClientRect() })}><i />{who.names.get(n) ?? `说话人 ${n}`}{!s.voiceNames?.[v] && (s.voiceProfiles?.[v] || s.web?.suggested?.[v]) && <em title="声纹库里有接近的声音">{s.voiceProfiles?.[v] ? '？' : `像${s.web!.suggested![v].name}？`}</em>}</button>)}</div>}
      {asking && (() => { const [a, b] = core(asking.fix.from, asking.fix.to); return <div className="asking"><p>「{a}」是不是「{b}」？<small>{clock(asking.line.t)}{asking.count > 1 ? ` · 共 ${asking.count} 处` : ''}</small></p><button type="button" onClick={() => app.applyFixes(s.id, app.fixes.answer(s, asking.fix, true))}>是，改掉</button><button type="button" onClick={() => app.applyFixes(s.id, app.fixes.answer(s, asking.fix, false))}>不是</button></div> })()}
      {s.lines.map((l, i) => {
        const p = s.lines[i - 1]
        const head = !p || p.speaker !== l.speaker || p.voice !== l.voice || l.t - p.t > GAP
        return <LineView key={l.id} sid={s.id} line={l} name={who.name(l)} number={who.number(l)} head={head} says={says} show={app.settings.display} find={find} hot={hot} playing={i === at} editing={editing === l.id} canPlay={s.hasAudio && !live} {...stable.current} />
      })}
      {partials.map(p => <div className="line-view head partial" key={p.t}>{s.web?.tracks?.length === 2 ? <span className={`face ${p.t === 'mic' ? 'me' : ''}`} aria-hidden="true">{p.t === 'mic' ? initial(s.voiceNames?.me || '我') : '对'}</span> : <span className="time">{clock(p.start)}</span>}<div className="said">{s.web?.tracks?.length === 2 && <><span className="who none">{p.t === 'mic' ? s.voiceNames?.me || '我' : '对方'}</span><span className="time">{clock(p.start)}</span></>}<div className="text"><p>{p.text}</p></div></div></div>)}
      {!s.lines.length && !partials.length && <p className="empty">{live ? live.paused ? '已暂停' : live.model === 'loading' ? '正在准备识别，录音已经开始' : live.model === 'failed' ? '' : '正在听…' : app.jobs.has(s.id) ? '' : '没有文字记录'}</p>}
      {live && away && <button type="button" className="latest" onClick={() => { const el = scroller(); if (el) el.scrollTop = el.scrollHeight }}><Icon name="down" size={14} />回到最新</button>}
      {asked && <VoiceEditor s={s} {...asked} onClose={() => setAsked(undefined)} />}
      {fix && <Pop at={fix.at} label="改过的词" onClose={() => setFix(undefined)}><p>原来识别成「{fixLabel(fix.fix)[0]}」</p><button type="button" onClick={() => { app.applyFixes(s.id, app.fixes.revert(app.get(s.id)!, fix.line.id, fix.fix)); setFix(undefined) }}>改回来</button></Pop>}
    </div>
  )
}
