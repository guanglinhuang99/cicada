import { log } from '../core/log.ts'
import type { App } from './app.ts'
import { Alerts, type Trouble } from './alerts.ts'
import type { AsrClient } from '../asr/client.ts'
import { Draft } from '../asr/draft.ts'
import type { AsrEvent, Word } from '../asr/types.ts'
import { LIVE } from '../asr/catalog.ts'
import { AUDIBLE, Capture, describe, level, openMic, platform, share, stopAll, type Source } from '../audio/capture.ts'
import { aside, ownLevel, said, type Said } from '../audio/level.ts'
import { Recorder } from '../audio/record.ts'
import { Interpreter } from './interpreter.ts'
import { AUTO, chineseName, foreign } from '../core/languages.ts'
import { addGap } from '../core/gaps.ts'
import { isEcho, type Heard } from '../core/echo.ts'
import type { Way } from '../core/interpret.ts'
import { LineBuilder, wordsText, type Piece } from '../core/lines.ts'
import { defaultTitle, iso, sessionId, type Line, type MeetingContext, type Session, type Track } from '../core/models.ts'
import type { Words } from '../store/db.ts'
import { assign, clean, windows } from '../voice/cluster.ts'
import { LiveVoices } from '../voice/live.ts'
import { applyVoices, divide, fixedLine } from '../voice/refine.ts'
import { keepVoices } from '../core/speakers.ts'
import { SPAN, STEP } from '../voice/turns.ts'
import { applied } from '../core/correction.ts'

export interface StartOptions { title: string; mic: boolean; remote: Source | 'none'; room: boolean; context: MeetingContext }

const RATE = 16000
const BATCH = 4
const HISTORY = 90
const EARLY = 7500
const REPLAY = 30
const TRACKS: Track[] = ['mic', 'remote']
const STILL = 3
const STUCK = 6
const full = (e: unknown): boolean => (e as Error).name === 'QuotaExceededError'

interface Lane { builder: LineBuilder; partial: string; tail: Word[]; draft: Draft; at: number; open: boolean; batch: Float32Array[]; level: number; peak: number; heardAt: number; settled: number; muted: boolean; recorder: Recorder }

export class Live {
  id: string
  samples = 0
  paused = false
  stopping = false
  model: 'loading' | 'ready' | 'failed' = 'loading'
  modelProblem?: string
  lost = new Set<Track>()
  source: Source | 'none'
  micLabel = ''
  remoteLabel = ''
  readonly interpreter: Interpreter
  private echo: boolean
  private app: App
  private capture: Capture
  private asr!: AsrClient
  private drafter?: AsrClient
  private lanes: Record<Track, Lane>
  private words_: Words = {}
  private loud = new Map<string, Said & { src: string }>()
  private own?: number
  private voices = new LiveVoices()
  private unnamed: (Piece & { id: string })[] = []
  private listening = false
  private nextTurn = 0
  private history: { t: number; mic: Float32Array; remote: Float32Array }[] = []
  private early: { t: number; mic: Float32Array; remote: Float32Array }[] = []
  private release?: () => void
  private ticker?: ReturnType<typeof setInterval>
  private wake?: WakeLockSentinel
  private dirty = false
  private began = Date.now()
  private alerts = new Alerts()
  private still = 0
  private blockAt = Date.now()
  private renewing = false
  private unwritten?: unknown

  private constructor(app: App, capture: Capture, s: Session, o: StartOptions) {
    this.app = app
    this.capture = capture
    this.id = s.id
    this.source = o.remote
    this.interpreter = new Interpreter(app, s.id, () => this.time, () => this.retune(), () => this.capture.stream('mic'))
    this.echo = app.settings.echo && !s.room
    const lane = (t: Track): Lane => ({ builder: new LineBuilder(), partial: '', tail: [], draft: new Draft(0), at: 0, open: false, batch: [], level: 0, peak: 0, heardAt: -1, settled: 0, muted: false, recorder: new Recorder(app.db, s.id, t, this.storageFailed) })
    this.lanes = { mic: lane('mic'), remote: lane('remote') }
    this.connect()
  }

  private connect(): void {
    this.dropDrafts()
    this.asr = this.app.asrClient()
    this.asr.onEvents = (name, events) => this.events(name as Track, events)
    this.asr.onError = m => { log.bad(m, '识别'); this.model = 'failed'; this.modelProblem = m; this.app.changed() }
  }

  private dropDrafts(): void {
    if (!this.drafter) return
    this.drafter.stop()
    this.drafter = undefined
    this.asr.peek(true)
  }

  private async draft(): Promise<void> {
    if (platform() === 'mobile' || this.session.web?.language) return
    const { asr } = this
    const d = this.app.draftClient()
    try {
      await this.app.ensure([LIVE])
      await d.ready
      await d.load('live')
    } catch (e) { log.bad(e, '临时文字'); d.stop(); return }
    if (this.asr !== asr || this.stopping || this.model !== 'ready' || this.session.web?.language) { d.stop(); return }
    d.onEvents = (name, events) => { const l = this.lanes[name as Track]; l.draft.add(events); asr.guess(name, wordsText(l.draft.words)); this.show(l); this.app.changed() }
    d.onError = () => { if (this.drafter === d) this.dropDrafts() }
    this.dropDrafts()
    this.drafter = d
    asr.peek(false)
    for (const t of TRACKS) if (this.lanes[t].open) this.catchUp(t, d)
  }

  private catchUp(t: Track, d: AsrClient): void {
    const l = this.lanes[t]
    const now = this.time - l.batch.reduce((n, b) => n + b.length, 0) / RATE
    const from = Math.min(now, Math.max(l.draft.until, now - REPLAY, this.history[0]?.t ?? now))
    d.open(t, this.phrases(), this.app.settings.boost, from, this.mine(t))
    const pcm = this.pcm(t, from, now)
    if (pcm.length) d.push(t, pcm)
  }

  private openDraft(t: Track, offset: number): void {
    this.lanes[t].draft = new Draft(offset)
    this.drafter?.open(t, this.phrases(), this.app.settings.boost, offset, this.mine(t))
  }

  private show(l: Lane): void {
    const words = [...l.builder.pending, ...(this.drafter ? l.draft.words : l.tail)]
    l.partial = words.length && l === this.lanes.mic && this.mine('mic') && aside(this.volume(words), this.own) ? '' : wordsText(words)
    l.at = words[0]?.start ?? l.at
  }

  private mine(t: Track): boolean { return t === 'mic' && this.app.onlyMe(this.session) }

  private storageFailed = (e: unknown): void => { log.bad(e, '录音没有存下来'); this.app.changed() }
  get unsaved(): string | undefined {
    const e = TRACKS.map(t => this.lanes[t].recorder.broken).find(x => x) ?? this.unwritten
    if (!e) return undefined
    return full(e) ? '浏览器存储空间不够，现在的录音和文字存不下来。请尽快结束会议并清理空间。' : `录音和文字没有存下来：${(e as Error).message}`
  }

  static async start(app: App, o: StartOptions): Promise<Live> {
    if (app.live) throw new Error('已经有一场会议在进行')
    let remote: MediaStream | undefined
    let mic: MediaStream | undefined
    let capture: Capture
    // 先备好采集再开麦克风，开了就收，慢电脑也不丢开头的话
    const making = Capture.create()
    making.catch(() => {})
    try {
      if (o.remote !== 'none') remote = await share(o.remote)
      capture = await making
      if (o.mic) mic = await openMic({ deviceId: app.settings.micId, echo: app.settings.echo && !o.room, noise: app.settings.noise, gain: o.room || o.remote === 'none' || !app.settings.onlyMe })
      if (remote) capture.attach('remote', remote)
      if (mic) capture.attach('mic', mic)
    } catch (e) { stopAll(remote); stopAll(mic); void making.then(c => c.stop(), () => {}); throw e }
    let at = new Date()
    at.setMilliseconds(0)
    while (app.get(sessionId(at))) at = new Date(at.getTime() + 1000)
    const title = o.title.trim()
    const s: Session = { id: sessionId(at), title: title || defaultTitle(at), renamed: !!title || undefined, startedAt: iso(at), lines: [], hasAudio: true, room: o.room || undefined, web: { context: o.context, language: app.spoken, tracks: TRACKS.filter(t => (t === 'mic' ? o.mic : o.remote !== 'none')) } }
    const live = new Live(app, capture, s, o)
    app.sessions.set(s.id, s)
    app.live = live
    app.selected = s.id
    app.lastNotes = Date.now()
    app.failures = 0
    app.fixes.started()
    void navigator.locks.request(`cicada-${s.id}`, () => new Promise<void>(ok => { live.release = ok }))
    live.micLabel = describe(mic)?.label ?? ''
    if (app.canInterpret && !o.room) void live.interpreter.look().catch(() => {})
    live.remoteLabel = describe(remote)?.label ?? ''
    live.wire()
    try { await app.db.putSession(s) } catch (e) {
      await live.abandon()
      throw full(e) ? new Error('浏览器存储空间不够，会议没有开始。请先到「设置」里清理空间。') : e
    }
    live.ticker = setInterval(() => live.tick(), 1000)
    void live.keepAwake()
    document.addEventListener('visibilitychange', live.keepAwake)
    log.note(`开始${o.room ? '现场' : '线上'}会议，麦克风${o.mic ? '开' : '关'}，对方的声音 ${o.remote}，${live.server ? '识别服务' : '本机识别'}`)
    void live.prepare()
    addEventListener('beforeunload', live.warn)
    app.changed()
    return live
  }

  private wire(): void {
    this.capture.onBlock = b => this.block(b.mic, b.remote)
    this.capture.onEnded = t => this.ended(t)
  }

  private async abandon(): Promise<void> {
    this.stopping = true
    await this.capture.stop()
    this.interpreter.stop()
    this.asr.stop()
    this.release?.()
    this.app.live = undefined
    this.app.sessions.delete(this.id)
    this.app.selected = null
    await this.app.db.remove(this.id).catch(() => {})
    this.app.changed()
  }

  get session(): Session { return this.app.get(this.id)! }
  get time(): number { return this.samples / RATE }
  get behind(): number { return this.model === 'ready' ? this.asr.behind() : this.early.length * 0.04 }
  get away(): string | undefined { return this.model === 'ready' ? this.asr.away : undefined }
  get stalled(): boolean { return !this.paused && !this.stopping && this.still >= STILL }
  get server(): boolean { return !!this.asr.server }
  lane(t: Track): Lane { return this.lanes[t] }
  has(t: Track): boolean { return !!this.capture.stream(t) }
  partial(t: Track): string { return this.lanes[t].partial }

  private warn = (e: BeforeUnloadEvent): void => { this.flush(); e.preventDefault() }
  private keepAwake = async (): Promise<void> => { if (!document.hidden && !this.stopping) this.wake = await navigator.wakeLock?.request('screen').catch(() => undefined) }

  private async prepare(): Promise<void> {
    try {
      if (!this.asr.server) await this.app.ensure([LIVE])
      await this.asr.ready
      await this.asr.load('live')
    } catch (e) {
      log.bad(e, '识别没有启动')
      this.model = 'failed'
      this.modelProblem = (e as Error).message
      this.app.changed()
      return
    }
    this.begin(this.early[0]?.t ?? this.time)
    const early = this.early
    this.early = []
    this.model = 'ready'
    for (const b of early) this.feed(b.mic, b.remote)
    this.app.changed()
    if (this.asr.server) void this.draft()
    if (this.app.settings.speakers === 'live') void this.app.voiceClient().warm().catch(() => {})
  }

  private swapping = false
  async swap(): Promise<void> {
    if (this.swapping || this.stopping) return
    this.swapping = true
    try {
      while (JSON.stringify(this.asr.server) !== JSON.stringify(this.app.asrServer) && !this.stopping) {
        const open = this.model === 'ready'
        if (open) await this.lull()
        if (this.stopping) return
        const old = this.asr
        this.model = 'loading'
        this.modelProblem = undefined
        this.app.changed()
        if (open) await this.drain()
        old.stop()
        if (this.stopping) return
        this.connect()
        await this.prepare()
      }
    } finally { this.swapping = false }
  }

  private async lull(): Promise<void> {
    const from = this.time
    while (!this.stopping && !this.paused && this.time - from < 10 && this.time - Math.max(...TRACKS.map(t => this.lanes[t].heardAt)) < 0.4) await new Promise(ok => setTimeout(ok, 100))
  }

  private async drain(): Promise<void> {
    for (const t of TRACKS) if (this.lanes[t].open) {
      this.send(t)
      const until = this.time
      await this.asr.close(t).then(() => { this.lanes[t].settled = until }, () => {})
      this.pieces(t, this.lanes[t].builder.flush())
      this.lanes[t].partial = ''
    }
  }

  retryModel(): void {
    this.model = 'loading'
    this.modelProblem = undefined
    if (this.asr.dead) this.connect()
    void this.prepare()
    this.app.changed()
  }

  private phrases(): string[] { return this.app.phrases(this.session.web?.context) }
  words(): void { if (this.model === 'ready') for (const c of [this.asr, this.drafter]) c?.phrases(this.phrases(), this.app.settings.boost) }

  private begin(offset: number): void {
    for (const t of TRACKS) { this.lanes[t].open = false; if (this.session.web?.tracks?.includes(t)) this.open(t, offset) }
  }
  private open(t: Track, offset: number): void {
    const l = this.lanes[t]
    this.pieces(t, l.builder.flush())
    this.gap(t, l.settled, offset)
    l.settled = offset
    l.open = true
    l.batch = []
    l.builder = new LineBuilder()
    l.partial = ''
    l.tail = []
    this.asr.open(t, this.phrases(), this.app.settings.boost, offset, this.mine(t), this.session.web?.language)
    this.brisk()
    this.openDraft(t, offset)
  }

  private gap(track: Track, from: number, to: number): void {
    const gaps = addGap(this.session.web?.gaps, { track, from, to })
    if (gaps !== this.session.web?.gaps && gaps.length) this.app.mutate(this.id, s => ({ ...s, web: { ...s.web, gaps } }))
  }

  private brisk(): void { this.asr.speak(this.session.web?.language ?? '', this.interpreter.active) }
  // 浏览器去回声时，会把和念出来的声音同时说的话一起压掉，所以念的时候不去回声，靠耳机和 Spoken 防回录
  private get deaf(): boolean { return this.app.settings.echo && !this.session.room && !this.interpreter.aloud }
  interpret(way: Way, on: boolean): void {
    this.interpreter.set(way, on)
    if (this.model === 'ready') this.brisk()
    this.retune()
  }
  private retune(): void {
    if (this.has('mic') && !this.stopping && this.deaf !== this.echo) void this.useMic(this.app.settings.micId).catch(this.app.fail)
  }

  private block(mic: Float32Array, remote: Float32Array): void {
    const now = this.time
    const away = (Date.now() - this.blockAt) / 1000
    this.still = 0
    this.blockAt = Date.now()
    if (away > 10 && !this.paused && !this.stopping) this.app.say(`录音停了 ${away < 90 ? `${Math.round(away)} 秒` : `${Math.round(away / 60)} 分钟`}，已经接着录。停住的那段没有录到，多半是电脑睡眠了。`, { bad: true })
    for (const [t, pcm] of [['mic', mic], ['remote', remote]] as const) {
      const l = this.lanes[t]
      const v = level(pcm)
      l.level = Math.max(v, l.level * 0.85)
      l.peak = Math.max(l.peak, v)
      if (v > AUDIBLE) { l.heardAt = now; if (t === 'remote' && this.source !== 'tab' && !this.app.settings.heardOthers) this.app.set({ heardOthers: true }) }
    }
    if (this.paused || this.stopping) return
    this.samples += mic.length
    for (const [t, pcm] of [['mic', mic], ['remote', remote]] as const) if (this.session.web?.tracks?.includes(t)) this.lanes[t].recorder.push(pcm)
    this.history.push({ t: now, mic, remote })
    if (this.history.length > HISTORY * 25) this.history.shift()
    if (this.model === 'ready') this.feed(mic, remote)
    else { this.early.push({ t: now, mic, remote }); if (this.early.length > EARLY) this.early.shift() }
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
    this.drafter?.push(t, out)
  }

  private events(t: Track, events: AsrEvent[]): void {
    const l = this.lanes[t]
    let touched = false
    for (const e of events) {
      if (e.type === 'missed') { l.tail = []; l.draft.settle(e.to); this.gap(t, Math.max(0, e.from), e.to); l.settled = Math.max(l.settled, e.to); touched = true; continue }
      // 会议一开始就说的第一个字可能算到开始之前，那样量不出音量，旁边人的话就去不掉
      if (e.type !== 'eou') e.words = e.words.map(w => ({ ...w, start: Math.max(0, w.start), end: Math.max(0, w.end) }))
      if (e.type !== 'eou' && e.words.length) l.heardAt = Math.max(l.heardAt, e.words.at(-1)!.end)
      if (e.type === 'commit') { l.tail = []; l.draft.settle(e.until ?? 0); l.settled = Math.max(l.settled, e.until ?? e.words.at(-1)?.end ?? 0); this.pieces(t, l.builder.push(e.words)) }
      else if (e.type === 'partial') l.tail = e.words
      else if (e.type === 'eou') this.pieces(t, l.builder.flush())
      touched = true
    }
    if (touched) { this.show(l); this.app.changed() }
  }

  private heardIn(l: Line): Heard { return { text: l.src, start: l.t, end: this.words_[l.id]?.at(-1)?.end ?? l.t + 2 } }

  private pieces(t: Track, pieces: Piece[]): void {
    for (const p of pieces) {
      if (this.interpreter.echo(p)) continue
      const room = !!this.session.room
      const both = this.session.web?.tracks?.length === 2
      const dual = both && this.app.settings.dedupe
      const near = both ? this.session.lines.slice(-30) : []
      const echo = both && t === 'mic' && isEcho(p, near.filter(l => l.speaker === 'them').map(l => this.heardIn(l)))
      if (echo && dual) continue
      const heard = !echo && this.mine(t) ? this.volume(p.words) : undefined
      const line = this.app.fixes.settle(this.app.lineOf(p, t, room && t === 'mic'))
      for (const f of line.fixes ?? []) if (applied(f)) this.app.vocabulary.used(f.to)
      this.words_[line.id] = p.words
      this.dirty = true
      if (heard) this.loud.set(line.id, { ...heard, src: line.src })
      const echoes = dual && t === 'remote' ? new Set(near.filter(l => l.speaker === 'me' && isEcho(this.heardIn(l), [p, ...near.filter(x => x.speaker === 'them').map(x => this.heardIn(x))])).map(l => l.id)) : undefined
      this.app.mutate(this.id, s => {
        const lines = echoes?.size ? s.lines.filter(l => !echoes.has(l.id)) : [...s.lines]
        let i = lines.length
        while (i > 0 && lines[i - 1].t > line.t) i--
        lines.splice(i, 0, line)
        return { ...s, lines }
      })
      for (const e of echoes ?? []) this.loud.delete(e)
      if (foreign(line.srcLang)) this.widen(line.srcLang)
      if (heard && this.hush(line.id)) continue
      if (line.speaker === 'them' && this.app.settings.speakers === 'live' && t === this.app.voiceTrack(this.session)) { this.unnamed.push({ ...p, id: line.id }); void this.listen() }
      if (this.interpreter.take(line, p.end)) continue
      if (this.app.settings.translate) this.app.translate(this.id, line.id)
    }
  }

  // 本机识别只会中文和英文，听到外语后临时文字也改由识别服务出
  private widen(lang: string): void {
    if (this.session.web?.language || this.session.lines.slice(-3).filter(l => foreign(l.srcLang)).length < 2) return
    this.app.mutate(this.id, s => ({ ...s, web: { ...s.web, language: AUTO } }))
    this.dropDrafts()
    this.brisk()
    this.app.say(`听到了${chineseName(lang)}，已改成自动识别语言`)
  }

  private volume(words: Word[]): Said {
    const { start } = words[0]
    const { end } = words.at(-1)!
    return start < (this.history[0]?.t ?? 0) ? { loud: 0, seconds: 0 } : said(this.pcm('mic', start, end), words)
  }

  private hush(id: string): boolean {
    this.own = ownLevel([...this.loud.values()])
    const quiet = new Set(this.session.lines.filter(l => { const x = this.loud.get(l.id); return x && x.src === l.src && !l.fixes?.some(f => f.user) && aside(x, this.own) }).map(l => l.id))
    if (quiet.size) this.app.mutate(this.id, s => ({ ...s, lines: s.lines.filter(l => !quiet.has(l.id)) }))
    return quiet.has(id)
  }

  private pcm(t: Track, start: number, end: number): Float32Array {
    const first = Math.round((this.history[0]?.t ?? 0) * RATE)
    const from = Math.max(first, Math.round(start * RATE))
    const out = new Float32Array(Math.max(0, Math.min(this.samples, Math.round(end * RATE)) - from))
    for (const h of this.history) {
      const at = Math.round(h.t * RATE) - from
      if (at < out.length && at + h[t].length > 0) out.set(h[t].subarray(Math.max(0, -at), out.length - at), Math.max(0, at))
    }
    return out
  }

  private async listen(): Promise<void> {
    if (this.listening) return
    this.listening = true
    const client = this.app.voiceClient()
    const t = this.app.voiceTrack(this.session)
    try {
      while (!this.stopping && this.model === 'ready' && this.behind <= 5) {
        const { voices } = this
        const oldest = this.history[0]?.t ?? 0
        const piece = this.unnamed[0]
        if (this.time >= this.nextTurn + SPAN && (!piece || this.nextTurn < piece.end)) {
          const start = this.nextTurn
          this.nextTurn += STEP
          if (start >= oldest && this.lanes[t].heardAt >= start) voices.turns.add(start, await client.turn(this.pcm(t, start, start + SPAN)))
          continue
        }
        if (!piece) break
        this.unnamed.shift()
        if (piece.start < oldest) continue
        const wins = await Promise.all(windows(piece.words).map(async ([start, end]) => ({ start, end, v: await client.embed(this.pcm(t, start, end)) })))
        if (this.stopping || this.voices !== voices) continue
        voices.add(wins.flatMap(({ start, end, v }) => (v ? [{ start, end, v }] : [])))
        this.name(piece.id, voices.at(piece.start))
        if (voices.due) await this.regroup()
      }
    } catch { this.unnamed = [] } finally { this.listening = false }
  }

  private name(lineId: string, at: (t: number) => number | undefined): void {
    const line = this.session.lines.find(l => l.id === lineId)
    if (!line || line.voice !== undefined || line.speaker !== 'them' || fixedLine(line, this.words_[lineId], this.session.web?.locks ?? {})) return
    const parts = divide(line, this.words_[lineId], at)
    this.place(parts.length > 1 ? new Set(parts.map(p => p.line.id)) : new Set(), Object.fromEntries(parts.map(p => [p.line.id, p.words])), this.session.lines.flatMap(l => (l.id === lineId ? parts.map(p => ({ ...p.line, voice: p.voice })) : [l])))
  }

  private async regroup(): Promise<void> {
    const { voices } = this
    voices.begin()
    const centroids = await this.app.voiceClient().group(clean(voices.wins, voices.turns), this.session.web?.context?.speakers)
    if (this.stopping || this.voices !== voices) return
    const d = assign(voices.wins, centroids, voices.turns)
    const r = applyVoices(this.session, this.words_, d)
    this.place(r.split, r.words, r.lines)
    voices.settle(d, r.voices)
    this.app.matchVoices(this.id, r.heard)
  }

  private place(split: Set<string>, words: Words, lines: Line[]): void {
    Object.assign(this.words_, words)
    this.dirty = true
    this.app.mutate(this.id, s => keepVoices(s, { ...s, lines: lines.map(l => (split.has(l.id) ? this.app.fixes.settle(l) : l)).sort((a, b) => a.t - b.t) }))
    if (this.app.settings.translate) for (const id of split) this.app.translate(this.id, id)
  }

  merge(from: number, into: number): void { this.voices.merge(from, into) }

  private tick(): void {
    if (this.stopping) return
    this.still++
    if (this.still >= STILL) this.revive()
    this.alerts.update(this.troubles, this.app.settings.alerts)
    this.app.changed()
    if (Math.floor(this.time) % 5 === 0) {
      if (this.dirty) this.saveWords()
      // 网页意外关闭后，只补这之后的
      const heard = { mic: this.lanes.mic.settled, remote: this.lanes.remote.settled }
      const was = this.session.web?.heard
      if (heard.mic !== (was?.mic ?? 0) || heard.remote !== (was?.remote ?? 0)) this.app.mutate(this.id, s => ({ ...s, web: { ...s.web, heard } }))
    }
    this.app.tickNotes(this.id)
    if (this.app.settings.speakers === 'live') void this.listen()
  }

  // 电脑睡眠醒来后，浏览器有时不再送声音；先叫醒，叫不醒就换一套采集，麦克风和共享接着用
  private revive(): void {
    void this.capture.resume().catch(() => {})
    if (this.still % STUCK || this.renewing) return
    this.renewing = true
    log.bad(`${this.still} 秒没有收到声音，重新接上`, '会议中')
    void Capture.create().then(next => {
      if (this.stopping || this.still < STILL) return next.stop()
      const old = this.capture.leave()
      this.capture = next
      this.wire()
      for (const t of TRACKS) {
        const s = old[t]
        if (!s) continue
        if (s.getAudioTracks().some(a => a.readyState === 'live')) next.attach(t, s)
        else { stopAll(s); this.ended(t) }
      }
    }).catch(e => log.bad(e, '重新接上声音')).finally(() => { this.renewing = false })
  }

  get troubles(): Trouble[] {
    const out: Trouble[] = []
    if (this.stalled) out.push({ key: 'stalled', text: '录音停住了，正在恢复。' })
    if (this.unsaved) out.push({ key: 'unsaved', text: this.unsaved })
    if (this.lost.has('remote')) out.push({ key: 'share', text: '共享已停止，现在听不到对方的声音。' })
    if (this.lost.has('mic')) out.push({ key: 'mic', text: '麦克风断开了，现在录不到你的声音。' })
    if (this.silent('remote')) out.push({ key: 'quiet', text: '一直没有听到对方的声音。' })
    if (this.model === 'failed') out.push({ key: 'failed', text: `识别没有启动：${this.modelProblem}。录音正常，结束后也可以再转写。` })
    if (this.away) out.push({ key: 'away', text: `${this.away}。录音照常，恢复后会补上文字。` })
    return out
  }

  private saveWords(): void { this.dirty = false; void this.app.db.putWords(this.id, this.words_).then(() => { this.unwritten = undefined }, e => { log.bad(e, '文字没有存下来'); this.unwritten = e; this.dirty = true }) }
  flush(): void { for (const t of TRACKS) this.lanes[t].recorder.save(); this.saveWords(); void this.app.saveNow(this.id) }

  private ended(t: Track): void {
    log.bad(t === 'remote' ? '共享停止了' : '麦克风断开了', '会议中')
    this.lost.add(t)
    this.lanes[t].level = 0
    this.app.changed()
  }

  private enable(t: Track): void {
    if (this.session.web?.tracks?.includes(t)) return
    const from = Math.round(this.samples)
    this.lanes[t].recorder = new Recorder(this.app.db, this.id, t, this.storageFailed, from)
    this.lanes[t].settled = this.time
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
    this.echo = this.deaf
    const s = await openMic({ deviceId, echo: this.echo, noise: this.app.settings.noise, gain: !this.app.onlyMe(this.session) })
    if (this.stopping) { stopAll(s); return }
    this.capture.attach('mic', s)
    this.capture.mute('mic', this.lanes.mic.muted)
    this.micLabel = describe(s)?.label ?? ''
    this.interpreter.carry()
    this.app.set({ micId: deviceId })
    this.enable('mic')
    this.back('mic')
  }

  private back(t: Track): void {
    this.lost.delete(t)
    this.lanes[t].heardAt = -1
    this.lanes[t].peak = 0
    this.attached[t] = this.time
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
    log.note(`结束会议，${Math.round(this.time)} 秒，${this.session.lines.length} 句`)
    clearInterval(this.ticker)
    this.alerts.stop()
    this.interpreter.stop()
    removeEventListener('beforeunload', this.warn)
    document.removeEventListener('visibilitychange', this.keepAwake)
    void this.wake?.release()
    this.app.changed()
    try {
      await this.capture.stop()
      for (const t of TRACKS) await this.lanes[t].recorder.finish()
      if (this.model === 'ready') await this.drain()
      for (const t of this.session.web?.tracks ?? []) { this.pieces(t, this.lanes[t].builder.flush()); this.gap(t, this.lanes[t].settled, this.time) }
      const wall = (Date.now() - this.began) / 1000
      this.app.mutate(this.id, s => ({ ...s, endedAt: iso(new Date(Date.parse(s.startedAt) + wall * 1000)), hasAudio: this.samples > RATE, web: { ...s.web, heard: undefined, seconds: this.time, pending: { step: s.web?.gaps?.length ? 'text' : 'voices' } } }))
      await this.app.db.putWords(this.id, this.words_)
      this.unwritten = undefined
    } catch (e) { log.bad(e, '收尾'); this.unwritten = e } finally {
      this.dropDrafts()
      this.asr.stop()
      await this.app.saveNow(this.id)
      this.release?.()
      this.app.live = undefined
      this.app.changed()
    }
    if (this.samples < RATE && !this.session.lines.length) { await this.app.remove(this.id); return }
    if (this.unwritten) this.app.say(full(this.unwritten) ? '浏览器存储空间不够，这场会议没有完整保存。请先导出文字，再到「设置」里清理空间。' : `这场会议没有完整保存，请先导出文字。${(this.unwritten as Error).message}`, { bad: true })
    void this.app.finish(this.id)
  }
}
