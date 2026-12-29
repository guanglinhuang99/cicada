import { useEffect, useState } from 'react'
import { useApp } from '../app/app.ts'
import { Live } from '../app/live.ts'
import { LANGUAGES, needed } from '../asr/catalog.ts'
import { has } from '../asr/modelstore.ts'
import { MODELS } from '../asr/catalog.ts'
import { CaptureError, microphones, platform, soundSwitch, support, type Source } from '../audio/capture.ts'
import { candidates, key } from '../core/vocabulary.ts'
import { Icon, megabytes, Segmented, Toggle } from './bits.tsx'

type Mode = 'online' | 'room'
const SOURCES: [Source | 'none', string, string][] = [
  ['app', '会议软件的窗口', 'Teams、腾讯会议等桌面应用'],
  ['tab', '浏览器标签页', '网页版会议或视频'],
  ['system', '整个系统的声音', '会录到电脑上所有的声音'],
  ['none', '不采集', '只录我的麦克风'],
]

export function Start({ onAudioCheck, onImport }: { onAudioCheck: () => void; onImport: () => void }) {
  const app = useApp()
  const s = app.settings
  const can = support()
  const [title, setTitle] = useState('')
  const [attendees, setAttendees] = useState('')
  const [agenda, setAgenda] = useState('')
  const [background, setBackground] = useState('')
  const [words, setWords] = useState<string[]>([])
  const [skipped, setSkipped] = useState<string[]>([])
  const [typed, setTyped] = useState('')
  const [count, setCount] = useState('')
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState('')
  const [mics, setMics] = useState<MediaDeviceInfo[]>([])
  const [toLoad, setToLoad] = useState(0)
  const mode: Mode = s.room || !can.share ? 'room' : 'online'
  const remote = mode === 'room' ? 'none' : s.remote
  const mic = mode === 'room' || remote === 'none' ? true : s.mic

  useEffect(() => {
    const read = () => void microphones().then(setMics)
    read()
    navigator.mediaDevices?.addEventListener('devicechange', read)
    return () => navigator.mediaDevices?.removeEventListener('devicechange', read)
  }, [])
  useEffect(() => { void (async () => { let n = 0; for (const f of needed(s.language)) if (!(await has(f).catch(() => true))) n += MODELS.find(m => m.file === f)!.download; setToLoad(n) })() }, [s.language, app.downloads.size])

  const found = candidates({ title, attendees, agenda, background }).filter(w => !words.some(x => key(x) === key(w)) && !skipped.includes(w) && !app.vocabulary.find(w)).slice(0, 16)
  const add = (list: string[]) => { const next = [...words]; for (const w of list.map(x => x.trim()).filter(x => x && x.length <= 40)) if (!next.some(x => key(x) === key(w))) next.push(w); setWords(next); void app.checkWords(next).catch(() => {}) }
  const commit = () => { add(typed.split(/[、,，;；\n]/)); setTyped('') }

  const begin = async () => {
    setBusy(true)
    setProblem('')
    try {
      const all = typed.trim() ? [...words, ...typed.split(/[、,，;；\n]/).map(x => x.trim()).filter(Boolean)] : words
      const n = Number(count)
      await Live.start(app, { title, mic, remote, room: mode === 'room', language: s.language, context: { attendees, agenda, background, words: all, speakers: n >= 1 && n <= 20 ? Math.floor(n) : undefined } })
    } catch (e) { if (e instanceof CaptureError || e instanceof Error) setProblem(e.message) } finally { setBusy(false) }
  }

  return (
    <div className="start">
      <h1>新建会议</h1>
      {can.share && <Segmented label="会议方式" value={mode} options={[['online', '线上会议'], ['room', '现场会议']]} onChange={v => app.set({ room: v === 'room' })} />}
      <section className="card">
        {mode === 'online' && <>
          <div className="field"><span>对方的声音</span>
            <div className="choices" role="radiogroup" aria-label="对方的声音">{SOURCES.map(([v, name, help]) => (
              <button type="button" role="radio" aria-checked={remote === v} key={v} onClick={() => app.set({ remote: v })}><i /><span><b>{name}</b><small>{help}</small></span></button>
            ))}</div>
          </div>
          {remote === 'app' && <p className="hint">点「开始听」后，在浏览器弹出的窗口里选中会议软件，并{soundSwitch('app')}。{platform() === 'windows' ? '需要 Windows 11。' : platform() === 'mac' ? '需要 macOS 14.2 以上。' : ''}{!can.windowAudio && <strong> 当前浏览器版本可能不支持，建议用 141 以上的 Chrome 或 Edge。</strong>}</p>}
          {remote === 'system' && <p className="hint">选中整个屏幕，并{soundSwitch('system')}。通知音、音乐等其他声音也会录进去。</p>}
          {remote === 'tab' && <p className="hint">选中会议所在的标签页，并{soundSwitch('tab')}。</p>}
          {remote !== 'none' && <p className="hint">浏览器会同时请求画面，知了不保存画面。</p>}
        </>}
        <div className="line">
          <span>{mode === 'room' ? '麦克风' : '我的麦克风'}</span>
          <span className="grow" />
          {mic && <select aria-label="麦克风" value={mics.some(m => m.deviceId === s.micId) ? s.micId : ''} onChange={e => app.set({ micId: e.target.value })}><option value="">系统默认</option>{mics.filter(m => m.deviceId && m.deviceId !== 'default' && m.label).map(m => <option key={m.deviceId} value={m.deviceId}>{m.label}</option>)}</select>}
          {mode === 'online' && remote !== 'none' && <Toggle label="录我的麦克风" on={s.mic} onChange={v => app.set({ mic: v })} />}
        </div>
        {mode === 'online' && mic && remote !== 'none' && <p className="hint">在 Teams 里静音，不会关掉这里的麦克风。</p>}
        <div className="line"><span>会议语言</span><span className="grow" /><select aria-label="会议语言" value={s.language} onChange={e => app.set({ language: e.target.value })}>{LANGUAGES.map(([v, n]) => <option key={v} value={v}>{n}</option>)}</select></div>
      </section>
      <button type="button" className="fold" aria-expanded={open} onClick={() => setOpen(!open)}><Icon name="down" size={14} />会议信息<small>填了之后，人名和术语会听得更准</small></button>
      {open && <section className="card info">
        <label>名称<input value={title} onChange={e => setTitle(e.target.value)} placeholder="例如：三季度风险评审会" /></label>
        <label>参会人<input value={attendees} onChange={e => setAttendees(e.target.value)} placeholder="用顿号或空格隔开" /></label>
        <label>议程<textarea rows={2} value={agenda} onChange={e => setAgenda(e.target.value)} /></label>
        <label>背景材料<textarea rows={3} value={background} onChange={e => setBackground(e.target.value)} /></label>
        <label>说话的人数<input inputMode="numeric" value={count} onChange={e => setCount(e.target.value.replace(/\D/g, ''))} placeholder={mode === 'room' ? '不确定就不填' : '不含自己，不确定就不填'} /></label>
        <div className="field"><span>本场热词</span>
          <div className="chips">{words.map(w => <span className={`chip ${app.unencodable.has(w) ? 'bad' : ''}`} key={w} title={app.unencodable.has(w) ? '识别模型认不出这个词的写法，不会起作用' : undefined}>{w}<button type="button" aria-label={`去掉 ${w}`} onClick={() => setWords(words.filter(x => x !== w))}><Icon name="close" size={11} /></button></span>)}
            <input aria-label="添加热词" value={typed} onChange={e => setTyped(e.target.value)} onBlur={() => typed.trim() && commit()} onKeyDown={e => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); commit() } }} placeholder="输入后按回车" /></div>
        </div>
        {found.length > 0 && <div className="field"><span>从上面找到的词</span><div className="chips">{found.map(w => <span className="chip add" key={w}><button type="button" onClick={() => add([w])}>＋ {w}</button><button type="button" aria-label={`不要 ${w}`} onClick={() => setSkipped([...skipped, w])}><Icon name="close" size={11} /></button></span>)}<button type="button" className="link" onClick={() => add(found)}>全部加入</button></div></div>}
      </section>}
      {problem && <p className="alert" role="alert">{problem}</p>}
      <div className="go">
        <button type="button" className="listen" onClick={() => void begin()} disabled={busy || !can.mic}><Icon name="mic" size={17} />{busy ? '正在打开…' : '开始听'}</button>
        <button type="button" className="link" onClick={onAudioCheck}>检查声音</button>
        <button type="button" className="link" onClick={onImport}>导入录音</button>
        {!app.sessions.size && <button type="button" className="link" onClick={() => void fetch('./sample.m4a').then(r => r.blob()).then(b => app.importAudio(new File([b], '示例会议.m4a', { type: 'audio/mp4', lastModified: Date.now() }), { language: 'en' })).catch(app.fail)}>听一段英文示例</button>}
      </div>
      {!can.mic && <p className="alert">{can.secure ? '这个浏览器不能录音，请用新版 Chrome 或 Edge。' : '当前网址不能录音，请换用 https:// 开头的网址打开。'}</p>}
      {toLoad > 0 && <p className="hint">第一次使用需要下载识别模型（约 {megabytes(toLoad)}），之后不用联网。下载时也可以先开始，录音不会漏。</p>}
      <p className="hint">{app.ai ? '录音和声纹只存在这个浏览器里，文字会发给你设置的 AI 接口。' : '录音、文字和声纹只存在这个浏览器里。'}录音前请告诉参会的人。</p>
    </div>
  )
}
