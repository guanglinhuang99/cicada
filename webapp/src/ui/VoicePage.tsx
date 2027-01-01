import { useEffect, useRef, useState } from 'react'
import { channel, type FromPage, type ToPage } from '../app/voicepage.ts'
import { Mouth } from '../audio/speech.ts'

const SHOWN = 4

export function VoicePage() {
  const [locked, setLocked] = useState(true)
  const [lines, setLines] = useState<{ id: string; text: string }[]>([])
  const mouth = useRef<Mouth>(undefined)
  useEffect(() => {
    document.title = '喵记 · 英文声音'
    const m = mouth.current = new Mouth()
    const line = channel()
    const post = (x: FromPage) => line.postMessage(x)
    const here = () => { setLocked(m.locked); post({ type: 'here', locked: m.locked }) }
    m.onState(here)
    line.onmessage = (e: MessageEvent<ToPage>) => {
      const d = e.data
      if (d.type === 'hello') here()
      else if (d.type === 'bye') close()
      else void m.say(d.config, d.order, { began: () => { setLines(l => [...l.slice(1 - SHOWN), { id: d.id, text: d.order.text }]); post({ type: 'began', id: d.id }) }, soon: () => post({ type: 'soon', id: d.id }) }).then(() => post({ type: 'ended', id: d.id }), err => post({ type: 'ended', id: d.id, problem: (err as Error).message }))
    }
    const gone = () => post({ type: 'gone' })
    addEventListener('pagehide', gone)
    here()
    return () => { removeEventListener('pagehide', gone); m.close(); line.close() }
  }, [])
  return (
    <div className="voice-page" data-theme="dark">
      {lines.length ? <div className="sub-lines" lang="en">{lines.map(l => <p key={l.id}>{l.text}</p>)}</div>
        : <div className="voice-first">
          {locked ? <button type="button" className="primary" onClick={() => void mouth.current?.unlock()}>打开声音</button> : <h1>声音已打开</h1>}
          <ol><li>回到会议软件，共享这个页面，并打开共享声音</li><li>把会议软件的麦克风静音</li></ol>
          <p>之后说的中文会在这里念成英文。</p>
        </div>}
    </div>
  )
}
