import { Component, useEffect, useState, type ReactNode } from 'react'
import { log } from '../core/log.ts'
import { ReportButton } from './Report.tsx'
import { useApp } from '../app/app.ts'
import { isMaterial, mayBeTranscript, readMaterial } from '../app/sample.ts'
import { displayTitle, type MeetingContext } from '../core/models.ts'
import { IconButton, pick } from './bits.tsx'
import { AskPage } from './Asking.tsx'
import { Cat } from './Cat.tsx'
import { Meeting } from './Meeting.tsx'
import { useTouch } from './motion.tsx'
import { player } from './player.ts'
import { Settings } from './Settings.tsx'
import { Sidebar } from './Sidebar.tsx'
import { Start } from './Start.tsx'
import { Todos } from './Todos.tsx'

const AUDIO = 'audio/*,video/mp4,video/webm,.wav,.mp3,.m4a,.aac,.webm,.ogg,.opus,.mp4,.flac,.json,.miuji,.docx,.pdf,.txt,.md,.srt,.vtt'

export class Guard extends Component<{ children: ReactNode }, { problem?: string }> {
  state: { problem?: string } = {}
  static getDerivedStateFromError(e: Error) { return { problem: e.message } }
  componentDidCatch(e: Error) { log.bad(e, '页面出错') }
  render() { return this.state.problem ? <div className="fatal"><Cat mood="oops" size={190} /><h1>页面出错了</h1><p>已保存的录音和文字不受影响。（{this.state.problem}）</p><button type="button" className="primary" onClick={() => location.reload()}>重新打开</button><ReportButton what={this.state.problem} /></div> : this.props.children }
}

export function App() {
  const app = useApp()
  const [page, setPage] = useState<string | null>(null)
  const [query, setQuery] = useState('')
  const [side, setSide] = useState(false)
  const [drag, setDrag] = useState(false)
  const s = app.current
  const theme = app.settings.theme
  useTouch()
  useEffect(() => { if (theme === 'system') delete document.documentElement.dataset.theme; else document.documentElement.dataset.theme = theme }, [theme])
  useEffect(() => { document.title = (app.live ? '● ' : '') + (page === 'todos' ? '待办 · 喵记' : page === 'ask' ? '提问 · 喵记' : page ? '设置 · 喵记' : s ? `${displayTitle(s)} · 喵记` : '喵记') })
  const [at, setAt] = useState<{ t: number }>()
  const show = (id: string | null, q = '', t?: number) => { setAt(t === undefined ? undefined : { t }); setPage(null); setSide(false); setQuery(q); if (id !== app.selected) { app.select(id); player.release() } }
  const [papers, setPapers] = useState<File[]>([])
  const take = async (all: File[], o: { context?: MeetingContext; title?: string } = {}, then?: (id: string) => void) => {
    const dropped = await app.takeTranscripts(all, o, then)
    if (dropped.length < all.length) { setPage(null); setSide(false) }
    const captions = dropped.find(f => mayBeTranscript(f) && !isMaterial(f))
    if (captions) throw new Error(`「${captions.name}」里认不出谁说了什么，不能当文字稿导入。`)
    const files = dropped.filter(f => !isMaterial(f))
    const about = dropped.filter(isMaterial)
    if (about.length && app.live) {
      const { id } = app.live
      const found = await app.prepare((await Promise.all(about.map(readMaterial))).flat())
      app.enrich(id, found)
      app.say(found.words.length ? `已从材料里加了 ${found.words.length} 个本场热词` : '材料里没有找到要记的词')
    } else if (about.length) { show(null); setPapers(about) }
    if (!files.length) return
    const json = files.filter(f => /\.json$/i.test(f.name))
    if (json.length) { const n = await app.importSessions(json); app.say(n ? `导入了 ${n} 场会议` : '没有新的会议可以导入') }
    const backups = files.filter(f => /\.miuji$/i.test(f.name))
    if (backups.length) app.say(await app.restoreBackup(backups))
    for (const f of files) if (!json.includes(f) && !backups.includes(f)) { const id = await app.importAudio(f, files.length > 1 ? { context: o.context } : o); then?.(id) }
    setPage(null)
    setSide(false)
  }
  const load = (o: { context?: MeetingContext; title?: string } = {}, then?: (id: string) => void) => pick(AUDIO, f => void take(f, o, then).catch(app.fail), { multiple: true })
  if (!app.ready) return <div className="fatal">{app.problem ? <><Cat mood="oops" size={190} /><h1>打不开</h1><p>{app.problem}</p><ReportButton what={app.problem} /></> : <span role="status" aria-label="正在打开"><Cat size={150} /></span>}</div>
  return (
    <div className={`shell ${app.settings.hiddenList ? 'no-side' : ''} ${side ? 'side-open' : ''}`} onDragOver={e => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); setDrag(true) } }} onDragLeave={e => { if (!e.relatedTarget) setDrag(false) }} onDrop={e => { if (e.dataTransfer.files.length) { e.preventDefault(); setDrag(false); void take([...e.dataTransfer.files]).catch(app.fail) } }}>
      <Sidebar page={page} onTodos={() => { setPage('todos'); setSide(false) }} onAsk={() => { setPage('ask'); setSide(false) }} onNew={() => show(null)} onPick={show} onImport={() => load()} onSettings={() => { setPage(page && page !== 'todos' && page !== 'ask' ? page : 'general'); setSide(false) }} />
      <div className="side-back" onClick={() => setSide(false)} />
      <main>
        <div className="bar-top"><IconButton icon="left" label="会议列表" onClick={() => (innerWidth <= 760 ? setSide(true) : app.set({ hiddenList: false }))} /></div>
        {page === 'todos' ? <Todos onOpen={(id, t) => show(id, '', t)} /> : page === 'ask' ? <AskPage onOpen={(id, t) => show(id, '', t)} onSettings={() => setPage('ai')} /> : page ? <Settings page={page} onPage={setPage} /> : s ? <Meeting key={s.id} s={s} query={query} at={at} onOpen={(id, t) => show(id, '', t)} onSettings={p => setPage(p ?? 'general')} /> : <div className="scroll"><Start onAudioCheck={() => setPage('audio')} onImport={(o, then) => load(o, then)} papers={papers} onPapers={() => setPapers([])} /></div>}
      </main>
      {drag && <div className="drop"><Cat mood="catch" size={230} /><p>松开后导入</p></div>}
      {app.toast && <div className={`toast ${app.toast.bad ? 'bad' : ''}`} role="status">{app.toast.bad && <Cat mood="oops" size={38} />}<span>{app.toast.text}</span>{app.toast.undo && <button type="button" onClick={() => { app.toast?.undo?.(); app.toast = undefined; app.changed() }}>撤销</button>}{app.toast.bad && <ReportButton key={app.toast.at} what={app.toast.text} onSent={app.say.bind(app)} onFail={app.fail} />}<IconButton icon="close" label="关闭" onClick={() => { app.toast = undefined; app.changed() }} /></div>}
    </div>
  )
}
