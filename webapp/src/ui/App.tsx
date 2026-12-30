import { Component, useEffect, useState, type ReactNode } from 'react'
import { useApp } from '../app/app.ts'
import { displayTitle } from '../core/models.ts'
import { Icon, IconButton, pick } from './bits.tsx'
import { Meeting } from './Meeting.tsx'
import { player } from './player.ts'
import { Settings } from './Settings.tsx'
import { Sidebar } from './Sidebar.tsx'
import { Start } from './Start.tsx'
import { Todos } from './Todos.tsx'

const AUDIO = 'audio/*,video/mp4,video/webm,.wav,.mp3,.m4a,.aac,.webm,.ogg,.opus,.mp4,.flac,.json,.miuji'

export class Guard extends Component<{ children: ReactNode }, { problem?: string }> {
  state: { problem?: string } = {}
  static getDerivedStateFromError(e: Error) { return { problem: e.message } }
  render() { return this.state.problem ? <div className="fatal"><h1>页面出错了</h1><p>已保存的录音和文字不受影响。（{this.state.problem}）</p><button type="button" className="primary" onClick={() => location.reload()}>重新打开</button></div> : this.props.children }
}

export function App() {
  const app = useApp()
  const [page, setPage] = useState<string | null>(null)
  const [query, setQuery] = useState('')
  const [side, setSide] = useState(false)
  const [drag, setDrag] = useState(false)
  const s = app.current
  const theme = app.settings.theme
  useEffect(() => { if (theme === 'system') delete document.documentElement.dataset.theme; else document.documentElement.dataset.theme = theme }, [theme])
  useEffect(() => { document.title = (app.live ? '● ' : '') + (page === 'todos' ? '待办 · 喵记' : page ? '设置 · 喵记' : s ? `${displayTitle(s)} · 喵记` : '喵记') })
  const [at, setAt] = useState<number>()
  const show = (id: string | null, q = '', t?: number) => { setAt(t); setPage(null); setSide(false); setQuery(q); if (id !== app.selected) { app.select(id); player.release() } }
  const take = async (files: File[]) => {
    const json = files.filter(f => /\.json$/i.test(f.name))
    if (json.length) { const n = await app.importSessions(json); app.say(n ? `导入了 ${n} 场会议` : '没有新的会议可以导入') }
    const backups = files.filter(f => /\.miuji$/i.test(f.name))
    for (const f of backups) app.say(await app.restoreBackup(f))
    for (const f of files) if (!json.includes(f) && !backups.includes(f)) await app.importAudio(f)
    setPage(null)
    setSide(false)
  }
  const load = () => pick(AUDIO, f => void take(f).catch(app.fail), { multiple: true })
  if (!app.ready) return <div className="fatal">{app.problem ? <><h1>打不开</h1><p>{app.problem}</p></> : <i className="spin" aria-label="正在打开" />}</div>
  return (
    <div className={`shell ${app.settings.hiddenList ? 'no-side' : ''} ${side ? 'side-open' : ''}`} onDragOver={e => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); setDrag(true) } }} onDragLeave={e => { if (!e.relatedTarget) setDrag(false) }} onDrop={e => { if (e.dataTransfer.files.length) { e.preventDefault(); setDrag(false); void take([...e.dataTransfer.files]).catch(app.fail) } }}>
      <Sidebar page={page} onTodos={() => { setPage('todos'); setSide(false) }} onNew={() => show(null)} onPick={show} onImport={load} onSettings={() => { setPage(page && page !== 'todos' ? page : 'general'); setSide(false) }} />
      <div className="side-back" onClick={() => setSide(false)} />
      <main>
        <div className="bar-top"><IconButton icon="left" label="会议列表" onClick={() => (innerWidth <= 760 ? setSide(true) : app.set({ hiddenList: false }))} /></div>
        {page === 'todos' ? <Todos onOpen={(id, t) => show(id, '', t)} /> : page ? <Settings page={page} onPage={setPage} /> : s ? <Meeting key={s.id} s={s} query={query} at={at} onSettings={p => setPage(p ?? 'general')} /> : <div className="scroll"><Start onAudioCheck={() => setPage('audio')} onImport={load} /></div>}
      </main>
      {drag && <div className="drop"><Icon name="import" size={28} /><p>松开后导入</p></div>}
      {app.toast && <div className={`toast ${app.toast.bad ? 'bad' : ''}`} role="status"><span>{app.toast.text}</span>{app.toast.undo && <button type="button" onClick={() => { app.toast?.undo?.(); app.toast = undefined; app.changed() }}>撤销</button>}<IconButton icon="close" label="关闭" onClick={() => { app.toast = undefined; app.changed() }} /></div>}
    </div>
  )
}
