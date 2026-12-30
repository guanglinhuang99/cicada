import { useState } from 'react'
import { useApp } from '../app/app.ts'
import type { Session } from '../core/models.ts'
import { label, labels, suggestions } from '../core/speakers.ts'
import { Icon, Pop } from './bits.tsx'
import { Face } from './Face.tsx'

export const hue = (n?: number): string => (n ? `who c${(n - 1) % 6}` : 'who none')

export function VoiceEditor({ s, voice, me, lineId, at, onClose }: { s: Session; voice?: number; me?: boolean; lineId?: string; at: DOMRect; onClose: () => void }) {
  const app = useApp()
  const who = labels(s)
  const n = voice === undefined ? undefined : who.numbers.get(voice)
  const mine = me || (!!lineId && s.lines.find(l => l.id === lineId)?.speaker === 'me')
  const [name, setName] = useState((mine ? s.voiceNames?.me : n && who.names.get(n)) || '')
  const [consent, setConsent] = useState(false)
  const [saving, setSaving] = useState(false)
  const others = [...who.numbers].filter(([v]) => v !== voice)
  const auto = voice === undefined ? undefined : s.voiceNames?.[voice] ? undefined : s.voiceProfiles?.[voice]
  const maybe = voice === undefined || s.voiceNames?.[voice] ? undefined : s.web?.suggested?.[voice]
  const known = app.profiles.filter(p => p.name !== name).map(p => p.name)
  const names = voice === undefined ? [] : [...new Set([...suggestions(s, voice), ...known])].filter(x => x !== name).slice(0, 8)
  const guess = voice === undefined || s.voiceNames?.[voice] ? undefined : s.voiceGuesses?.[voice]
  const put = (v: string) => { if (mine) app.nameVoice(s.id, 'me', v); else if (voice !== undefined) app.nameVoice(s.id, voice, v) }
  const remember = async () => { setSaving(true); try { await app.remember(s.id, voice!, name.trim()); onClose() } catch (e) { app.fail(e) } finally { setSaving(false) } }
  return (
    <Pop at={at} onClose={onClose} label="说话人">
      {(mine || (voice !== undefined && n)) && <>
        <form onSubmit={e => { e.preventDefault(); put(name); onClose() }}>
          <h4>{mine ? '我' : `${label(n!, who.names)}是谁`.replace(/(\d)是/, '$1 是')}</h4>
          <div className="name"><input value={name} onChange={e => setName(e.target.value)} placeholder={mine ? '我' : '填姓名，整场一起改'} aria-label="姓名" /><button className="primary">改名</button></div>
        </form>
        {(auto ?? maybe) && <div className="match"><p>{auto ? '声音和声纹库里的' : '声音有点像声纹库里的'}「{(auto ?? maybe)!.name}」{auto ? '很接近' : ''}（相似度 {Math.round((auto ?? maybe)!.similarity * 100)}%）</p><button type="button" onClick={() => { put((auto ?? maybe)!.name); onClose() }}>是{(auto ?? maybe)!.name}</button><button type="button" onClick={() => app.refuseMatch(s.id, voice!)}>不是</button></div>}
        {guess && <p className="help">按 {guess.evidence} 猜的</p>}
        {names.length > 0 && <div className="chips">{names.map(x => <button type="button" className="chip" key={x} onClick={() => { put(x); onClose() }}>{x}</button>)}</div>}
      </>}
      {voice !== undefined && n && s.hasAudio && app.live?.id !== s.id && <div className="block">
        <h4>记住这个声音</h4>
        {app.settings.memory ? <>
          <label className="check"><input type="checkbox" checked={consent} onChange={e => setConsent(e.target.checked)} />说话人已同意保存声纹</label>
          <button type="button" disabled={!consent || !name.trim() || saving} onClick={() => void remember()}>{saving ? '正在保存…' : app.profiles.some(p => p.name === name.trim()) ? '补充到声纹库' : '存进声纹库'}</button>
        </> : <><p className="help">以后的会议可以自动认出这个人。声纹只存在这个浏览器里。</p><button type="button" onClick={() => app.set({ memory: true })}>打开跨会议认人</button></>}
      </div>}
      {voice !== undefined && n && others.length > 0 && <div className="block"><h4>其实是同一个人</h4><div className="chips">{others.map(([v, k]) => <button type="button" className={`chip ${hue(k)}`} key={v} onClick={() => { app.mergeVoice(s.id, voice, v); onClose() }}><Face id={s.id} who={v} />并入{label(k, who.names)}</button>)}</div></div>}
      {lineId && <div className="block"><h4>只改这一段</h4><div className="chips">
        {others.map(([v, k]) => <button type="button" className={`chip ${hue(k)}`} key={v} onClick={() => { app.assign(s.id, lineId, v); onClose() }}><Face id={s.id} who={v} />{label(k, who.names)}</button>)}
        {!mine && <button type="button" className="chip" onClick={() => { app.assign(s.id, lineId, 'me'); onClose() }}><Face id={s.id} who="me" tone="me" />我</button>}
        <button type="button" className="chip" onClick={() => { app.assign(s.id, lineId, 'new'); onClose() }}><Icon name="plus" size={11} />新的人</button>
      </div></div>}
    </Pop>
  )
}
