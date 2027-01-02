import { log } from '../core/log.ts'
import { Stopped } from './Stopped.tsx'
import { ReportButton } from './Report.tsx'
import { useEffect, useRef, useState } from 'react'
import { useApp } from '../app/app.ts'
import { Live } from '../app/live.ts'
import { MATERIALS, readMaterial } from '../app/sample.ts'
import { has } from '../asr/modelstore.ts'
import { LIVE, MODELS } from '../asr/catalog.ts'
import { CaptureError, microphones, MAC_SOUND_SETTINGS, platform, soundSwitch, support, type Source } from '../audio/capture.ts'
import { readText, type Material } from '../core/materials.ts'
import type { MeetingContext, Session } from '../core/models.ts'
import { fill, type Found, type Form } from '../core/prep.ts'
import { candidates, key } from '../core/vocabulary.ts'
import { Icon, megabytes, pick, Segmented, SpokenSelect, Toggle } from './bits.tsx'
import { previous, ready, seriesKey, leftOf } from '../core/series.ts'
import { isRenamed } from '../core/models.ts'
import { AfterSelect, LeftList } from './Left.tsx'
import { Hero } from './Hero.tsx'
import { Cat } from './Cat.tsx'

type Mode = 'online' | 'room'
const SOURCES: [Source | 'none', string, string, string][] = [
  ['app', 'window', '会议软件的窗口', '不会录到其他声音；腾讯会议请选“整个系统”'],
  ['tab', 'globe', '浏览器标签页', '网页版会议或视频'],
  ['system', 'speaker', '整个系统的声音', '腾讯会议选这个，会录到电脑上所有的声音'],
  ['none', 'mic', '不采集', '只录我的麦克风'],
]

interface Props { onAudioCheck: () => void; onImport: (o: { context?: MeetingContext; title?: string }, then: (id: string) => void) => void; papers: File[]; onPapers: () => void }

const seriesName = (s?: Session): string => (s && isRenamed(s) && seriesKey(s.title) ? s.title.replace(/[\s（(【[]*(?:\d{4}年)?\d{1,2}月\d{1,2}[日号][\s）)】\]]*/g, ' ').trim() : '')

export function Start({ onAudioCheck, onImport, papers, onPapers }: Props) {
  const app = useApp()
  const s = app.settings
  const can = support()
  const [form, setForm] = useState<Form>({ title: '', attendees: '', agenda: '', background: '', words: [] })
  const { title, attendees, agenda, background, words } = form
  const put = (change: Partial<Form>) => setForm(f => ({ ...f, ...change }))
  const [maybe, setMaybe] = useState<string[]>([])
  const [reading, setReading] = useState(0)
  const [told, setRead] = useState('')
  const pending = useRef<Promise<Found>[]>([])
  const [picked, setPicked] = useState<string>()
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
  useEffect(() => { void has(LIVE).catch(() => true).then(had => setToLoad(had ? 0 : MODELS.find(m => m.file === LIVE)!.download)) }, [app.downloads.size])

  useEffect(() => {
    void app.checkServices()
    const t = setInterval(() => { if (app.down.length) void app.checkServices() }, 20000)
    return () => clearInterval(t)
  }, [s.engine, s.asrApi.baseUrl, s.ai.baseUrl])

  const guess = previous(app.list, title)
  const last = picked === undefined ? guess : picked ? app.get(picked) : undefined
  const left = last ? leftOf(last) : []
  const after = (id: string) => {
    setPicked(id)
    const to = app.get(id)
    const own = picked && seriesName(app.get(picked)) === title
    if (!title.trim() || own) put({ title: seriesName(to) })
  }

  const found = [...candidates({ title, attendees, agenda, background }), ...maybe].filter((w, i, all) => all.findIndex(x => key(x) === key(w)) === i).filter(w => !words.some(x => key(x) === key(w)) && !skipped.includes(w) && !app.vocabulary.find(w)).slice(0, 16)
  const add = (list: string[]) => { const next = [...words]; for (const w of list.map(x => x.trim()).filter(x => x && x.length <= 40)) if (!next.some(x => key(x) === key(w))) next.push(w); put({ words: next }); void app.checkWords(next).catch(() => {}) }
  const commit = () => { add(typed.split(/[、,，;；\n]/)); setTyped('') }

  const prepare = async (all: Promise<Material[]>) => {
    setProblem('')
    setRead('')
    setReading(n => n + 1)
    const job = all.then(m => app.prepare(m))
    pending.current.push(job)
    try {
      const got = await job
      setForm(f => fill(f, got))
      setMaybe(m => [...m, ...got.maybe])
      setOpen(true)
      setRead(got.words.length ? `已填好会议信息，找到 ${got.words.length} 个本场热词` : got.maybe.length ? '找到一些可能的热词，请在下面挑选' : '没有找到人名和专有词')
      void app.checkWords(got.words).catch(() => {})
    } catch (e) { log.bad(e, '读材料'); setProblem((e as Error).message) } finally { pending.current = pending.current.filter(x => x !== job); setReading(n => n - 1) }
  }
  const read = (files: File[]) => void prepare(Promise.all(files.map(readMaterial)).then(x => x.flat()))
  const take = (files: File[]) => void app.takeTranscripts(files, { context: context(), title }, later()).then(rest => { if (rest.length) read(rest) }).catch(app.fail)
  const paste = async () => {
    const text = await navigator.clipboard.readText().catch(() => undefined)
    if (text === undefined) { setOpen(true); setProblem('浏览器没有允许读取剪贴板，请把文字粘贴到「背景材料」里。') } else if (text.trim().length < 2) setProblem('剪贴板里没有文字，请先复制会议邀请。')
    else if (!await app.importTranscript(text, {}, { context: context(), title })) void prepare(Promise.resolve([readText(text)]))
  }
  useEffect(() => { if (papers.length) { read(papers); onPapers() } }, [papers])
  const later = () => { const jobs = [...pending.current]; return (id: string) => { for (const p of jobs) void p.then(f => app.enrich(id, f)).catch(() => {}) } }
  const context = (): MeetingContext => { const n = Number(count); return { attendees, agenda, background, words: typed.trim() ? [...words, ...typed.split(/[、,，;；\n]/).map(x => x.trim()).filter(Boolean)] : words, speakers: n >= 1 && n <= 20 ? Math.floor(n) : undefined, after: last?.id ?? picked } }

  const begin = async () => {
    setBusy(true)
    setProblem('')
    try {
      const enrich = later()
      enrich((await Live.start(app, { title, mic, remote, room: mode === 'room', context: context() })).id)
    } catch (e) { log.bad(e, '开始开会'); if (e instanceof CaptureError || e instanceof Error) setProblem(e.message) } finally { setBusy(false) }
  }

  return (
    <div className="start">
      <Hero title={['今天开', '什么会？']} mood={busy ? 'listen' : reading > 0 ? 'search' : app.down.length ? 'oops' : 'idle'}>{can.share && <Segmented label="会议方式" value={mode} options={[['online', '线上会议'], ['room', '现场会议']]} onChange={v => app.set({ room: v === 'room' })} />}</Hero>
      {app.down.length > 0 && <div className="notice down" role="status"><p>{app.down.length > 1 ? '识别和写纪要的服务' : app.down[0] === 'asr' ? '识别服务' : '写纪要的服务'}现在连不上。{app.down.includes('asr') ? '可以照常录音，恢复后会补上文字。' + (s.spoken ? '' : '也可以改用本机识别。') : '可以照常开会，恢复后会自动写纪要。'}</p>{app.down.includes('asr') && !s.spoken && <button type="button" onClick={() => app.set({ engine: 'local' })}>改用本机识别</button>}<ReportButton what={`连不上 ${app.down.join('、')}`} /></div>}
      <Stopped />
      {mode === 'online' && <>
        <div className="tiles sources" role="radiogroup" aria-label="对方的声音">{SOURCES.map(([v, icon, name, help]) => (
          <button type="button" role="radio" aria-checked={remote === v} className="tile" key={v} onClick={() => app.set({ remote: v })}><span className="badge"><Icon name={icon} size={19} /></span><b>{name}</b><small>{help}</small></button>
        ))}</div>
        {remote !== 'none' && <p className="hint">
          {remote === 'app' && <>点「开始听」后，在浏览器弹出的窗口里选中会议软件，并{soundSwitch('app')}。{platform() === 'windows' ? '需要 Windows 11。' : platform() === 'mac' ? '需要 macOS 14.2 以上。' : ''}{!can.windowAudio && <strong>当前浏览器版本可能不支持，建议用 141 以上的 Chrome 或 Edge。</strong>}</>}
          {remote === 'system' && <>选中整个屏幕，并{soundSwitch('system')}。通知音、音乐等其他声音也会录进去。</>}
          {remote === 'tab' && <>选中会议所在的标签页，并{soundSwitch('tab')}。</>}
          浏览器会同时请求画面，喵记不保存画面。
        </p>}
      </>}
      {platform() === 'mac' && (remote === 'app' || remote === 'system') && !s.heardOthers && <div className="notice"><p>第一次用这个浏览器录对方的声音，要先在 Mac 的「录屏与系统录音」里允许它，再重启浏览器，否则录不到。列表里没有这个浏览器时，先点一次「开始听」。</p><a className="button" href={MAC_SOUND_SETTINGS}>打开系统设置</a></div>}
      <div className="setup">
      <section className="card line">
        <span><b>{mode === 'room' ? '麦克风' : '我的麦克风'}</b>{mode === 'online' && mic && remote !== 'none' && <small className="help">在 Teams 里静音，不会关掉这里的麦克风。</small>}</span>
        <span className="grow" />
        {mic && <select aria-label="麦克风" value={mics.some(m => m.deviceId === s.micId) ? s.micId : ''} onChange={e => app.set({ micId: e.target.value })}><option value="">系统默认</option>{mics.filter(m => m.deviceId && m.deviceId !== 'default' && m.label).map(m => <option key={m.deviceId} value={m.deviceId}>{m.label}</option>)}</select>}
        {mode === 'online' && remote !== 'none' && <Toggle label="录我的麦克风" on={s.mic} onChange={v => app.set({ mic: v })} />}
      </section>
      {app.asrServer && <section className="card line">
        <span><b>会上说的语言</b>{s.spoken && <small className="help">也能夹着中文和英文说</small>}</span>
        <span className="grow" />
        <SpokenSelect value={s.spoken} onChange={v => app.set({ spoken: v })} />
      </section>}
      <section className="card line papers">
        <span role="status"><b>会议邀请和材料</b>{reading > 0 ? <small className="help busy"><Cat mood="search" size={30} />正在找人名和专有词，可以先开始听</small> : <small className="help">{told || '放进来，自动填好会议信息和本场热词'}</small>}</span>
        <span className="grow" />
        <button type="button" onClick={() => pick(MATERIALS, take, { multiple: true })}>选择文件</button>
        <button type="button" onClick={() => void paste()}>粘贴文字</button>
      </section>
      </div>
      {app.list.some(ready) && <section className="card last">
        <div className="line"><b>接着上次的会</b><span className="grow" /><AfterSelect value={last?.id ?? ''} onChange={after} /></div>
        {last && (left.length ? <LeftList key={last.id} items={left} /> : <p className="help">没有留下没做完的事</p>)}
      </section>}
      <button type="button" className="fold" aria-expanded={open} onClick={() => setOpen(!open)}><Icon name="down" size={14} />会议信息<small>填了之后，人名和术语会听得更准</small></button>
      {open && <section className="card info">
        <label>名称<input value={title} onChange={e => put({ title: e.target.value })} placeholder="例如：三季度风险评审会" /></label>
        <label>参会人<input value={attendees} onChange={e => put({ attendees: e.target.value })} placeholder="用顿号或空格隔开" /></label>
        <label>议程<textarea rows={2} value={agenda} onChange={e => put({ agenda: e.target.value })} /></label>
        <label>背景材料<textarea rows={3} value={background} onChange={e => put({ background: e.target.value })} /></label>
        <label>说话的人数<input inputMode="numeric" value={count} onChange={e => setCount(e.target.value.replace(/\D/g, ''))} placeholder={mode === 'room' ? '不确定就不填' : '不含自己，不确定就不填'} /></label>
        <div className="field"><span>本场热词</span>
          <div className="chips">{words.map(w => <span className={`chip ${app.unencodable.has(w) ? 'bad' : ''}`} key={w} title={app.unencodable.has(w) ? '识别模型认不出这个词的写法，不会起作用' : undefined}>{w}<button type="button" aria-label={`去掉 ${w}`} onClick={() => put({ words: words.filter(x => x !== w) })}><Icon name="close" size={11} /></button></span>)}
            <input aria-label="添加热词" value={typed} onChange={e => setTyped(e.target.value)} onBlur={() => typed.trim() && commit()} onKeyDown={e => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); commit() } }} placeholder="输入后按回车" /></div>
        </div>
        {found.length > 0 && <div className="field"><span>从上面找到的词</span><div className="chips">{found.map(w => <span className="chip add" key={w}><button type="button" onClick={() => add([w])}>＋ {w}</button><button type="button" aria-label={`不要 ${w}`} onClick={() => setSkipped([...skipped, w])}><Icon name="close" size={11} /></button></span>)}<button type="button" className="link" onClick={() => add(found)}>全部加入</button></div></div>}
      </section>}
      <div className="go">
        {problem && <div className="alert" role="alert"><p>{problem}</p><ReportButton what={problem} /></div>}
        {!can.mic && <p className="alert">{can.secure ? '这个浏览器不能录音，请用新版 Chrome 或 Edge。' : '当前网址不能录音，请换用 https:// 开头的网址打开。'}</p>}
        <button type="button" className="listen" onClick={() => void begin()} disabled={busy || !can.mic}><Icon name="mic" size={20} />{busy ? '正在打开…' : '开始听'}</button>
        <button type="button" className="link" onClick={onAudioCheck}>检查声音</button>
        <button type="button" className="link" onClick={() => onImport({ context: context(), title }, later())}>导入录音或文字稿</button>
        {!app.sessions.size && <button type="button" className="link" onClick={() => void fetch('./sample.m4a').then(r => r.blob()).then(b => app.importAudio(new File([b], '示例会议.m4a', { type: 'audio/mp4', lastModified: Date.now() }), {})).catch(app.fail)}>听一段英文示例</button>}
      </div>
      {toLoad > 0 && !app.asrServer && <p className="hint">第一次使用需要下载识别模型（约 {megabytes(toLoad)}），之后不用联网。下载时也可以先开始，录音不会漏。</p>}
      <p className="hint">{app.asrServer ? `录音会传给你设置的识别服务转成文字。${app.ai ? '文字会发给你设置的 AI 接口。' : ''}` : app.ai ? '录音和声纹只存在这个浏览器里，文字会发给你设置的 AI 接口。' : '录音、文字和声纹只存在这个浏览器里。'}录音前请告诉参会的人。</p>
    </div>
  )
}
