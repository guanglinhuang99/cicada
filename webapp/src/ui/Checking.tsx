import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { useApp } from '../app/app.ts'
import { clip, mostDoubtful, unchecked, type Check } from '../core/checks.ts'
import { shown } from '../core/correction.ts'
import { clock, type Session } from '../core/models.ts'
import { labels } from '../core/speakers.ts'
import type { Words } from '../store/db.ts'
import { Icon, Modal, Segmented } from './bits.tsx'
import { Empty } from './motion.tsx'
import { player } from './player.ts'

type Kind = 'doubt' | 'figure'
interface Step { at: number; undo?: () => void }

export function Checking({ s, onClose }: { s: Session; onClose: () => void }) {
  const app = useApp()
  useSyncExternalStore(player.subscribe, player.snapshot)
  const [lists] = useState(() => ({ doubt: mostDoubtful(s), figure: unchecked(s) }))
  const [kind, setKind] = useState<Kind>(lists.doubt.length || !lists.figure.length ? 'doubt' : 'figure')
  const [steps, setSteps] = useState<Record<Kind, Step[]>>({ doubt: [], figure: [] })
  const [text, setText] = useState('')
  const [words, setWords] = useState<Words>()
  const box = useRef<HTMLDivElement>(null)
  const list = lists[kind]
  const at = steps[kind].at(-1)?.at ?? 0
  const c = list[at] as Check | undefined
  const line = c && s.lines.find(l => l.id === c.line)
  const said = line ? shown(line) : ''
  const who = labels(s)
  const hear = () => { if (c && line && s.hasAudio) void player.play(s.id, ...clip(line, words?.[line.id], c, said)) }

  useEffect(() => { void app.db.words(s.id).then(setWords, () => setWords({})); return () => { if (player.playing) player.toggle(s.id) } }, [])
  useEffect(() => { setText(''); if (words) hear(); box.current?.querySelector<HTMLElement>('.choice')?.focus({ preventScroll: true }) }, [c?.key, !!words])

  const step = (undo?: () => void) => setSteps(x => ({ ...x, [kind]: [...x[kind], { at: at + 1, undo }] }))
  const settle = (to?: string) => { if (c) step(app.check(s.id, c, to)) }
  const back = () => {
    const done = steps[kind]
    done.at(-1)?.undo?.()
    setSteps({ ...steps, [kind]: done.slice(0, -1) })
  }
  const typed = text.trim()
  const choices: [string, string | undefined][] = c ? [[c.now, undefined], ...c.other.map((o): [string, string] => [o, o])] : []
  const close = () => { app.mutate(s.id, x => ({ ...x, web: { ...x.web, checked: true } })); onClose() }
  const key = (e: React.KeyboardEvent) => {
    if ((e.target as HTMLElement).tagName === 'INPUT') return
    const n = Number(e.key)
    if (n >= 1 && n <= choices.length) { e.preventDefault(); settle(choices[n - 1][1]) } else if (e.key === ' ') { e.preventDefault(); hear() }
  }
  const shut = at >= list.length
  const other: Kind = kind === 'doubt' ? 'figure' : 'doubt'
  const left = lists[other].length - (steps[other].at(-1)?.at ?? 0)

  return <Modal title={s.hasAudio ? '听录音核对' : '核对听不准的地方'} onClose={shut ? close : onClose}>
    <div className="checking" ref={box} onKeyDown={key}>
      <div className="line"><Segmented label="核对什么" value={kind} options={[['doubt', `可能听错 ${lists.doubt.length}`], ['figure', `数字和日期 ${lists.figure.length}`]]} onChange={setKind} /><span className="grow" />{!shut && <small className="help">{at + 1} / {list.length}</small>}</div>
      {c && line ? <>
        <div className="heard-line">
          {s.hasAudio && <button type="button" className="round" aria-label="再听一遍" title="再听一遍" onClick={hear} disabled={player.loading}><Icon name={player.playing ? 'speaker' : 'play'} size={18} fill={!player.playing} /></button>}
          <p><small>{who.any || line.speaker === 'me' ? `${who.name(line)} · ` : ''}{clock(line.t)}</small>{said.slice(0, c.start)}<mark>{said.slice(c.start, c.end)}</mark>{said.slice(c.end)}</p>
        </div>
        <div className="choices">{choices.map(([label, to], i) => <button type="button" className="choice" key={label} onClick={() => settle(to)}><b>{label}</b><small>{i ? '改成这个' : '没错'}</small></button>)}</div>
        <form className="line" onSubmit={e => { e.preventDefault(); if (typed) settle(typed === c.now ? undefined : typed) }}><input value={text} aria-label="改成别的" placeholder={c.other.length ? '都不对，改成…' : '不对，改成…'} onChange={e => setText(e.target.value)} /><button disabled={!typed}>改</button></form>
      </> : <Empty mood="done">{list.length ? `这一组核对完了${left ? `，还有 ${left} 处${kind === 'doubt' ? '数字和日期' : '可能听错的地方'}可以核对` : ''}` : kind === 'doubt' ? '没有发现听不准的地方' : '没有要核对的数字和日期'}</Empty>}
      <footer><button type="button" onClick={back} disabled={!steps[kind].length}>上一条</button><span className="grow" />{shut ? <button type="button" className="primary" onClick={close}>完成</button> : <button type="button" onClick={() => step()}>跳过</button>}</footer>
    </div>
  </Modal>
}
