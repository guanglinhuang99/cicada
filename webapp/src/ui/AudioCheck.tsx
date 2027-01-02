import { log } from '../core/log.ts'
import { ReportButton } from './Report.tsx'
import { useEffect, useRef, useState } from 'react'
import { useApp } from '../app/app.ts'
import { ASR_THREADS } from '../app/app.ts'
import { AUDIBLE, browserInfo, Capture, describe, level, MAC_SOUND_SETTINGS, openMic, platform, share, stopAll, support, type Block, type Source } from '../audio/capture.ts'
import { wavHeader } from '../core/export.ts'
import { Cat } from './Cat.tsx'

type Which = 'mic' | 'remote'
const WHO: Record<Which, string> = { mic: '麦克风', remote: '对方的声音' }

async function system(): Promise<string> {
  const d = (navigator as unknown as { userAgentData?: { getHighEntropyValues(h: string[]): Promise<{ platform: string; platformVersion: string }> } }).userAgentData
  const v = await d?.getHighEntropyValues(['platformVersion']).catch(() => undefined)
  if (v?.platform === 'Windows') return Number(v.platformVersion.split('.')[0]) >= 13 ? 'Windows 11' : 'Windows 10 或更早'
  return v ? `${v.platform} ${v.platformVersion}` : { windows: 'Windows', mac: 'macOS', mobile: '手机或平板', other: '其他系统' }[platform()]
}

export function AudioCheck() {
  const app = useApp()
  const cap = useRef<Capture>(undefined)
  const [on, setOn] = useState<Record<Which, boolean>>({ mic: false, remote: false })
  const [source, setSource] = useState<Source>('app')
  const [os, setOs] = useState('')
  const [problem, setProblem] = useState('')
  const [clips, setClips] = useState<Partial<Record<Which, string>>>({})
  const [left, setLeft] = useState(0)
  const [, tick] = useState(0)
  const heard = useRef<Record<Which, number>>({ mic: 0, remote: 0 })
  const peak = useRef<Record<Which, number>>({ mic: 0, remote: 0 })
  const waves = useRef<Record<Which, number[]>>({ mic: [], remote: [] })
  const taking = useRef<{ mic: Float32Array[]; remote: Float32Array[]; n: number } | null>(null)
  const canvas = { mic: useRef<HTMLCanvasElement>(null), remote: useRef<HTMLCanvasElement>(null) }
  const can = support()
  const b = browserInfo()

  useEffect(() => { void system().then(setOs); return () => { void cap.current?.stop() } }, [])
  useEffect(() => {
    if (!on.mic && !on.remote) return
    const t = setInterval(() => {
      tick(n => n + 1)
      for (const w of ['mic', 'remote'] as Which[]) {
        const c = canvas[w].current
        const g = c?.getContext('2d')
        if (!c || !g) continue
        g.clearRect(0, 0, c.width, c.height)
        g.fillStyle = getComputedStyle(c).color
        waves.current[w].slice(-150).forEach((v, i) => { const h = Math.max(1, Math.min(1, v * 6) * c.height); g.fillRect(i * 2, (c.height - h) / 2, 1.4, h) })
      }
    }, 100)
    return () => clearInterval(t)
  }, [on.mic, on.remote])

  const block = (x: Block) => {
    for (const w of ['mic', 'remote'] as Which[]) {
      const v = level(x[w])
      waves.current[w].push(v)
      if (waves.current[w].length > 200) waves.current[w].splice(0, 50)
      if (v > AUDIBLE) { heard.current[w]++; if (w === 'remote' && describe(cap.current?.stream('remote'))?.surface !== 'browser' && !app.settings.heardOthers) app.set({ heardOthers: true }) }
      peak.current[w] = Math.max(peak.current[w], v)
    }
    const t = taking.current
    if (!t) return
    t.mic.push(x.mic)
    t.remote.push(x.remote)
    t.n += x.mic.length
    setLeft(Math.ceil(10 - t.n / 16000))
    if (t.n < 160000) return
    taking.current = null
    setLeft(0)
    const wav = (parts: Float32Array[]) => { const out = new Int16Array(t.n); let i = 0; for (const p of parts) for (const v of p) out[i++] = Math.max(-1, Math.min(1, v)) * 32767; return URL.createObjectURL(new Blob([wavHeader(t.n), out], { type: 'audio/wav' })) }
    setClips(old => { Object.values(old).forEach(u => URL.revokeObjectURL(u)); return { ...(cap.current?.stream('mic') ? { mic: wav(t.mic) } : {}), ...(cap.current?.stream('remote') ? { remote: wav(t.remote) } : {}) } })
  }

  const start = async (w: Which) => {
    setProblem('')
    let s: MediaStream | undefined
    try {
      s = w === 'mic' ? await openMic({ deviceId: app.settings.micId, echo: app.settings.echo, noise: app.settings.noise, gain: app.settings.room || !app.settings.onlyMe }) : await share(source)
      if (!cap.current) { cap.current = await Capture.create(); cap.current.onBlock = block; cap.current.onEnded = x => setOn(o => ({ ...o, [x]: false })) }
      heard.current[w] = 0
      peak.current[w] = 0
      cap.current.attach(w, s)
      setOn(o => ({ ...o, [w]: true }))
    } catch (e) { log.bad(e, '检查声音'); stopAll(s); setProblem((e as Error).message) }
  }
  const stop = (w: Which) => { cap.current?.detach(w); setOn(o => ({ ...o, [w]: false })) }

  const status = (w: Which): [string, string] => {
    if (!(w === 'mic' ? can.mic : can.share)) return ['bad', '浏览器不支持']
    if (!on[w]) return ['', '浏览器支持，还没有打开']
    return heard.current[w] > 5 ? ['good', '真的听到了声音'] : ['wait', '已经连上，还没有听到声音']
  }
  const report = () => [
    `浏览器：${b.name} ${b.version}`, `系统：${os}`, `安全环境（HTTPS）：${can.secure ? '是' : '否'}`, `单独采集应用窗口声音：${can.windowAudio ? '浏览器版本支持' : '浏览器版本不支持'}`, `识别线程：${self.crossOriginIsolated ? ASR_THREADS : 1}`,
    ...(['mic', 'remote'] as Which[]).map(w => { const i = describe(cap.current?.stream(w)); return `${WHO[w]}：${status(w)[1]}${i ? `；${i.tracks} 条音轨，${i.rate ?? '未知'} Hz，${i.channels ?? '未知'} 声道，最大音量 ${(20 * Math.log10(peak.current[w] + 1e-7)).toFixed(0)} dB${i.surface ? `，来源 ${i.surface}` : ''}` : ''}` }), problem ? `最近的问题：${problem}` : '',
  ].filter(Boolean).join('\n')

  return (
    <div className="audio-check">
      <p className="help">{b.name} {b.version} · {os}{app.live && ' · 正在开会，结束后再检查'}</p>
      {(['mic', 'remote'] as Which[]).map(w => { const [k, text] = status(w); const i = on[w] ? describe(cap.current?.stream(w)) : undefined; return (
        <section className="card" key={w}>
          <div className="line"><Cat size={56} mood={!on[w] ? 'rest' : k === 'good' ? 'listen' : 'think'} level={on[w] ? () => Math.min(1, (waves.current[w].at(-1) ?? 0) * 8) : undefined} /><b>{WHO[w]}</b><span className={`tag ${k}`}>{text}</span><span className="grow" />
            {w === 'remote' && !on.remote && <select aria-label="共享来源" value={source} onChange={e => setSource(e.target.value as Source)}><option value="app">会议软件的窗口</option><option value="tab">浏览器标签页</option><option value="system">整个系统的声音</option></select>}
            <button type="button" disabled={!!app.live} onClick={() => (on[w] ? stop(w) : void start(w))}>{on[w] ? '停止' : '打开'}</button></div>
          {i && <><canvas ref={canvas[w]} width={300} height={36} aria-hidden="true" /><p className="help">{i.label}<br />{i.tracks} 条音轨 · {i.rate ?? '未知'} Hz · {i.channels ?? '未知'} 声道</p></>}
          {clips[w] && <audio controls src={clips[w]} aria-label={`${WHO[w]}的测试录音`} />}
        </section>
      ) })}
      {platform() === 'mac' && source !== 'tab' && !app.settings.heardOthers && <div className="notice"><p>听不到对方的声音时，请在 Mac 的「录屏与系统录音」里允许这个浏览器，再重启浏览器。</p><a className="button" href={MAC_SOUND_SETTINGS}>打开系统设置</a></div>}
      {problem && <div className="alert" role="alert"><p>{problem}</p><ReportButton what={problem} /></div>}
      <div className="buttons"><button type="button" className="primary" disabled={(!on.mic && !on.remote) || left > 0} onClick={() => { setLeft(10); taking.current = { mic: [], remote: [], n: 0 } }}>{left > 0 ? `正在录，还剩 ${left} 秒` : '录 10 秒试听'}</button><button type="button" onClick={() => void navigator.clipboard.writeText(report()).then(() => app.say('已复制检查结果')).catch(() => app.say('复制不了，请手动选中'))}>复制检查结果</button></div>
    </div>
  )
}
