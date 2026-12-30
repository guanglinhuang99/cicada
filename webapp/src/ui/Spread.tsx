import { Fragment, useEffect, useMemo, useRef, useState } from 'react'
import { useApp } from '../app/app.ts'
import { shown } from '../core/correction.ts'
import { clock, displayTitle, type Session } from '../core/models.ts'
import { Modal } from './bits.tsx'
import { spotsOf, type Pick, type Spot, type Swap } from '../core/spread.ts'

interface Group { swap: Swap; spots: Spot[]; learned: string[] }
export interface Spread { groups: Group[]; spots: Spot[]; count: number; on: (s: Spot) => boolean; mark: (s: Spot[], on: boolean) => void; learns: (w: Swap) => boolean; learn: (w: Swap, on: boolean) => void; title: (id: string) => string; chosen: () => { picks: Pick[]; learn: [string, string][] } }

export function useSpread(s: Session, swaps: Swap[], o: { edit?: { id: string; text: string }; all?: boolean; notes?: boolean } = {}): Spread {
  const app = useApp()
  const [marks, setMarks] = useState<Record<string, boolean>>({})
  const [learning, setLearning] = useState<Record<string, boolean>>({})
  const name = JSON.stringify(swaps)
  const found = useMemo(() => {
    const words = app.fixes.words()
    const others = app.list.filter(x => x.id !== s.id && x.id !== app.live?.id)
    return swaps.map(swap => ({ swap, spots: spotsOf(s, swap, { others, words, text: l => (l.id === o.edit?.id ? o.edit.text : shown(l)), notes: o.notes }) }))
  }, [name, s, o.edit?.text])
  const on = (x: Spot) => marks[x.key] ?? (x.on || (!!o.all && (x.kind === 'same' || x.kind === 'notes')))
  const learns = (w: Swap) => w.learn && (learning[w.from + '|' + w.to] ?? w.slip)
  const groups = found.map(g => ({ ...g, learned: [...new Set([g.swap.heard, ...g.spots.filter(x => x.kind === 'near' && on(x)).map(x => x.wrong)])] }))
  const spots = groups.flatMap(g => g.spots)
  return {
    groups, spots, on, learns, count: spots.filter(on).length, title: id => { const x = app.get(id); return x ? displayTitle(x) : '' },
    mark: (list, v) => setMarks(m => ({ ...m, ...Object.fromEntries(list.map(x => [x.key, v])) })), learn: (w, v) => setLearning(m => ({ ...m, [w.from + '|' + w.to]: v })),
    chosen: () => ({
      picks: groups.flatMap(g => g.spots.filter(on).map((x): Pick => ({ sid: x.sid, line: x.line, where: x.kind === 'notes' ? 'notes' : undefined, from: x.wrong, to: g.swap.to }))),
      learn: groups.flatMap(g => (learns(g.swap) ? g.learned.map((h): [string, string] => [h, g.swap.to]) : [])),
    }),
  }
}

function All({ list, on, mark }: { list: Spot[]; on: Spread['on']; mark: Spread['mark'] }) {
  const box = useRef<HTMLInputElement>(null)
  const n = list.filter(on).length
  useEffect(() => { box.current!.indeterminate = n > 0 && n < list.length })
  return <input ref={box} type="checkbox" checked={n === list.length} onChange={() => mark(list, n < list.length)} />
}

const TITLES: [Spot['kind'][], (w: Swap) => string][] = [
  [['same', 'notes'], w => `这场会议里别的「${w.from}」也改成「${w.to}」`],
  [['near'], w => `读音相近，可能也是「${w.to}」`],
  [['other'], w => `其他会议里的「${w.from}」`],
]

export function SpreadList({ groups, on, mark, learns, learn, title }: Spread) {
  if (!groups.some(g => g.spots.length || g.swap.learn)) return null
  return <div className="spread">{groups.map(({ swap, spots, learned }) => <Fragment key={swap.from + swap.to}>
    {TITLES.map(([kinds, name]) => {
      const list = spots.filter(x => kinds.includes(x.kind))
      return list.length > 0 && <section key={kinds[0]} role="group" aria-label={name(swap)}>
        <label className="check"><All list={list} on={on} mark={mark} /><span>{name(swap)}</span><small>{list.reduce((n, x) => n + x.count, 0)} 处</small></label>
        <ul>{list.map(x => <li key={x.key}><label className="check"><input type="checkbox" checked={on(x)} onChange={e => mark([x], e.target.checked)} /><small>{x.kind === 'notes' ? '纪要' : x.kind === 'other' ? title(x.sid) : clock(x.t ?? 0)}</small><span>{x.before}<mark>{x.wrong}</mark>{x.after}{x.count > 1 && <em>{x.count} 处</em>}</span></label></li>)}</ul>
      </section>
    })}
    {swap.learn && <label className="check keep"><input type="checkbox" checked={learns(swap)} onChange={e => learn(swap, e.target.checked)} /><span>记住：以后把「{learned.join('」「')}」自动改成「{swap.to}」</span></label>}
  </Fragment>)}</div>
}

export function SpreadModal({ s, swaps, onClose }: { s: Session; swaps: Swap[]; onClose: () => void }) {
  const app = useApp()
  const spread = useSpread(s, swaps)
  const none = !spread.spots.some(x => x.kind !== 'near')
  useEffect(() => { if (none) onClose() }, [])
  if (none) return null
  const { picks, learn } = spread.chosen()
  return <Modal title="这些地方也一起改吗？" onClose={onClose}><form onSubmit={e => { e.preventDefault(); app.correct(s.id, { picks, learn }); onClose() }}>
    <SpreadList {...spread} />
    <footer><button type="button" onClick={onClose}>不用</button><button className="primary" disabled={!picks.length && !learn.length}>{picks.length ? '一起改' : '只记住，不改别处'}</button></footer>
  </form></Modal>
}
