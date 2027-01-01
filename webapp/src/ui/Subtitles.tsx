import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useApp } from '../app/app.ts'
import type { Session, Track } from '../core/models.ts'
import { shown } from '../core/correction.ts'
import { labels } from '../core/speakers.ts'
import { IconButton, Segmented } from './bits.tsx'

interface Pip { requestWindow(o: { width: number; height: number }): Promise<Window> }

export async function openWindow(): Promise<Window | null> {
  const pip = (globalThis as unknown as { documentPictureInPicture?: Pip }).documentPictureInPicture
  const w = pip ? await pip.requestWindow({ width: 720, height: 200 }) : window.open('', 'cicada-subtitles', 'popup,width=720,height=240')
  if (!w) return null
  w.document.title = '喵记字幕'
  w.document.documentElement.lang = document.documentElement.lang
  for (const n of document.querySelectorAll('style,link[rel=stylesheet]')) { const c = n.cloneNode(true) as HTMLElement; if (c instanceof HTMLLinkElement) c.href = (n as HTMLLinkElement).href; w.document.head.append(c) }
  w.document.documentElement.dataset.theme = 'dark'
  w.document.body.className = 'pip'
  return w
}

function Lines({ s, count }: { s: Session; count: number }) {
  const app = useApp()
  const live = app.live?.id === s.id ? app.live : undefined
  const who = labels(s)
  const show = app.settings.display
  const box = useRef<HTMLDivElement>(null)
  const partials = live ? (['remote', 'mic'] as Track[]).map(t => ({ t, text: live.partial(t) })).filter(p => p.text) : []
  const list = s.lines.slice(-count)
  useEffect(() => { if (app.settings.follow && box.current) box.current.scrollTop = box.current.scrollHeight })
  return (
    <div ref={box} className="sub-lines" style={{ fontSize: app.settings.subtitleSize }} aria-live="off">
      {list.map((l, i) => <div key={l.id}>{who.any && (!i || who.name(l) !== who.name(list[i - 1])) && <small>{who.name(l)}</small>}{(show !== 'target' || !l.dst) && <p lang={l.srcLang || undefined} className={l.dst && show === 'both' ? 'src' : ''}>{shown(l)}</p>}{show !== 'source' && l.dst && <p lang={l.dstLang || undefined}>{l.dst}</p>}</div>)}
      {partials.map(p => <div key={p.t} className="partial"><p>{p.text}</p></div>)}
      {!list.length && !partials.length && <div className="partial"><p>{live ? '正在听…' : '没有文字'}</p></div>}
    </div>
  )
}

const Size = () => { const app = useApp(); const n = app.settings.subtitleSize; return <span className="size"><button type="button" aria-label="字小一点" onClick={() => app.set({ subtitleSize: Math.max(16, n - 4) })}>A−</button><button type="button" aria-label="字大一点" onClick={() => app.set({ subtitleSize: Math.min(72, n + 4) })}>A＋</button></span> }

export function FullSubtitles({ s, onClose }: { s: Session; onClose: () => void }) {
  const app = useApp()
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    void ref.current?.requestFullscreen?.().catch(() => {})
    const f = () => { if (!document.fullscreenElement) onClose() }
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    document.addEventListener('fullscreenchange', f)
    addEventListener('keydown', k)
    return () => { document.removeEventListener('fullscreenchange', f); removeEventListener('keydown', k); if (document.fullscreenElement) void document.exitFullscreen() }
  }, [])
  return <div ref={ref} className="subs-full" data-theme="dark"><Lines s={s} count={40} /><div className="subs-bar">{s.lines.some(l => l.dst) && <Segmented label="字幕内容" value={app.settings.display} options={[['both', '双语'], ['source', '原文'], ['target', '译文']]} onChange={v => app.set({ display: v })} />}<Size /><IconButton icon="close" label="退出全屏字幕" onClick={onClose} /></div></div>
}

export function WindowSubtitles({ s, win, onClose }: { s: Session; win: Window; onClose: () => void }) {
  const [, tick] = useState(0)
  useEffect(() => { win.addEventListener('pagehide', onClose); tick(1); return () => { win.removeEventListener('pagehide', onClose); win.close() } }, [win])
  return createPortal(<div className="subs-pip"><Lines s={s} count={6} /><Size /></div>, win.document.body)
}
