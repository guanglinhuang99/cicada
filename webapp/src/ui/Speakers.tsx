import { useEffect, useState, useSyncExternalStore } from 'react'
import { useApp } from '../app/app.ts'
import { clock, type Session } from '../core/models.ts'
import type { Words } from '../store/db.ts'
import { quotes, roster, suggestions, type Person, type Quote } from '../core/speakers.ts'
import { IconButton } from './bits.tsx'
import { Face } from './Face.tsx'
import { player } from './player.ts'
import { hue } from './VoiceEditor.tsx'

const SAID = '从谈话里猜的，请核对'
const FROM = { mine: '', print: '声纹库里认出的', like: '像声纹库里的人，请听一下', talk: SAID }
const spoke = (s: number): string => (s < 60 ? `说了 ${Math.max(1, Math.round(s))} 秒` : `说了 ${Math.round(s / 60)} 分钟`)

export function Speakers({ s, onClose }: { s: Session; onClose: () => void }) {
  const app = useApp()
  useSyncExternalStore(player.subscribe, player.snapshot)
  const [people, setPeople] = useState<Person[]>(() => roster(s, {}))
  const [typed, setTyped] = useState<Record<number, string>>({})
  const [keep, setKeep] = useState<Record<number, boolean>>({})
  const [playing, setPlaying] = useState<number | string>()
  const [words, setWords] = useState<Words>({})
  const [busy, setBusy] = useState(false)
  useEffect(() => { let on = true; void app.db.words(s.id).then(w => { if (on) { setWords(w); setPeople(roster(s, w)) } }); return () => { on = false } }, [s])
  const name = (p: Person) => typed[p.voice] ?? p.name
  const names = [...new Set([...people.flatMap(p => suggestions(s, p.voice)), ...app.profiles.map(p => p.name)])]
  const play = (p: Person) => { if (player.playing && playing === p.voice) { player.toggle(s.id); return } setPlaying(p.voice); void player.play(s.id, p.clip![0], p.clip![1]) }
  const hear = (q: Quote) => { if (player.playing && playing === q.id) { player.toggle(s.id); return } setPlaying(q.id); const w = words[q.id]; const end = s.lines.find(l => l.t > q.t)?.t ?? q.t + 8; void player.play(s.id, w?.[0]?.start ?? q.t, w?.at(-1)?.end ?? end) }
  const save = async () => { setBusy(true); try { await app.confirmVoices(s.id, people.map(p => ({ voice: p.voice, name: name(p), keep: !!keep[p.voice] }))); onClose() } catch (e) { app.fail(e) } finally { setBusy(false) } }
  return <form className="speakers" aria-label="确认说话人" onSubmit={e => { e.preventDefault(); void save() }}>
    <h3>{s.lines.some(l => l.speaker === 'me') ? '除你以外，识别到' : '识别到'} {people.length} 个人说话，请确认是谁</h3>
    {people.map(p => {
      const on = player.playing && player.id === s.id && playing === p.voice
      const from = p.from && name(p) === p.name ? FROM[p.from] : ''
      return <div className="person" key={p.voice}>
        {s.hasAudio && <IconButton icon={on ? 'pause' : 'play'} label={on ? '暂停' : `听说话人 ${p.number} 的声音`} disabled={!p.clip} onClick={() => play(p)} />}
        <span className={`face-name ${hue(p.number)}`}><Face id={s.id} who={p.voice} /><span>说话人 {p.number}<small>{spoke(p.seconds)}</small></span></span>
        <span className="who-name"><input list="speaker-names" value={name(p)} onChange={e => setTyped({ ...typed, [p.voice]: e.target.value })} placeholder="填姓名，不清楚就空着" aria-label={`说话人 ${p.number} 的姓名`} />{from && <small>{from}</small>}</span>
        {s.hasAudio && <label className="check"><input type="checkbox" checked={!!keep[p.voice]} disabled={!name(p).trim()} onChange={e => setKeep({ ...keep, [p.voice]: e.target.checked })} />说话人已同意，记住声音</label>}
        {quotes(s, p.voice).length > 0 && <ul className="quotes">{quotes(s, p.voice).map(q => <li key={q.id}>{s.hasAudio ? <button type="button" aria-label={`听这句：${q.text}`} onClick={() => hear(q)}><small>{clock(q.t)}</small>{q.text}</button> : <span><small>{clock(q.t)}</small>{q.text}</span>}</li>)}</ul>}
      </div>
    })}
    <datalist id="speaker-names">{names.map(n => <option key={n} value={n} />)}</datalist>
    <footer><p className="help">{s.hasAudio && '记住声音后，下次开会能自动认出，声音只存在这个浏览器里。'}同一个人被分成两行时，填一样的名字就会合并。</p><button type="button" disabled={busy} onClick={onClose}>以后再说</button><button className="primary" disabled={busy}>{busy ? '正在保存' : '确认'}</button></footer>
  </form>
}
