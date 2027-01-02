import { ReportButton } from './Report.tsx'
import { Checking } from './Checking.tsx'
import { Speakers } from './Speakers.tsx'
import { useDeferredValue, useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { useApp, type App } from '../app/app.ts'
import type { Live } from '../app/live.ts'
import { allowAlerts, permission } from '../app/alerts.ts'
import { gapText } from '../core/gaps.ts'
import { clock, displayTitle, lengthText, pad, writeSession, type Session, type Track } from '../core/models.ts'
import { docx, html } from '../core/document.ts'
import { markdown, frontmatter, srt, stem, txt, type Scope } from '../core/export.ts'
import { CaptureError, meter, MAC_SOUND_SETTINGS, microphones, platform, soundSwitch } from '../audio/capture.ts'
import { shown } from '../core/correction.ts'
import type { Way } from '../core/interpret.ts'
import { isCable } from '../app/cable.ts'
import { AUTO } from '../core/languages.ts'
import { typed } from '../core/spread.ts'
import { heardWords } from '../core/heard.ts'
import { notesEmpty } from '../core/models.ts'
import { labels } from '../core/speakers.ts'
import { active } from '../core/vocabulary.ts'
import { Confirm, Icon, Modal, Pop, save, Segmented, SpokenSelect, Toggle } from './bits.tsx'
import { Cat } from './Cat.tsx'
import { Dial, Roll, Track as Scrub, Wave } from './motion.tsx'
import { MicModal } from './MicModal.tsx'
import { AfterModal, LeftList } from './Left.tsx'
import { ready } from '../core/series.ts'
import { OnePage } from './OnePage.tsx'
import { NotesPanel } from './Notes.tsx'
import { player } from './player.ts'
import { SpreadList, useSpread } from './Spread.tsx'
import { FullSubtitles, openWindow, WindowSubtitles } from './Subtitles.tsx'
import { Transcript } from './Transcript.tsx'

function Title({ s }: { s: Session }) {
  const app = useApp()
  const [text, setText] = useState<string>()
  const title = displayTitle(s)
  if (text === undefined) return <h1><button type="button" title="改标题" onClick={() => setText(title)}>{title}</button></h1>
  const done = () => { if (text.trim() !== title) app.rename(s.id, text); setText(undefined) }
  return <h1><input autoFocus value={text} aria-label="会议标题" onChange={e => setText(e.target.value)} onBlur={done} onKeyDown={e => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) done(); if (e.key === 'Escape') setText(undefined) }} /></h1>
}

function ExportMenu({ s, at, onPicture, onClose }: { s: Session; at: DOMRect; onPicture?: () => void; onClose: () => void }) {
  const app = useApp()
  const [scope, setScope] = useState<Scope>(s.notes ? 'both' : 'transcript')
  const name = stem(s)
  const [tracks, setTracks] = useState<Track[]>([])
  useEffect(() => { void app.tracksOf(s.id).then(setTracks) }, [s.id])
  const go = (ext: string, text: Blob | string, type: string) => { save(`${name}.${ext}`, text, type); onClose() }
  const audio = async (t: Track[], suffix = '') => { onClose(); const b = await app.audioFile(s.id, t); if (b) save(`${name}${suffix}.wav`, b); else app.say('没有可以导出的录音') }
  return (
    <Pop at={at} label="导出" onClose={onClose}>
      <Segmented label="导出内容" value={scope} options={[['both', '纪要和全文'], ['notes', '只要纪要'], ['transcript', '只要全文']]} onChange={setScope} />
      <div className="menu">
        <button type="button" disabled={scope === 'notes' && !s.notes} onClick={() => go('md', frontmatter(s) + markdown(s, scope), 'text/markdown')}>Markdown<small>可放进 Obsidian</small></button>
        <button type="button" disabled={scope === 'notes' && !s.notes} onClick={() => go('docx', new Blob([docx(s, scope)], { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' }), '')}>Word</button>
        <button type="button" disabled={scope === 'notes' && !s.notes} onClick={() => go('html', html(s, scope), 'text/html')}>网页文件<small>发给别人，用浏览器打开</small></button>
        <button type="button" disabled={!onPicture} onClick={onPicture}>一页图<small>纪要做成一张图片，发群或汇报用</small></button>
        <button type="button" disabled={scope === 'notes' && !s.notes} onClick={() => go('txt', txt(s, scope), 'text/plain')}>纯文本 TXT</button>
        <button type="button" onClick={() => go('srt', srt(s), 'application/x-subrip')}>字幕 SRT</button>
        <button type="button" onClick={() => { save('session.json', writeSession(s), 'application/json'); onClose() }}>完整记录 JSON<small>可导回喵记</small></button>
        {s.hasAudio && <button type="button" onClick={() => void audio(tracks)}>录音 WAV</button>}
        {tracks.length > 1 && <><button type="button" onClick={() => void audio(['remote'], ' 对方')}>只要对方的录音</button><button type="button" onClick={() => void audio(['mic'], ' 我')}>只要我的录音</button></>}
      </div>
    </Pop>
  )
}

function Again({ s, onClose }: { s: Session; onClose: () => void }) {
  const app = useApp()
  const [spoken, setSpoken] = useState(s.web?.language ?? '')
  return <Modal title="重新转写" onClose={onClose}>
    <p className="body">用录音重新识别整场会议，并按现在的词库加强热词。{s.lines.length > 0 && '现在的文字、改动和纪要会被替换。'}</p>
    {app.asrServer && <label className="line"><span>会上说的语言</span><span className="grow" /><SpokenSelect value={spoken} onChange={setSpoken} /></label>}
    <footer><button type="button" onClick={onClose}>取消</button><button type="button" className="primary" onClick={() => { player.release(); void app.retranscribe(s.id, spoken || undefined); onClose() }}>开始</button></footer>
  </Modal>
}

function Regroup({ s, onClose }: { s: Session; onClose: () => void }) {
  const app = useApp()
  const [n, setN] = useState(String(s.web?.context?.speakers ?? ''))
  const go = () => { const v = Number(n); void app.regroup(s.id, v >= 1 && v <= 20 ? Math.floor(v) : undefined); onClose() }
  return <Modal title="重新区分说话人" onClose={onClose}>
    <p className="body">按录音重新分一遍。你改过的名字和单独指定的段落会保留。</p>
    <label className="line"><span>{s.room ? '一共几个人说话' : '对方有几个人说话'}</span><span className="grow" /><input className="short" inputMode="numeric" value={n} placeholder="自动" onChange={e => setN(e.target.value.replace(/\D/g, ''))} /></label>
    <footer><button type="button" onClick={onClose}>取消</button><button type="button" className="primary" onClick={go}>开始</button></footer>
  </Modal>
}

function Replace({ s, onClose }: { s: Session; onClose: () => void }) {
  const app = useApp()
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const a = useDeferredValue(from.trim())
  const b = useDeferredValue(to.trim())
  const swaps = useMemo(() => (a && b && a !== b && !b.includes(a) ? [typed(a, b)] : []), [a, b])
  const spread = useSpread(s, swaps, { all: true })
  return <Modal title="全文替换" onClose={onClose}>
    <form onSubmit={e => { e.preventDefault(); app.correct(s.id, spread.chosen()); onClose() }}>
      <div className="info"><label>把<input autoFocus value={from} onChange={e => setFrom(e.target.value)} /></label><label>换成<input value={to} onChange={e => setTo(e.target.value)} /></label></div>
      {swaps.length > 0 && !spread.spots.length ? <p className="help">没有找到「{a}」</p> : <SpreadList {...spread} />}
      <footer><button type="button" onClick={onClose}>取消</button><button className="primary" disabled={a !== from.trim() || b !== to.trim() || !spread.count}>替换</button></footer>
    </form>
  </Modal>
}

function MicMenu({ live, at, onClose }: { live: Live; at: DOMRect; onClose: () => void }) {
  const app = useApp()
  const [list, setList] = useState<MediaDeviceInfo[]>([])
  useEffect(() => { void microphones().then(setList) }, [])
  return <Pop at={at} label="麦克风" onClose={onClose}><div className="menu">
    {live.has('mic') && <button type="button" onClick={() => { live.mute('mic'); onClose() }}>{live.lane('mic').muted ? '打开麦克风' : '关闭麦克风'}</button>}
    {list.map(d => <button type="button" key={d.deviceId} onClick={() => { onClose(); void live.useMic(d.deviceId).catch(app.fail) }}>{d.label === live.micLabel && <Icon name="check" size={13} />}{d.label || '麦克风'}</button>)}
  </div></Pop>
}

function again(app: App, live: Live, source?: 'app' | 'system' | 'tab'): void {
  const want = source ?? (live.source === 'none' ? 'app' : live.source)
  void live.shareAgain(want).catch(e => { if (!(e instanceof CaptureError && e.kind === 'cancelled')) app.fail(e) })
}

const loud = (live: Live, t: Track): number => { const l = live.lane(t); return l.muted || live.paused || !live.has(t) ? 0 : 0.96 * meter(l.level) ** 2 }

function LiveBar({ live }: { live: Live }) {
  const app = useApp()
  const [, second] = useState(0)
  const sound = () => Math.max(loud(live, 'remote'), loud(live, 'mic'))
  const blocked = platform() === 'mac' && live.source !== 'tab' && !app.settings.heardOthers
  useEffect(() => { const t = setInterval(() => second(Math.floor(live.time)), 200); return () => clearInterval(t) }, [live])
  return (
    <div className="live-bar">
      <div className={`now ${live.paused ? 'paused' : ''}`}>
        <Cat mood={live.stopping ? 'write' : live.paused ? 'rest' : live.stalled || live.lost.size ? 'oops' : 'listen'} level={sound} pace={2} />
        <span className={`state ${live.paused || live.stalled ? '' : 'on'}`}><span className="lab"><i className="dot" />{live.stopping ? '正在收尾' : live.paused ? '已暂停' : live.stalled ? '录音停住了' : '正在听'}</span><b><Roll text={clock(live.time)} /></b></span>
        <Wave read={sound} />
        <button type="button" className="round" aria-label={live.paused ? '继续' : '暂停'} title={live.paused ? '继续' : '暂停'} onClick={() => live.pause()} disabled={live.stopping}><Icon name={live.paused ? 'play' : 'pause'} size={20} fill={live.paused} /></button>
        <button type="button" className="round end" onClick={() => void live.stop().catch(app.fail)} disabled={live.stopping}><Icon name="stop" size={18} fill />结束</button>
      </div>
      {live.stalled && <div className="notice"><p>录音停住了，正在恢复。一直恢复不了的话，请结束会议，刷新网页后再开始。</p></div>}
      {live.unsaved && <div className="notice" role="alert"><p>{live.unsaved}</p></div>}
      {live.lost.has('remote') && <div className="notice"><p>共享已停止，现在听不到对方的声音。</p><button type="button" className="primary" onClick={() => again(app, live)}>重新共享</button></div>}
      {live.lost.has('mic') && <div className="notice"><p>麦克风断开了，现在录不到你的声音。</p><button type="button" className="primary" onClick={() => void live.useMic(app.settings.micId).catch(app.fail)}>重新连接</button></div>}
      {live.silent('remote') && <div className="notice"><p>一直没有听到对方的声音。{live.source === 'app' ? `有些会议软件（如腾讯会议）选窗口录不到声音，请改录整个系统的声音：选中整个屏幕，并${soundSwitch('system')}。` : '请确认会议里有人说话，并且分享时打开了音频开关。'}{blocked && '还是没有的话，多半是 Mac 没有允许这个浏览器录音：请先结束会议，在「录屏与系统录音」里允许它，再重启浏览器。'}</p>{live.source === 'app' && <button type="button" className="primary" onClick={() => again(app, live, 'system')}>改录整个系统的声音</button>}<button type="button" onClick={() => again(app, live)}>重新选择</button>{blocked && <a className="button" href={MAC_SOUND_SETTINGS}>打开系统设置</a>}</div>}
      {live.silent('mic') && <div className="notice"><p>麦克风一直没有声音，请检查是不是选错了设备或被系统静音。</p></div>}
      {live.model === 'loading' && <div className="notice"><p>{app.downloads.size ? `正在下载识别模型 ${Math.round([...app.downloads.values()][0] * 100)}%` : '正在准备识别'}，录音已经开始，文字稍后补上。</p></div>}
      {live.model === 'failed' && <div className="notice"><p>识别没有启动：{live.modelProblem}。录音正常，结束后也可以再转写。</p><button type="button" onClick={() => live.retryModel()}>重试</button><ReportButton what={`识别没有启动：${live.modelProblem}`} /></div>}
      {live.away && <div className="notice"><p>{live.away}。录音照常，恢复后会补上文字。</p></div>}
      {app.settings.alerts && !live.stopping && permission() === 'default' && <div className="notice"><p>共享断开、录音停住时，用桌面通知提醒你？不会响。</p><button type="button" onClick={() => void allowAlerts().then(app.changed)}>提醒我</button><button type="button" className="link" onClick={() => app.set({ alerts: false })}>不用</button></div>}
      {live.model === 'ready' && !live.away && live.behind > 8 && <div className="notice"><p>{live.server ? '识别服务' : '电脑'}有点忙，文字慢了约 {Math.round(live.behind)} 秒，录音不受影响。</p></div>}
    </div>
  )
}

function Interpreting({ live }: { live: Live }) {
  const app = useApp()
  const i = live.interpreter
  const { mic } = i.plugin
  const [install, setInstall] = useState(false)
  const lag = (way: Way) => (i.lag[way] === undefined ? null : <small>上一句说完 {i.lag[way]!.toFixed(1)} 秒后念出</small>)
  return (
    <section className="card interpreting">
      <header>{i.active && <Cat mood="speak" size={40} />}<h3>中英同声传译</h3><span className="tag">试用</span><span className="grow" />{i.active && <Segmented label="念的声音" value={app.settings.tone} options={[['male', '男声'], ['female', '女声']]} onChange={tone => app.set({ tone })} />}</header>
      <div className="line"><span className="grow"><b>我说中文，对方听英文</b>{i.on.out && lag('out')}</span><Toggle label="我说中文，对方听英文" on={i.on.out} onChange={v => live.interpret('out', v)} /></div>
      {i.on.out && (mic === 'using' ? i.lag.out === undefined && <p className="help">会议正在用喵记麦克风，别在会议里静音，否则对方听不到英文</p>
        : mic === 'locked' ? <p className="help">浏览器还没放行声音，请到会议网页的空白处点一下</p>
          : i.page === 'locked' ? <p className="help">还没有声音，请到弹出的声音页点一下“打开声音”。</p>
            : i.page === 'open' ? i.lag.out === undefined && <ol className="help"><li>在会议软件里共享声音页或电脑声音</li><li>把会议软件的麦克风静音</li></ol>
              : i.cable ? <>{isCable(live.micLabel) ? <p className="help bad">喵记的麦克风也选成了“{i.cable.mic}”，请点上面的“我”换成平时的麦克风</p>
                : i.lag.out === undefined && <p className="help">在会议软件里把麦克风选成“{i.cable.mic}”，别静音，否则对方听不到英文</p>}</>
              : mic === 'idle' ? <><p className="help">到会议网页的麦克风设置里，选“喵记麦克风”</p><button type="button" onClick={() => i.openPage()}>用会议软件开的会？改用声音页</button></>
                : <button type="button" onClick={() => i.openPage()}>重新打开声音页</button>)}
      <div className="line"><span className="grow"><b>对方说英文，我听中文</b>{i.on.in && lag('in')}</span><Toggle label="对方说英文，我听中文" on={i.on.in} onChange={v => live.interpret('in', v)} /></div>
      {i.on.in && i.on.out && i.route === 'page' && <p className="help">共享电脑声音时，对方也会听到中文</p>}
      {i.aloud && i.lag.out === undefined && i.lag.in === undefined && <p className="help"><b>请戴耳机</b>，不然念出来的声音会混进麦克风</p>}
      {i.on.out && !i.cable && mic === 'none' && <button type="button" className="link" onClick={() => setInstall(true)}>不想共享声音？让对方从麦克风听英文</button>}
      {i.problem && <div className="line help bad" role="status"><span className="grow">{i.problem}</span><ReportButton what={i.problem} /></div>}
      {install && <MicModal plugin={mic !== 'none'} cable={i.cable?.mic} onClose={() => setInstall(false)} />}
    </section>
  )
}

function LiveSide({ live, hot, onSettings }: { live: Live; hot: string[]; onSettings: () => void }) {
  const app = useApp()
  const [mic, setMic] = useState<DOMRect>()
  const heard = heardWords(live.session.lines, hot)
  const remote = live.has('remote')
  const mine = live.session.room ? '现场' : '我'
  const left = app.leftBefore(live.session)
  const [had] = useState(left.length > 0)
  return (
    <div className="live-side">
      <section className="card lanes">
        {(remote || live.session.web?.tracks?.includes('remote')) ? <div className="lane"><b title={live.remoteLabel}>对方</b><Wave read={() => loud(live, 'remote')} /><Toggle label="录对方的声音" on={remote && !live.lane('remote').muted} disabled={!remote} onChange={() => live.mute('remote')} /></div>
          : !live.session.room && <button type="button" className="link" onClick={() => again(app, live, 'app')}>加上对方的声音</button>}
        <div className="lane"><button type="button" className="pick" aria-label="选择麦克风" title={live.micLabel || '选择麦克风'} onClick={e => setMic(e.currentTarget.getBoundingClientRect())}><b>{mine}</b><Icon name="down" size={12} /></button><Wave read={() => loud(live, 'mic')} /><Toggle label="录我的麦克风" on={live.has('mic') && !live.lane('mic').muted} onChange={() => { if (live.has('mic')) live.mute('mic'); else void live.useMic(app.settings.micId).catch(app.fail) }} /></div>
      </section>
      <section className="card line wide-only"><b>边听边翻译</b><span className="grow" /><Toggle label="边听边翻译" on={app.settings.translate && app.canTranslate} onChange={v => { if (app.canTranslate) void app.setTranslate(v); else onSettings() }} /></section>
      {app.canInterpret && !live.session.room && (!live.session.web?.language || live.session.web.language === AUTO) && <Interpreting live={live} />}
      {(had || left.length > 0) && <section className="card before"><h3>上次留下的事</h3><LeftList items={left} /></section>}
      {hot.length > 0 && <section className="card heard"><h3>听到的热词</h3>{heard.length ? <div className="chips">{heard.map(w => <span className="chip hit" key={w}>{w}</span>)}</div> : <p className="help">还没有听到</p>}</section>}
      {mic && <MicMenu live={live} at={mic} onClose={() => setMic(undefined)} />}
    </div>
  )
}

function speech(s: Session, total: number): (n: number) => Float32Array {
  return n => {
    const out = new Float32Array(n)
    if (!total) return out
    s.lines.forEach((l, i) => {
      const said = [...shown(l)]
      const end = Math.min(s.lines[i + 1]?.t ?? total, l.t + said.length * 0.3 + 1)
      said.forEach((c, k) => { if (/[\p{L}\p{N}]/u.test(c)) out[Math.min(n - 1, Math.max(0, Math.floor((l.t + (end - l.t) * k / said.length) / total * n)))]++ })
    })
    const top = Math.max(1, ...out)
    return out.map(v => 0.1 + 0.85 * Math.sqrt(v / top))
  }
}

function PlayBar({ s }: { s: Session }) {
  useSyncExternalStore(player.subscribe, player.snapshot)
  const mine = player.id === s.id
  const total = mine && player.duration ? player.duration : s.web?.seconds ?? 0
  const t = mine ? player.time : 0
  const heights = useMemo(() => speech(s, total), [s.lines, total])
  return <div className="play-bar"><button type="button" className="round" aria-label={mine && player.playing ? '暂停' : '播放录音'} title={mine && player.playing ? '暂停' : '播放录音'} onClick={() => player.toggle(s.id)} disabled={mine && player.loading}><Icon name={mine && player.playing ? 'pause' : 'play'} size={18} fill={!(mine && player.playing)} /></button><span>{clock(t)}</span><span className="scrub"><Scrub heights={heights} at={total ? t / total : 0} /><input type="range" min={0} max={Math.max(1, total)} step={0.1} value={t} aria-label="播放位置" aria-valuetext={clock(t)} onChange={e => { const v = Number(e.target.value); if (mine) player.seek(v); else void player.play(s.id, v) }} /></span><span>{clock(total)}</span><button type="button" className="rate" aria-label="播放速度" title="播放速度" onClick={() => player.speed()}>{player.rate}×</button></div>
}

function CopyNotes({ s }: { s: Session }) {
  const app = useApp()
  const [done, setDone] = useState(false)
  useEffect(() => { if (!done) return; const t = setTimeout(() => setDone(false), 1700); return () => clearTimeout(t) }, [done])
  return <button type="button" className="primary" aria-label={done ? '已复制' : '复制纪要'} title="复制纪要" onClick={() => void navigator.clipboard.writeText(markdown(s, 'notes')).then(() => setDone(true)).catch(() => app.say('复制不了，请用导出'))}><Icon name={done ? 'check' : 'copy'} /><span>{done ? '已复制' : '复制纪要'}</span></button>
}

export function Meeting({ s, query, at, onOpen, onSettings }: { s: Session; query: string; at?: { t: number }; onOpen: (id: string, t?: number) => void; onSettings: (page?: string) => void }) {
  const app = useApp()
  const live = app.live?.id === s.id ? app.live : undefined
  const [menu, setMenu] = useState<{ kind: 'export' | 'more' | 'view'; at: DOMRect }>()
  const [dialog, setDialog] = useState<'again' | 'delete' | 'regroup' | 'replace' | 'audio' | 'check' | 'after' | 'picture'>()
  const [tab, setTab] = useState<'notes' | 'text'>('text')
  const [jump, setJump] = useState<{ t: number; n: number }>()
  const [full, setFull] = useState(false)
  const [win, setWin] = useState<Window | null>(null)
  const running = app.jobs.get(s.id)
  const review = running?.kind === 'review' ? running : undefined
  const job = review ? undefined : running
  const whole = app.translatingAll(s.id)
  const gaps = s.hasAudio && s.lines.length ? s.web?.gaps : undefined
  const d = new Date(s.startedAt)
  const who = labels(s)
  const terms = app.vocabulary.terms
  const own = s.web?.context?.words
  const hot = useMemo(() => [...(own ?? []), ...terms.filter(active).map(t => t.word)], [terms, own])
  const [ask, setAsk] = useState(false)
  const asking = !live && !job && who.any && (ask || s.web?.confirmed === false)
  const go = (t: number) => { setTab('text'); setTimeout(() => setJump({ t, n: Date.now() }), 0) }
  useEffect(() => { if (at) go(at.t) }, [at])
  const anyDst = s.lines.some(l => l.dst)
  const open = (kind: 'export' | 'more' | 'view') => (e: React.MouseEvent) => setMenu({ kind, at: e.currentTarget.getBoundingClientRect() })
  const act = (f: () => void) => () => { setMenu(undefined); f() }
  return (
    <div className={`meeting ${app.settings.hiddenNotes ? 'no-notes' : ''} ${live ? 'live' : ''}`} data-tab={tab}>
      {live && <LiveBar live={live} />}
      <header className="top">
        <div className="name-of"><Title s={s} /><div className="meta">{d.getMonth() + 1}月{d.getDate()}日 {pad(d.getHours())}:{pad(d.getMinutes())}{!live && ` · ${lengthText(s)}`}{s.sourceFile && ` · ${s.sourceFile}`}</div></div>
        <div className="tab-set" role="tablist"><button type="button" role="tab" aria-selected={tab === 'notes'} onClick={() => setTab('notes')}>纪要</button><button type="button" role="tab" aria-selected={tab === 'text'} onClick={() => setTab('text')}>文字记录 <small>{s.lines.length || ''}</small></button></div>
        <div className="acts">
          {(anyDst || (live && app.settings.translate)) && <Segmented label="显示" value={app.settings.display} options={[['both', '双语'], ['source', '原文'], ['target', '译文']]} onChange={v => app.set({ display: v })} />}
          <button type="button" className="quiet" onClick={open('view')} aria-label="字幕和显示" title="字幕和显示"><Icon name="text" /></button>
          <button type="button" className="quiet" onClick={open('export')} disabled={!s.lines.length && !s.hasAudio}>导出</button>
          <button type="button" className="quiet" onClick={open('more')} aria-label="更多" title="更多"><Icon name="more" /></button>
          {!live && !notesEmpty(s.notes) && <CopyNotes s={s} />}
        </div>
      </header>
      <div className="cols">
        <div className="page">
          {!live && s.hasAudio && <PlayBar s={s} />}
          <div className="card sheet"><div className="scroll"><div className="body-pane">
            {job && <div className="job" role="status"><Dial value={job.done > 0 ? job.done : undefined} mood={job.kind === 'voices' || job.kind === 'review' ? 'search' : 'listen'} /><p>{job.text}</p><button type="button" className="link" onClick={() => app.cancel(s.id)}>取消</button></div>}
            {!live && !job && gaps && <div className="alert"><p>有 {gapText(gaps)}没有转成文字。{s.web?.pending?.step === 'text' && app.asrServer ? '录音已保留，稍后会自动补上。' : '录音已保留。'}</p><button type="button" disabled={!!running} onClick={() => void app.catchUpText(s.id)}>{s.web?.pending?.step === 'text' ? '现在补上' : '补上文字'}</button></div>}
            {review && <div className="line" role="status"><span>{review.text}{review.done > 0 && ` ${Math.round(review.done * 100)}%`}</span><button type="button" className="link" onClick={() => app.cancel(s.id)}>取消</button></div>}
            {whole > 0 && <div className="line" role="status"><span>正在翻译全文，还剩 {whole} 句</span><button type="button" className="link" onClick={() => app.stopTranslating(s.id)}>取消</button></div>}
            {app.translateProblem && (live ? app.settings.translate : app.translatingCount > 0 || anyDst) && <div className="alert"><p>翻译没有成功：{app.translateProblem}</p><ReportButton what={`翻译没有成功：${app.translateProblem}`} /></div>}
            {s.web?.untimed && <p className="help">文字稿没带时间，左边的时间按字数估算。</p>}
            {asking && <Speakers key={s.lines.length} s={s} onClose={() => { setAsk(false); if (s.web?.confirmed === false) app.mutate(s.id, x => ({ ...x, web: { ...x.web, confirmed: true } })) }} />}
            <div className="text-pane"><Transcript key={s.id} s={s} query={query} hot={hot} jump={jump} onCheck={() => setDialog('check')} /></div>
            <div className="notes-inline"><NotesPanel s={s} onJump={go} onOpen={onOpen} onSettings={() => onSettings('ai')} /></div>
          </div></div></div>
        </div>
        {(live || !app.settings.hiddenNotes) && <div className="rail">
          {live && <LiveSide live={live} hot={hot} onSettings={() => onSettings('ai')} />}
          {!app.settings.hiddenNotes && <aside className="notes-side card scroll" aria-label="纪要"><NotesPanel s={s} onJump={go} onOpen={onOpen} onSettings={() => onSettings('ai')} /></aside>}
        </div>}
      </div>

      {menu?.kind === 'export' && <ExportMenu onPicture={live || notesEmpty(s.notes) ? undefined : act(() => setDialog('picture'))} s={s} at={menu.at} onClose={() => setMenu(undefined)} />}
      {menu?.kind === 'view' && <Pop at={menu.at} label="字幕和显示" onClose={() => setMenu(undefined)}>
        <div className="line"><span>文字大小</span><span className="grow" /><span className="size"><button type="button" aria-label="字小一点" onClick={() => app.set({ textSize: Math.max(12, app.settings.textSize - 1) })}>A−</button><button type="button" aria-label="字大一点" onClick={() => app.set({ textSize: Math.min(28, app.settings.textSize + 1) })}>A＋</button></span></div>
        <div className="menu">
          <button type="button" onClick={() => app.set({ follow: !app.settings.follow })}>{app.settings.follow && <Icon name="check" size={13} />}自动滚动</button>
          <button type="button" onClick={() => { if (!app.canTranslate) { setMenu(undefined); onSettings('ai'); return } void app.setTranslate(!app.settings.translate) }}>{app.settings.translate && app.canTranslate && <Icon name="check" size={13} />}边听边翻译</button>
          {!live && s.lines.length > 0 && app.canTranslate && <button type="button" onClick={act(() => void app.translateAll(s.id))}>翻译全文</button>}
          <button type="button" onClick={act(() => setFull(true))}><Icon name="full" size={14} />全屏字幕</button>
          <button type="button" onClick={act(() => void openWindow().then(w => (w ? setWin(w) : app.say('浏览器拦住了字幕窗口，请允许本页弹出窗口'))).catch(app.fail))}><Icon name="pip" size={14} />字幕小窗</button>
          <button type="button" className="only-wide" onClick={() => app.set({ hiddenNotes: !app.settings.hiddenNotes })}><Icon name="right" size={14} />{app.settings.hiddenNotes ? '显示右侧纪要' : '隐藏右侧纪要'}</button>
        </div>
      </Pop>}
      {menu?.kind === 'more' && <Pop at={menu.at} label="更多" onClose={() => setMenu(undefined)}><div className="menu">
        {app.fixes.undoable(s.id) && <button type="button" onClick={act(() => app.undoFix(s.id))}>撤销上次改字</button>}
        <button type="button" disabled={!s.lines.length} onClick={act(() => setDialog('replace'))}>全文替换</button>
        {!live && <button type="button" disabled={!!running || !s.lines.length} onClick={act(() => setDialog('check'))}>{s.hasAudio ? '听录音核对' : '核对听不准的地方'}</button>}
        {!live && app.ai && s.lines.length > 0 && app.list.some(x => x.startedAt < s.startedAt && ready(x)) && <button type="button" disabled={!!running || app.catching.has(s.id)} onClick={act(() => setDialog('after'))}>接着哪场会</button>}
        {!live && s.hasAudio && <button type="button" disabled={!!running} onClick={act(() => setDialog('again'))}>重新转写</button>}
        {!live && s.hasAudio && s.lines.length > 0 && <button type="button" disabled={!!running} onClick={act(() => setDialog('regroup'))}>重新区分说话人</button>}
        {!live && who.any && <button type="button" disabled={!!job} onClick={act(() => setAsk(true))}>确认说话人</button>}
        {!live && who.any && app.ai && <button type="button" onClick={act(() => void app.guessNames(s.id).then(() => app.say('已按谈话内容猜过名字')))}>按内容猜名字</button>}
        {!live && s.hasAudio && <button type="button" disabled={!!running} onClick={act(() => setDialog('audio'))}>只删录音</button>}
        {!live && <button type="button" className="red" onClick={act(() => setDialog('delete'))}>删除会议</button>}
      </div></Pop>}
      {dialog === 'picture' && <OnePage s={s} onClose={() => setDialog(undefined)} />}
      {dialog === 'check' && <Checking s={s} onClose={() => setDialog(undefined)} />}
      {dialog === 'after' && <AfterModal s={s} onClose={() => setDialog(undefined)} />}
      {dialog === 'again' && <Again s={s} onClose={() => setDialog(undefined)} />}
      {dialog === 'regroup' && <Regroup s={s} onClose={() => setDialog(undefined)} />}
      {dialog === 'replace' && <Replace s={s} onClose={() => setDialog(undefined)} />}
      {dialog === 'delete' && <Confirm title="删除这场会议？" text="录音、文字和纪要都会从这个浏览器里删除，不能恢复。" action="删除" onClose={() => setDialog(undefined)} onYes={() => { player.release(); void app.remove(s.id) }} />}
      {dialog === 'audio' && <Confirm title="只删录音？" text="文字和纪要保留。删掉后不能回放，也不能重新转写。" action="删除录音" onClose={() => setDialog(undefined)} onYes={() => { player.release(); void app.dropAudio(s.id) }} />}
      {full && <FullSubtitles s={s} onClose={() => setFull(false)} />}
      {win && <WindowSubtitles s={s} win={win} onClose={() => setWin(null)} />}
    </div>
  )
}
