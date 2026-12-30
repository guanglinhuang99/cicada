import { Speakers } from './Speakers.tsx'
import { useEffect, useState, useSyncExternalStore } from 'react'
import { useApp } from '../app/app.ts'
import type { Live } from '../app/live.ts'
import { clock, displayTitle, lengthText, pad, writeSession, type Session, type Track } from '../core/models.ts'
import { docx, html } from '../core/document.ts'
import { markdown, frontmatter, srt, stem, txt, type Scope } from '../core/export.ts'
import { CaptureError, meter, microphones } from '../audio/capture.ts'
import { shown } from '../core/correction.ts'
import { labels } from '../core/speakers.ts'
import { Confirm, Icon, IconButton, Modal, Pop, save, Segmented } from './bits.tsx'
import { NotesPanel } from './Notes.tsx'
import { player } from './player.ts'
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

function ExportMenu({ s, at, onClose }: { s: Session; at: DOMRect; onClose: () => void }) {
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
        <button type="button" disabled={scope === 'notes' && !s.notes} onClick={() => go('txt', txt(s, scope), 'text/plain')}>纯文本 TXT</button>
        <button type="button" onClick={() => go('srt', srt(s), 'application/x-subrip')}>字幕 SRT</button>
        <button type="button" onClick={() => { save('session.json', writeSession(s), 'application/json'); onClose() }}>完整记录 JSON<small>可导回知了</small></button>
        {s.hasAudio && <button type="button" onClick={() => void audio(tracks)}>录音 WAV</button>}
        {tracks.length > 1 && <><button type="button" onClick={() => void audio(['remote'], ' 对方')}>只要对方的录音</button><button type="button" onClick={() => void audio(['mic'], ' 我')}>只要我的录音</button></>}
      </div>
    </Pop>
  )
}

function Again({ s, onClose }: { s: Session; onClose: () => void }) {
  const app = useApp()
  return <Modal title="重新转写" onClose={onClose}>
    <p className="body">用录音重新识别整场会议，并按现在的词库加强热词。{s.lines.length > 0 && '现在的文字、改动和纪要会被替换。'}</p>
    <footer><button type="button" onClick={onClose}>取消</button><button type="button" className="primary" onClick={() => { player.release(); void app.retranscribe(s.id); onClose() }}>开始</button></footer>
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
  const count = from ? countOf(s, from) : 0
  return <Modal title="全文替换" onClose={onClose}>
    <form onSubmit={e => { e.preventDefault(); const r = app.fixes.replaceAll(s, from, to); app.applyFixes(s.id, { lines: r.lines, say: `已替换 ${r.count} 处` }); onClose() }}>
      <div className="info"><label>把<input autoFocus value={from} onChange={e => setFrom(e.target.value)} /></label><label>换成<input value={to} onChange={e => setTo(e.target.value)} /></label></div>
      <p className="help">{from ? `找到 ${count} 处` : '原始识别结果会保留，可以撤销'}</p>
      <footer><button type="button" onClick={onClose}>取消</button><button className="primary" disabled={!count || !to || to.includes(from)}>替换</button></footer>
    </form>
  </Modal>
}
const countOf = (s: Session, from: string): number => s.lines.reduce((n, l) => n + (shown(l).split(from).length - 1), 0)

function MicMenu({ live, at, onClose }: { live: Live; at: DOMRect; onClose: () => void }) {
  const app = useApp()
  const [list, setList] = useState<MediaDeviceInfo[]>([])
  useEffect(() => { void microphones().then(setList) }, [])
  return <Pop at={at} label="麦克风" onClose={onClose}><div className="menu">
    {live.has('mic') && <button type="button" onClick={() => { live.mute('mic'); onClose() }}>{live.lane('mic').muted ? '打开麦克风' : '关闭麦克风'}</button>}
    {list.map(d => <button type="button" key={d.deviceId} onClick={() => { onClose(); void live.useMic(d.deviceId).catch(app.fail) }}>{d.label === live.micLabel && <Icon name="check" size={13} />}{d.label || '麦克风'}</button>)}
  </div></Pop>
}

const Meter = ({ v }: { v: number }) => <span className="meter" aria-hidden="true"><i style={{ width: `${Math.round(meter(v) * 100)}%` }} /></span>

function LiveBar({ live }: { live: Live }) {
  const app = useApp()
  const [mic, setMic] = useState<DOMRect>()
  const [, tick] = useState(0)
  useEffect(() => { const t = setInterval(() => tick(n => n + 1), 120); return () => clearInterval(t) }, [])
  const again = (source?: 'app' | 'system' | 'tab') => { const want = source ?? (live.source === 'none' ? 'app' : live.source); void live.shareAgain(want).catch(e => { if (!(e instanceof CaptureError && e.kind === 'cancelled')) app.fail(e) }) }
  const r = live.lane('remote')
  const m = live.lane('mic')
  return (
    <div className="bar live-bar">
      {live.lost.has('remote') && <div className="notice"><p>共享已停止，现在听不到对方的声音。</p><button type="button" className="primary" onClick={() => again()}>重新共享</button></div>}
      {live.lost.has('mic') && <div className="notice"><p>麦克风断开了，现在录不到你的声音。</p><button type="button" className="primary" onClick={() => void live.useMic(app.settings.micId).catch(app.fail)}>重新连接</button></div>}
      {live.silent('remote') && <div className="notice"><p>一直没有听到对方的声音。请确认会议里有人说话，并且分享时打开了音频开关。</p><button type="button" onClick={() => again()}>重新选择</button></div>}
      {live.silent('mic') && <div className="notice"><p>麦克风一直没有声音，请检查是不是选错了设备或被系统静音。</p></div>}
      {live.model === 'loading' && <div className="notice"><p>{app.downloads.size ? `正在下载识别模型 ${Math.round([...app.downloads.values()][0] * 100)}%` : '正在准备识别'}，录音已经开始，文字稍后补上。</p></div>}
      {live.model === 'failed' && <div className="notice"><p>识别没有启动：{live.modelProblem}。录音正常，结束后也可以再转写。</p><button type="button" onClick={() => live.retryModel()}>重试</button></div>}
      {live.model === 'ready' && live.away && <div className="notice"><p>识别服务连不上，录音照常，连上后会补上文字。</p></div>}
      {live.model === 'ready' && !live.away && live.behind > 8 && <div className="notice"><p>{live.server ? '识别服务' : '电脑'}有点忙，文字慢了约 {Math.round(live.behind)} 秒，录音不受影响。</p></div>}
      <div className="controls">
        <span className={`state ${live.paused ? '' : 'on'}`}><i className="dot" />{live.stopping ? '正在收尾' : live.paused ? '已暂停' : '正在听'}<b>{clock(live.time)}</b></span>
        <span className="grow" />
        {(live.has('remote') || live.session.web?.tracks?.includes('remote')) ? <span className="source"><IconButton icon={r.muted ? 'speakeroff' : 'speaker'} label={r.muted ? '恢复录对方的声音' : '不录对方的声音'} on={r.muted} disabled={!live.has('remote')} onClick={() => live.mute('remote')} /><span title={live.remoteLabel}>对方</span><Meter v={r.muted || live.paused ? 0 : r.level} /></span>
          : !live.session.room && <button type="button" className="link" onClick={() => again('app')}>加上对方的声音</button>}
        <span className="source"><IconButton icon={m.muted || !live.has('mic') ? 'micoff' : 'mic'} label="麦克风" on={m.muted} onClick={e => setMic(e.currentTarget.getBoundingClientRect())} /><span title={live.micLabel}>{live.session.room ? '现场' : '我'}</span><Meter v={m.muted || live.paused ? 0 : m.level} /></span>
        <span className="grow" />
        <button type="button" onClick={() => live.pause()} disabled={live.stopping}><Icon name={live.paused ? 'play' : 'pause'} size={14} />{live.paused ? '继续' : '暂停'}</button>
        <button type="button" className="end" onClick={() => void live.stop().catch(app.fail)} disabled={live.stopping}><Icon name="stop" size={14} fill />结束</button>
      </div>
      {mic && <MicMenu live={live} at={mic} onClose={() => setMic(undefined)} />}
    </div>
  )
}

function PlayBar({ s }: { s: Session }) {
  useSyncExternalStore(player.subscribe, player.snapshot)
  const mine = player.id === s.id
  const total = mine && player.duration ? player.duration : s.web?.seconds ?? 0
  const t = mine ? player.time : 0
  return <div className="bar play-bar"><IconButton icon={mine && player.playing ? 'pause' : 'play'} label={mine && player.playing ? '暂停' : '播放录音'} onClick={() => player.toggle(s.id)} disabled={mine && player.loading} /><span>{clock(t)}</span><input type="range" min={0} max={Math.max(1, total)} step={0.1} value={t} aria-label="播放位置" onChange={e => { const v = Number(e.target.value); if (mine) player.seek(v); else void player.play(s.id, v) }} /><span>{clock(total)}</span><button type="button" className="link" onClick={() => player.speed()}>{player.rate}×</button></div>
}

export function Meeting({ s, query, onSettings }: { s: Session; query: string; onSettings: (page?: string) => void }) {
  const app = useApp()
  const live = app.live?.id === s.id ? app.live : undefined
  const [menu, setMenu] = useState<{ kind: 'export' | 'more' | 'view'; at: DOMRect }>()
  const [dialog, setDialog] = useState<'again' | 'delete' | 'regroup' | 'replace' | 'audio'>()
  const [tab, setTab] = useState<'notes' | 'text'>('text')
  const [jump, setJump] = useState<{ t: number; n: number }>()
  const [full, setFull] = useState(false)
  const [win, setWin] = useState<Window | null>(null)
  const job = app.jobs.get(s.id)
  const d = new Date(s.startedAt)
  const who = labels(s)
  const [ask, setAsk] = useState(false)
  const asking = !live && !job && s.hasAudio && who.any && (ask || s.web?.confirmed === false)
  const go = (t: number) => { setTab('text'); setTimeout(() => setJump({ t, n: Date.now() }), 0) }
  const anyDst = s.lines.some(l => l.dst)
  const open = (kind: 'export' | 'more' | 'view') => (e: React.MouseEvent) => setMenu({ kind, at: e.currentTarget.getBoundingClientRect() })
  const act = (f: () => void) => () => { setMenu(undefined); f() }
  return (
    <div className={`meeting ${app.settings.hiddenNotes ? 'no-notes' : ''}`} data-tab={tab}>
      <div className="page">
        <header className="top">
          <div className="meta">{d.getMonth() + 1}月{d.getDate()}日 {pad(d.getHours())}:{pad(d.getMinutes())}{!live && ` · ${lengthText(s)}`}{s.sourceFile && ` · ${s.sourceFile}`}</div>
          <Title s={s} />
          <div className="tabs">
            <div className="tab-set" role="tablist"><button type="button" role="tab" aria-selected={tab === 'notes'} onClick={() => setTab('notes')}>纪要</button><button type="button" role="tab" aria-selected={tab === 'text'} onClick={() => setTab('text')}>文字记录 <small>{s.lines.length || ''}</small></button></div>
            <span className="grow" />
            {(anyDst || (live && app.settings.translate)) && <Segmented label="显示" value={app.settings.display} options={[['both', '双语'], ['source', '原文'], ['target', '译文']]} onChange={v => app.set({ display: v })} />}
            <button type="button" className="quiet" onClick={open('view')} aria-label="字幕和显示" title="字幕和显示"><Icon name="text" /></button>
            <button type="button" className="quiet" onClick={open('export')} disabled={!s.lines.length && !s.hasAudio}>导出</button>
            <button type="button" className="quiet" onClick={open('more')} aria-label="更多" title="更多"><Icon name="more" /></button>
          </div>
        </header>
        <div className="scroll"><div className="body-pane">
          {job && <div className="job" role="status"><p>{job.text}{job.done > 0 && ` ${Math.round(job.done * 100)}%`}</p><button type="button" className="link" onClick={() => app.cancel(s.id)}>取消</button><progress value={job.done} max={1} /></div>}
          {app.translateProblem && (live ? app.settings.translate : app.translatingCount > 0 || anyDst) && <p className="alert">翻译没有成功：{app.translateProblem}</p>}
          {asking && <Speakers key={s.lines.length} s={s} onClose={() => { setAsk(false); if (s.web?.confirmed === false) app.mutate(s.id, x => ({ ...x, web: { ...x.web, confirmed: true } })) }} />}
          <div className="text-pane"><Transcript key={s.id} s={s} query={query} jump={jump} /></div>
          <div className="notes-inline"><NotesPanel s={s} onJump={go} onSettings={() => onSettings('ai')} /></div>
        </div></div>
        {live ? <LiveBar live={live} /> : s.hasAudio && <PlayBar s={s} />}
      </div>
      {!app.settings.hiddenNotes && <aside className="notes-side scroll" aria-label="纪要"><NotesPanel s={s} onJump={go} onSettings={() => onSettings('ai')} /></aside>}

      {menu?.kind === 'export' && <ExportMenu s={s} at={menu.at} onClose={() => setMenu(undefined)} />}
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
        {!live && s.hasAudio && <button type="button" disabled={!!job} onClick={act(() => setDialog('again'))}>重新转写</button>}
        {!live && s.hasAudio && s.lines.length > 0 && <button type="button" disabled={!!job} onClick={act(() => setDialog('regroup'))}>重新区分说话人</button>}
        {!live && s.hasAudio && who.any && <button type="button" disabled={!!job} onClick={act(() => setAsk(true))}>确认说话人</button>}
        {!live && who.any && app.ai && <button type="button" onClick={act(() => void app.guessNames(s.id).then(() => app.say('已按谈话内容猜过名字')))}>按内容猜名字</button>}
        {!live && s.hasAudio && <button type="button" disabled={!!job} onClick={act(() => setDialog('audio'))}>只删录音</button>}
        {!live && <button type="button" className="red" onClick={act(() => setDialog('delete'))}>删除会议</button>}
      </div></Pop>}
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
