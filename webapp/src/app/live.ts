import type { App } from './app.ts'
import { ASR_THREADS, BASE } from './app.ts'
import { AsrClient } from '../asr/client.ts'
import type { AsrEvent } from '../asr/tinyasr.ts'
import { CANDIDATES, LID, languageName, needed } from '../asr/catalog.ts'
import { AUDIBLE, Capture, describe, level, openMic, share, stopAll, type Source } from '../audio/capture.ts'
import { Recorder } from '../audio/record.ts'
import { isEcho, type Heard } from '../core/echo.ts'
import { LineBuilder, wordsText, type Piece } from '../core/lines.ts'
import { defaultTitle, iso, sessionId, type Line, type MeetingContext, type Session, type Track } from '../core/models.ts'
import type { Words } from '../store/db.ts'
import { LiveClusterer, normalized } from '../voice/cluster.ts'
import { applied } from '../core/correction.ts'

export interface StartOptions { title: string; mic: boolean; remote: Source | 'none'; room: boolean; language: string; context: MeetingContext }

const RATE = 16000
const BATCH = 4
const HISTORY = 90
const TRACKS: Track[] = ['mic', 'remote']

interface Lane { builder: LineBuilder; partial: string; at: number; open: boolean; batch: Float32Array[]; level: number; peak: number; heardAt: number; muted: boolean; recorder: Recorder }

export class Live {
  id: string
  samples = 0
  paused = false
  stopping = false
  notice?: { text: string; kind: 'share' | 'mic' | 'info' }
  model: 'loading' | 'ready' | 'failed' = 'loading'
  modelProblem?: string
  lost = new Set<Track>()
  source: Source | 'none'
  micLabel = ''
  remoteLabel = ''
  private app: App
  private capture: Capture
  private asr: AsrClient
  private lanes: Record<Track, Lane>
  private words_: Words = {}
  private clusters = new LiveClusterer()
  private seconds: number[] = []
  private history: { t: number; mic: Float32Array; remote: Float32Array }[] = []
  private early: { mic: Float32Array; remote: Float32Array }[] = []
  private language: string
  private detecting: boolean
  private checks = [4, 8, 15, 30]
  private release?: () => void
  private ticker?: ReturnType<typeof setInterval>
  private wake?: WakeLockSentinel
  private dirty = false
  private began = Date.now()

  private constructor(app: App, capture: Capture, s: Session, o: StartOptions) {
    this.app = app
    this.capture = capture
    this.id = s.id
    this.source = o.remote
    this.language = o.language === 'auto' ? 'zh-Hans' : o.language
    this.detecting = o.language === 'auto'
    const lane = (t: Track): Lane => ({ builder: new LineBuilder(), partial: '', at: 0, open: false, batch: [], level: 0, peak: 0, heardAt: -1, muted: false, recorder: new Recorder(app.db, s.id, t, this.storageFailed) })
    this.lanes = { mic: lane('mic'), remote: lane('remote') }
    this.asr = new AsrClient(BASE, ASR_THREADS)
    this.asr.onEvents = (name, events) => this.events(name as Track, events)
    this.asr.onError = m => { this.model = 'failed'; this.modelProblem = m; app.changed() }
  }

  private storageFailed = (e: unknown): void => { this.app.say((e as Error).name === 'QuotaExceededError' ? '浏览器存储空间不够，录音没有存下来。请尽快结束会议并清理空间。' : `录音没有存下来：${(e as Error).message}`, { bad: true }) }

  static async start(app: App, o: StartOptions): Promise<Live> {
    if (app.live) throw new Error('已经有一场会议在进行')
    let remote: MediaStream | undefined
    let mic: MediaStream | undefined
    let capture: Capture | undefined
    try {
      if (o.remote !== 'none') remote = await share(o.remote)
      if (o.mic) mic = await openMic({ deviceId: app.settings.micId, echo: app.settings.echo && !o.room, noise: app.settings.noise })
      capture = await Capture.create()
      if (remote) capture.attach('remote', remote)
      if (mic) capture.attach('mic', mic)
    } catch (e) { stopAll(remote); stopAll(mic); await capture?.stop(); throw e }
    let at = new Date()
    at.setMilliseconds(0)
    while (app.get(sessionId(at))) at = new Date(at.getTime() + 1000)
    const title = o.title.trim()
    const s: Session = { id: sessionId(at), title: title || defaultTitle(at), renamed: !!title || undefined, startedAt: iso(at), lines: [], hasAudio: true, room: o.room || undefined, web: { context: o.context, language: o.language, tracks: TRACKS.filter(t => (t === 'mic' ? o.mic : o.remote !== 'none')) } }
    const live = new Live(app, capture, s, o)
    app.sessions.set(s.id, s)
    app.live = live
    app.selected = s.id
    app.lastNotes = Date.now()
    app.failures = 0
    app.fixes.started()
    void navigator.locks.request(`cicada-${s.id}`, () => new Promise<void>(ok => { live.release = ok }))
    await app.db.putSession(s)
    live.micLabel = describe(mic)?.label ?? ''
    live.remoteLabel = describe(remote)?.label ?? ''
    capture.onBlock = b => live.block(b.mic, b.remote)
    capture.onEnded = t => live.ended(t)
    live.ticker = setInterval(() => live.tick(), 1000)
    void live.keepAwake()
    document.addEventListener('visibilitychange', live.keepAwake)
    void live.prepare()
    addEventListener('beforeunload', live.warn)
    app.changed()
    return live
  }

  get session(): Session { return this.app.get(this.id)! }
  get time(): number { return this.samples / RATE }
  get behind(): number { return this.model === 'ready' ? this.asr.behind() : this.early.length * 0.04 }
  lane(t: Track): Lane { return this.lanes[t] }
  has(t: Track): boolean { return !!this.capture.stream(t) }
  partial(t: Track): string { return this.lanes[t].partial }

  private warn = (e: BeforeUnloadEvent): void => { this.flush(); e.preventDefault() }
  private keepAwake = async (): Promise<void> => { if (!document.hidden && !this.stopping) this.wake = await navigator.wakeLock?.request('screen').catch(() => undefined) }

  private async prepare(): Promise<void> {
    try {
      await this.app.ensure(needed(this.language))
      await this.asr.ready
      await this.asr.load(this.language)
      if (this.detecting) void this.app.ensure([LID]).catch(() => { this.detecting = false })
    } catch (e) {
      this.model = 'failed'
      this.modelProblem = (e as Error).message
      this.app.changed()
      return
    }
    this.begin(0)
    const early = this.early
    this.early = []
    this.model = 'ready'
    for (const b of early) this.feed(b.mic, b.remote)
    this.app.changed()
    if (this.app.settings.voices) void this.app.voiceClient().ready.catch(() => {})
  }

  retryModel(): void {
    this.model = 'loading'
    this.modelProblem = undefined
    if (this.asr.dead) { this.asr = new AsrClient(BASE, ASR_THREADS); this.asr.onEvents = (n, e) => this.events(n as Track, e) }
    void this.prepare()
    this.app.changed()
  }

  private phrases(): string[] { return this.app.phrases(this.session.web?.context) }
  words(): void { if (this.model === 'ready') this.asr.phrases(this.phrases(), this.app.settings.score) }

  private begin(offset: number): void {
    for (const t of TRACKS) { this.lanes[t].open = false; if (this.session.web?.tracks?.includes(t)) this.open(t, offset) }
  }
  private open(t: Track, offset: number): void {
    const l = this.lanes[t]
    l.open = true
    l.batch = []
    l.builder = new LineBuilder()
    l.partial = ''
    this.asr.open(t, this.language, this.phrases(), this.app.settings.score, offset)
  }

  private block(mic: Float32Array, remote: Float32Array): void {
    const now = this.time
    for (const [t, pcm] of [['mic', mic], ['remote', remote]] as const) {
      const l = this.lanes[t]
      const v = level(pcm)
      l.level = Math.max(v, l.level * 0.85)
      l.peak = Math.max(l.peak, v)
      if (v > AUDIBLE) l.heardAt = now
    }
    if (this.paused || this.stopping) return
    this.samples += mic.length
    for (const [t, pcm] of [['mic', mic], ['remote', remote]] as const) if (this.session.web?.tracks?.includes(t)) this.lanes[t].recorder.push(pcm)
    this.history.push({ t: now, mic, remote })
    if (this.history.length > HISTORY * 25) this.history.shift()
    if (this.model === 'ready') this.feed(mic, remote)
    else if (this.model === 'loading') this.early.push({ mic, remote })
  }

  private feed(mic: Float32Array, remote: Float32Array): void {
    for (const [t, pcm] of [['mic', mic], ['remote', remote]] as const) {
      const l = this.lanes[t]
      if (!l.open) continue
      l.batch.push(pcm)
      if (l.batch.length >= BATCH) this.send(t)
    }
  }

  private send(t: Track): void {
    const l = this.lanes[t]
    if (!l.batch.length) return
    const out = new Float32Array(l.batch.reduce((n, b) => n + b.length, 0))
    let at = 0
    for (const b of l.batch) { out.set(b, at); at += b.length }
    l.batch = []
    this.asr.push(t, out)
  }

  private events(t: Track, events: AsrEvent[]): void {
    const l = this.lanes[t]
    let touched = false
    for (const e of events) {
      if (e.type === 'commit') this.pieces(t, l.builder.push(e.words))
      else if (e.type === 'partial') {
        const words = [...l.builder.pending, ...e.open, ...e.tail]
        l.partial = wordsText(words)
        l.at = words[0]?.start ?? l.at
      } else if (e.type === 'eou' && e.p > 0.5) { this.pieces(t, l.builder.flush()); l.partial = '' }
      touched = true
    }
    if (touched) this.app.changed()
  }

  private heardIn(l: Line): Heard { return { text: l.src, start: l.t, end: this.words_[l.id]?.at(-1)?.end ?? l.t + 2 } }

  private pieces(t: Track, pieces: Piece[]): void {
    for (const p of pieces) {
      const room = !!this.session.room
      const dual = this.session.web?.tracks?.length === 2 && this.app.settings.dedupe
      const near = dual ? this.session.lines.slice(-30) : []
      if (dual && t === 'mic' && isEcho(p, near.filter(l => l.speaker === 'them').map(l => this.heardIn(l)))) continue
      const line = this.app.fixes.settle(this.app.lineOf(p, t, this.language, room && t === 'mic'))
      for (const f of line.fixes ?? []) if (applied(f)) this.app.vocabulary.used(f.to)
      this.words_[line.id] = p.words
      this.dirty = true
      const echoes = dual && t === 'remote' ? new Set(near.filter(l => l.speaker === 'me' && isEcho(this.heardIn(l), [p, ...near.filter(x => x.speaker === 'them').map(x => this.heardIn(x))])).map(l => l.id)) : undefined
      this.app.mutate(this.id, s => {
        const lines = echoes?.size ? s.lines.filter(l => !echoes.has(l.id)) : [...s.lines]
        let i = lines.length
        while (i > 0 && lines[i - 1].t > line.t) i--
        lines.splice(i, 0, line)
        return { ...s, lines }
      })
      if (line.speaker === 'them' && this.app.settings.voices && t === this.app.voiceTrack(this.session)) void this.who(t, line.id, p)
      if (this.app.settings.translate) this.app.translate(this.id, line.id)
    }
  }

  private pcm(t: Track, start: number, end: number): Float32Array {
    const parts = this.history.filter(h => h.t + 0.04 > start && h.t < end).map(h => h[t])
    const out = new Float32Array(parts.reduce((n, p) => n + p.length, 0))
    let at = 0
    for (const p of parts) { out.set(p, at); at += p.length }
    return out
  }

  private async who(t: Track, lineId: string, p: Piece): Promise<void> {
    const seconds = p.end - p.start
    const client = this.app.voiceClient()
    if (seconds < 0.8 || client.pending > 3 || this.behind > 5) return
    const v = await client.embed(this.pcm(t, p.start, Math.min(p.end, p.start + 8))).catch(() => null)
    if (!v || this.app.live !== this) return
    const voice = this.clusters.label(v, seconds, this.session.web?.context?.speakers)
    if (voice === undefined) return
    this.seconds[voice] = (this.seconds[voice] ?? 0) + seconds
    this.app.updateLine(this.id, lineId, l => (this.session.web?.locks?.[lineId] === undefined && l.voice === undefined ? { ...l, voice } : l))
    if (this.app.settings.memory && this.seconds[voice] >= 4 && !this.session.voiceProfiles?.[voice]) this.app.matchVoices(this.id, { [voice]: { v: Array.from(normalized(this.clusters.sums[voice])), seconds: this.seconds[voice] } })
  }

  merge(from: number, into: number): void { this.clusters.merge(from, into) }

  private tick(): void {
    if (this.stopping) return
    this.app.changed()
    if (this.dirty && Math.floor(this.time) % 5 === 0) this.saveWords()
    this.app.tickNotes(this.id)
    void this.identify()
  }

  private async identify(): Promise<void> {
    if (!this.detecting || this.model !== 'ready' || !this.checks.length || this.time < this.checks[0]) return
    const last = this.checks.length === 1
    this.checks.shift()
    const track: Track = this.lanes.remote.heardAt >= 0 ? 'remote' : 'mic'
    try {
      await this.app.ensure([LID])
      const r = await this.asr.detect(this.pcm(track, 0, HISTORY), CANDIDATES)
      if (!r) { if (last) this.checks = [this.time + 20]; return }
      const lang = r.lang === 'zh' ? 'zh-Hans' : r.lang
      if (r.p < (last ? 0.5 : 0.75)) return
      this.detecting = false
      if (lang === this.language) return
      await this.app.ensure(needed(lang))
      if (this.stopping) return
      this.language = lang
      this.app.mutate(this.id, s => ({ ...s, lines: [], notes: undefined, web: { ...s.web, language: lang } }))
      this.words_ = {}
      this.clusters = new LiveClusterer()
      const from = this.history[0]?.t ?? 0
      this.model = 'loading'
      await this.asr.load(lang)
      this.begin(from)
      this.model = 'ready'
      for (const h of this.history) this.feed(h.mic, h.remote)
      this.app.say(`听起来是${languageName(lang)}，已切换识别语言`)
    } catch { this.detecting = false }
  }

  private saveWords(): void { this.dirty = false; void this.app.db.putWords(this.id, this.words_) }
  flush(): void { for (const t of TRACKS) this.lanes[t].recorder.save(); this.saveWords(); void this.app.saveNow(this.id) }

  private ended(t: Track): void {
    this.lost.add(t)
    this.lanes[t].level = 0
    this.notice = t === 'remote' ? { kind: 'share', text: '共享已停止，现在听不到对方的声音。' } : { kind: 'mic', text: '麦克风断开了，现在录不到你的声音。' }
    this.app.changed()
  }

  private enable(t: Track): void {
    if (this.session.web?.tracks?.includes(t)) return
    const from = Math.round(this.samples)
    this.lanes[t].recorder = new Recorder(this.app.db, this.id, t, this.storageFailed, from)
    this.app.mutate(this.id, s => ({ ...s, web: { ...s.web, tracks: [...(s.web?.tracks ?? []), t] } }))
    if (this.model === 'ready') this.open(t, this.time)
  }

  async shareAgain(source: Source): Promise<void> {
    const s = await share(source)
    if (this.stopping) { stopAll(s); return }
    this.capture.attach('remote', s)
    this.remoteLabel = describe(s)?.label ?? ''
    this.source = source
    this.enable('remote')
    this.back('remote')
  }

  async useMic(deviceId: string): Promise<void> {
    const s = await openMic({ deviceId, echo: this.app.settings.echo && !this.session.room, noise: this.app.settings.noise })
    if (this.stopping) { stopAll(s); return }
    this.capture.attach('mic', s)
    this.capture.mute('mic', this.lanes.mic.muted)
    this.micLabel = describe(s)?.label ?? ''
    this.app.set({ micId: deviceId })
    this.enable('mic')
    this.back('mic')
  }

  private back(t: Track): void {
    this.lost.delete(t)
    this.lanes[t].heardAt = -1
    this.lanes[t].peak = 0
    this.attached[t] = this.time
    if (this.notice?.kind === (t === 'remote' ? 'share' : 'mic')) this.notice = undefined
    this.app.changed()
  }
  private attached: Record<Track, number> = { mic: 0, remote: 0 }
  silent(t: Track): boolean { const l = this.lanes[t]; return this.has(t) && !l.muted && !this.paused && this.time - Math.max(l.heardAt, this.attached[t]) > (l.heardAt < this.attached[t] ? 12 : 120) }
  info(t: Track): ReturnType<typeof describe> { return describe(this.capture.stream(t)) }

  mute(t: Track): void { const l = this.lanes[t]; l.muted = !l.muted; this.capture.mute(t, l.muted); if (!l.muted) this.attached[t] = this.time; this.app.changed() }
  pause(): void { this.paused = !this.paused; if (this.paused) this.flush(); this.app.changed() }

  async stop(): Promise<void> {
    if (this.stopping) return
    this.stopping = true
    clearInterval(this.ticker)
    this.app.changed()
    await this.capture.stop()
    removeEventListener('beforeunload', this.warn)
    document.removeEventListener('visibilitychange', this.keepAwake)
    void this.wake?.release()
    for (const t of TRACKS) await this.lanes[t].recorder.finish()
    const missed = this.model !== 'ready'
    if (!missed) for (const t of TRACKS) if (this.lanes[t].open) { this.send(t); await this.asr.close(t).catch(() => {}); this.pieces(t, this.lanes[t].builder.flush()); this.lanes[t].partial = '' }
    this.asr.stop()
    const wall = (Date.now() - this.began) / 1000
    await this.app.db.putWords(this.id, this.words_)
    this.app.mutate(this.id, s => ({ ...s, endedAt: iso(new Date(Date.parse(s.startedAt) + wall * 1000)), hasAudio: this.samples > RATE, web: { ...s.web, language: this.language, seconds: this.time } }))
    await this.app.saveNow(this.id)
    this.release?.()
    this.app.live = undefined
    this.app.changed()
    if (this.samples < RATE && !this.session.lines.length) { await this.app.remove(this.id); return }
    if (missed) { void this.app.retranscribe(this.id, this.language); return }
    void this.app.afterMeeting(this.id)
  }
}
