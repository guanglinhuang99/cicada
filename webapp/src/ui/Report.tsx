import { useEffect, useState, useSyncExternalStore } from 'react'
import { useApp } from '../app/app.ts'
import { compose, entryText, send, stamp } from '../app/report.ts'
import { SITE } from '../app/site.ts'
import { log } from '../core/log.ts'

const SHOWN = 50

export function ReportButton({ what, onSent, onFail }: { what: string; onSent?: (said: string) => void; onFail?: (e: unknown) => void }) {
  const [state, setState] = useState<{ busy?: boolean; sent?: string; failed?: string }>({})
  useEffect(() => setState({}), [what])
  if (!SITE.report) return null
  const go = async () => {
    setState({ busy: true })
    try {
      const sent = `已发给开发者，编号 ${await send(what)}`
      setState({ sent })
      onSent?.(sent)
    } catch (e) { setState({ failed: (e as Error).message }); onFail?.(e) }
  }
  if (state.sent) return <span className="reported" role="status">{state.sent}</span>
  return <>{state.failed && !onFail && <span className="reported" role="status">{state.failed}</span>}<button type="button" className="report" disabled={state.busy} onClick={() => void go()}>{state.busy ? '正在发送…' : '报告问题'}</button></>
}

export function ReportPage() {
  const app = useApp()
  const list = useSyncExternalStore(log.subscribe, log.snapshot)
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [open, setOpen] = useState(false)
  const [preview, setPreview] = useState('')
  const [said, setSaid] = useState<{ ok: boolean; text: string }>()
  useEffect(() => {
    if (!open) return
    let on = true
    void compose('', note).then(t => { if (on) setPreview(t) })
    return () => { on = false }
  }, [open, note, list])
  const go = async () => {
    setBusy(true)
    setSaid(undefined)
    try { setSaid({ ok: true, text: `已发给开发者，编号 ${await send('', note)}` }); setNote('') } catch (e) { setSaid({ ok: false, text: (e as Error).message }) } finally { setBusy(false) }
  }
  const copy = async () => { try { await navigator.clipboard.writeText(await compose('', note)); app.say('已复制，可以粘贴给开发者') } catch { app.say('复制不了，请点「看看报告内容」后手动选中') } }
  return <>
    <section className="card">
      <label className="stack">发生了什么<textarea rows={3} value={note} onChange={e => setNote(e.target.value)} placeholder="可以不填。例如：点了结束会议，一直没有出纪要" /></label>
      <p className="help">会附上浏览器信息、内存占用和下面的运行记录，不含录音、会议文字、会议标题、人名和 API Key。这里填的内容会原样发出。</p>
      <div className="buttons">{SITE.report && <button type="button" className="primary" disabled={busy} onClick={() => void go()}>{busy ? '正在发送…' : '发送给开发者'}</button>}<button type="button" onClick={() => void copy()}>复制报告</button><button type="button" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? '收起报告内容' : '看看报告内容'}</button>{said && <span className={`tag ${said.ok ? 'good' : 'bad'}`} role="status">{said.text}</span>}</div>
      {open && <pre className="report-text" tabIndex={0}>{preview}</pre>}
    </section>
    <h3>运行记录</h3>
    <section className="card">
      {list.length ? <ol className="log">{list.slice(-SHOWN).reverse().map((e, i) => <li key={`${e.at}-${i}`} className={e.bad ? 'bad' : ''}><time>{stamp(e.at)}</time><span>{entryText(e)}</span></li>)}</ol> : <p className="help">还没有记录</p>}
      {list.length > 0 && <div className="buttons"><button type="button" onClick={() => log.clear()}>清空记录</button></div>}
    </section>
  </>
}
