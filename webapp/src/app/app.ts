import { useSyncExternalStore } from 'react'
import { FULL, LIVE } from '../asr/catalog.ts'
import * as models from '../asr/modelstore.ts'
import { AsrClient } from '../asr/client.ts'
import type { AsrConfig } from '../asr/remote.ts'
import { VoiceClient } from '../voice/client.ts'
import { assign, clean, normalized, windows, type Win } from '../voice/cluster.ts'
import { SPAN, STEP, Turns } from '../voice/turns.ts'
import { applyVoices, newId, speech } from '../voice/refine.ts'
import { aside, ownLevel, said, type Said } from '../audio/level.ts'
import { AudioReader, Recorder, wav, type Span } from '../audio/record.ts'
import { decode } from '../audio/decode.ts'
import { LineBuilder, wordsText, type Piece, type TimedWord } from '../core/lines.ts'
import { away, chat, configured, serving, AiError } from '../core/llm.ts'
import { INTERVAL, templateOf, writeNotes, type Ask, type Mode } from '../core/notes.ts'
import { FIXING_INSTRUCTION, fixingPrompt, keepingWords, keptWords, readTranslation, sameLanguage, type Pair } from '../core/translate.ts'
import { englishName, foreign, languageOf } from '../core/languages.ts'
import { defaultTitle, displayTitle, emptyNotes, iso, notesEmpty, readSession, recordName, sessionId, type Gap, type Line, type MeetingContext, type Notes, type Pending, type Session, type Track } from '../core/models.ts'
import { obj, parseObject } from '../core/json.ts'
import { log } from '../core/log.ts'
import { addGap, gapText } from '../core/gaps.ts'
import { isEcho } from '../core/echo.ts'
import { confirmed, type Check } from '../core/checks.ts'
import { mapNotes, noteTexts, replacedAll, spotsOf } from '../core/spread.ts'
import { agreed, reviewCount, reviewed, reviewNotes, slower, unsure, worth } from '../core/review.ts'
import { related, shown } from '../core/correction.ts'
import { Fixes } from '../core/fixes.ts'
import type { Material } from '../core/materials.ts'
import { byRule, fill, prepare, type Found } from '../core/prep.ts'
import { keysOf, lost, suggest, type Suggestion } from '../core/suggest.ts'
import { carry } from '../core/todos.ts'
import { answer, type Past, type Ref } from '../core/ask.ts'
import { followed, leftOf, marked, prior, tickable, type Left } from '../core/series.ts'
import { active, COMPANY, key as termKey, mergedTerms, oldSample, own, parseFile, parseText, readTerms, Vocabulary, type Term } from '../core/vocabulary.ts'
import { blend, create, match, readProfiles, type Profile } from '../core/profiles.ts'
import { linesOf, readTranscript } from '../core/transcript.ts'
import { mayBeTranscript, readWords } from './sample.ts'
import { keepVoices, numbersOf, renamedIn, labels, NAMING, namingContent, readNaming } from '../core/speakers.ts'
import { inOrder, readBackup, writeBackup, type About } from '../store/backup.ts'
import { Db, type Centroids, type Words } from '../store/db.ts'
import { interpretPrompt, numbered, spokenLines, type Way } from '../core/interpret.ts'
import { level, platform } from '../audio/capture.ts'
import { localTranslation, translateHere, translator, translatorReady } from './localtranslate.ts'
import { asrConfig, DEFAULTS, restore, abroad, targetFor, type Settings } from './settings.ts'
import { SITE } from './site.ts'
import { AutoBackup, FolderExport } from './folder.ts'
import type { Live } from './live.ts'

export const BASE = new URL(import.meta.env.BASE_URL, location.href).href
const cores = navigator.hardwareConcurrency || 2
const LET_GO = 3000
const SAVE = 30
// 很小声的录音也要转，只跳过没有声音的
const SILENT = 0.0001
export const ASR_THREADS = Math.max(1, Math.min(4, Math.floor(cores / 2)))
const VOICE_THREADS = Math.max(1, Math.min(4, cores - 1))

const EDGE = 0.3
const SETTINGS = 'settings'
const LAST = /上次|上期|上一次|前次|前期会议|督办/

const rank = (t: Term): number => (own(t) ? 0 : t.category === COMPANY ? 1 : 2)

export type JobKind = 'decode' | 'transcribe' | 'voices' | 'review' | 'model'
export interface Job { kind: JobKind; done: number; text: string }
interface Translating { id: string; line: string; ai: boolean; whole: boolean; tries: number; blank: number }
export type NotesState = { state: 'updating'; draft?: Notes } | { state: 'failed'; message: string; kind?: string }
export interface Question { id: string; q: string; all: boolean; text: string; refs: Ref[]; state: 'asking' | 'done' | 'failed'; message?: string }
export interface Toast { text: string; undo?: () => void; at: number; bad?: boolean }

export class App {
  db!: Db
  settings: Settings = DEFAULTS
  sessions = new Map<string, Session>()
  selected: string | null = null
  live?: Live
  jobs = new Map<string, Job>()
  notesState = new Map<string, NotesState>()
  profiles: Profile[] = []
  vocabulary = new Vocabulary([])
  fixes = new Fixes(this.vocabulary, () => this.live?.session.web?.context?.words ?? [])
  folder!: FolderExport
  backup!: AutoBackup
  questions = new Map<string, Question[]>()
  downloads = new Map<string, number>()
  toast?: Toast
  unencodable = new Set<string>()
  suggestions: Suggestion[] = []
  packs: string[] = []
  companyWords: Term[] = []
  private english = new Map<string, string>()
  ready = false
  problem?: string

  private terms: Term[] = []
  private thinking?: ReturnType<typeof setTimeout>
  private listeners = new Set<() => void>()
  private version = 0
  private timer?: ReturnType<typeof setTimeout>
  private saves = new Map<string, ReturnType<typeof setTimeout>>()
  private aborts = new Map<string, AbortController>()
  private voice?: VoiceClient
  private fileAsr = new Map<string, { asr: AsrClient; users: number }>()
  private work: Promise<unknown> = Promise.resolve()
  private channel = new BroadcastChannel('cicada')

  subscribe = (f: () => void): (() => void) => { this.listeners.add(f); return () => this.listeners.delete(f) }
  snapshot = (): number => this.version
  changed = (): void => {
    this.timer ??= setTimeout(this.show, 40)
  }
  private show = (): void => { clearTimeout(this.timer); this.timer = undefined; this.version++; for (const f of [...this.listeners]) f() }

  async start(): Promise<void> {
    try {
      this.db = await Db.open()
      this.settings = restore(await this.db.get<Partial<Settings>>('settings'))
      const terms = await this.db.get<Term[]>('vocabulary')
      this.terms = this.storedTerms = this.vocabulary.terms = terms ?? []
      this.vocabulary.onChange = () => { this.wordsChanged(); void this.keepWords(); this.live?.words(); this.changed() }
      this.profiles = await this.db.profiles()
      for (const s of await this.db.sessions()) this.sessions.set(s.id, s)
      this.folder = await FolderExport.open(this)
      this.backup = await AutoBackup.open(this)
      await this.recover()
      this.ready = true
      log.note('打开喵记')
      this.suggest()
      this.warmOnClick()
      void this.resume().catch(this.fail)
      setTimeout(() => this.backup.all(), 8000)
      void models.renew(() => this.ensure([LIVE])).catch(() => {})
      void this.loadPacks(!terms).catch(() => {})
    } catch (e) {
      log.bad(e, '打不开本地数据')
      this.problem = `打不开本地数据：${e instanceof Error ? e.message : e}。无痕窗口或禁止网站存数据时会这样。`
    }
    this.channel.onmessage = ev => void this.reload(ev.data as string)
    addEventListener('pagehide', () => { log.note('离开页面'); this.live?.flush(); for (const id of [...this.saves.keys()]) void this.saveNow(id) })
    addEventListener('visibilitychange', () => { if (document.hidden) { this.live?.flush(); for (const id of [...this.saves.keys()]) void this.saveNow(id) } else { void this.folder?.flush(); void this.backup?.flush() } })
    this.changed()
  }

  private storedTerms: Term[] = []
  private keepingWords = false
  private async keepWords(): Promise<void> {
    if (this.keepingWords) return
    this.keepingWords = true
    try {
      while (this.vocabulary.terms !== this.storedTerms) {
        const now = this.vocabulary.terms
        const merged = await this.db.change<Term[]>('vocabulary', saved => mergedTerms(saved ?? this.storedTerms, this.storedTerms, now))
        if (this.vocabulary.terms === now) this.adopt(merged)
        else this.storedTerms = now
      }
      this.share()
    } catch (e) { this.fail(e) } finally { this.keepingWords = false }
  }
  private share(): void { this.channel.postMessage('*'); this.backup?.note() }
  private adopt(terms: Term[]): void { this.terms = this.storedTerms = this.vocabulary.terms = terms }

  private wordsChanged(): void {
    const { terms } = this.vocabulary
    const now = new Set(terms.flatMap(keysOf))
    const kept = this.settings.skippedWords.filter(k => !now.has(k))
    const gone = lost(this.terms, terms).filter(k => !kept.includes(k))
    this.terms = terms
    if (gone.length || kept.length < this.settings.skippedWords.length) this.set({ skippedWords: [...kept, ...gone] })
    this.think()
  }

  private think(): void {
    this.suggestions = this.live ? [] : suggest(this.list.filter(s => s.endedAt), this.vocabulary.terms, this.settings.skippedWords)
    this.changed()
  }

  private suggest(): void {
    clearTimeout(this.thinking)
    this.thinking = setTimeout(() => { if (this.live || this.jobs.size) this.suggest(); else this.think() }, 1500)
  }

  takeWord(x: Suggestion): void {
    const old = this.vocabulary.terms
    const { skippedWords } = this.settings
    if (x.heard.length) for (const h of x.heard) this.vocabulary.confirm(h, x.word, 'user')
    else this.addWords([{ word: x.word, heard: [], source: 'user', fixes: 0 }])
    void this.checkWords([x.word]).catch(() => {})
    this.say(`已把「${x.word}」加进词库`, { undo: () => { this.vocabulary.restore(old); this.set({ skippedWords }); this.think() } })
  }

  skipWord(x: Suggestion): void {
    const old = this.settings.skippedWords
    const put = (skippedWords: string[]) => { this.set({ skippedWords }); this.think() }
    put([...old, ...x.keys])
    this.say(`以后不再问「${x.word}」`, { undo: () => put(old) })
  }

  async prepare(all: Material[]): Promise<Found> {
    if (!this.ai) return byRule(all)
    try { return await prepare((system, user, o) => chat(this.settings.ai, system, user, o), all) } catch { return byRule(all) }
  }

  enrich(id: string, found: Found): void {
    const s = this.get(id)
    if (!s) return
    const { title, ...context } = fill({ title: s.renamed ? s.title : '', attendees: '', agenda: '', background: '', words: [], ...s.web?.context }, found)
    this.mutate(id, x => ({ ...x, ...(title ? { title, renamed: true } : {}), web: { ...x.web, context: { ...x.web?.context, ...context } } }))
    if (this.live?.id === id) this.live.words()
  }

  private async packText(file: string): Promise<Response | undefined> {
    const r = await fetch(new URL(`words/${encodeURIComponent(file)}`, BASE))
    return r.ok && !r.headers.get('content-type')?.includes('html') ? r : undefined
  }

  private async loadPacks(first: boolean): Promise<void> {
    const list = await this.packText('packs.json')
    if (!list) return
    this.packs = await list.json() as string[]
    this.companyWords = this.learnEnglish(parseText(await (await this.packText('company.txt'))?.text() ?? ''))
    void Promise.all(this.packs.map(p => this.packWords(p))).catch(() => {})
    this.changed()
    if (!first && !this.vocabulary.terms.some(oldSample)) return
    const words = this.packs.includes(SITE.industry) ? await this.packWords(SITE.industry) : []
    this.vocabulary.pack(COMPANY, this.companyWords, () => false)
    this.vocabulary.pack(SITE.industry, words, oldSample)
  }

  private async packWords(name: string): Promise<Term[]> {
    const r = await this.packText(`${name}.txt`)
    if (!r) throw new Error(`没有读到「${name}」的热词，请刷新后再试`)
    return this.learnEnglish(parseText(await r.text()))
  }

  private learnEnglish(terms: Term[]): Term[] {
    for (const t of terms) if (t.english) this.english.set(termKey(t.word), t.english)
    return terms
  }

  englishOf(t: { word: string; english?: string }): string { return t.english ?? this.english.get(termKey(t.word)) ?? '' }

  ownEnglish(word: string, english?: string): string | undefined { return english === undefined || english.trim() === this.englishOf({ word }) ? undefined : english.trim() }

  addWords(terms: Term[]): { added: number; updated: number } { return this.vocabulary.add(terms.map(t => ({ ...t, english: this.ownEnglish(t.word, t.english) }))) }

  get industry(): string { return this.vocabulary.terms.find(t => !own(t) && this.packs.includes(t.category ?? ''))?.category ?? '' }

  async useIndustry(name: string): Promise<void> {
    const words = name ? await this.packWords(name) : []
    this.vocabulary.pack(name, words, t => !own(t) && this.packs.includes(t.category ?? ''))
  }

  // 刷新后，旧页面要过一会儿才放手；等一下，还占着的才是别的标签页正在用
  private async held(list: Session[]): Promise<Set<string | undefined>> {
    for (let left = 20; ; left--) {
      const held = new Set((await navigator.locks.query()).held?.map(l => l.name))
      if (!left || !list.some(s => held.has(`cicada-${s.id}`) || held.has(`cicada-notes-${s.id}`))) return held
      await new Promise(ok => setTimeout(ok, 100))
    }
  }

  private async recover(): Promise<void> {
    const open = [...this.sessions.values()].filter(s => !s.endedAt || s.importing)
    if (!open.length) return
    const held = await this.held(open)
    for (const { id } of open) {
      if (held.has(`cicada-${id}`)) continue
      // 等的时候旧页面可能又存了几句，要用最新的
      const s = await this.db.session(id)
      if (!s) continue
      this.sessions.set(id, s)
      if (s.endedAt && !s.importing) continue
      if (s.endedAt) { const next: Session = { ...s, importing: undefined }; this.sessions.set(s.id, next); await this.db.putSession(next); continue }
      const chunks = Math.max(await this.db.chunks(s.id, 'mic'), await this.db.chunks(s.id, 'remote'))
      const seconds = Math.max(chunks * 5, (s.lines.at(-1)?.t ?? 0) + 1)
      if (!chunks && !s.lines.length) { await this.db.remove(s.id); this.sessions.delete(s.id); continue }
      const gaps = s.importing || !s.lines.length ? undefined : await this.tail(s)
      const pending: Pending = s.importing || !s.lines.length || gaps?.length ? { step: 'text' } : { step: 'voices' }
      const next: Session = { ...s, endedAt: iso(new Date(Date.parse(s.startedAt) + seconds * 1000)), importing: undefined, hasAudio: chunks > 0, web: { ...s.web, gaps, heard: undefined, seconds, pending } }
      this.sessions.set(s.id, next)
      await this.db.putSession(next)
      this.selected = s.id
      this.say(s.importing ? `上次录音没有导完，只留下前 ${Math.max(1, Math.round(seconds / 60))} 分钟。需要完整内容，请重新导入` : '上次会议意外中断，已恢复保存下来的录音和文字', { bad: !!s.importing })
    }
  }

  // 会议意外中断时，录了音、还没来得及出文字的结尾
  private async tail(s: Session): Promise<Gap[] | undefined> {
    const words = await this.db.words(s.id)
    let { gaps } = s.web ?? {}
    for (const track of s.web?.tracks ?? []) {
      const mine = s.lines.filter(l => this.trackOf(s, l) === track)
      const from = Math.max(s.web?.heard?.[track] ?? 0, ...mine.map(l => words[l.id]?.at(-1)?.end ?? l.t + 1))
      gaps = addGap(gaps, { track, from, to: await this.db.chunks(s.id, track) * 5 })
    }
    return gaps
  }

  private async resume(quiet = false): Promise<void> {
    const waiting = this.list.filter(s => s.web?.pending && (s.hasAudio || s.web.pending.step !== 'text'))
    const held = await this.held(waiting)
    const left = waiting.filter(s => !held.has(`cicada-${s.id}`) && !held.has(`cicada-notes-${s.id}`))
    if (left.some(s => s.web?.pending?.step !== 'review') && !quiet && !this.toast) this.say(`正在接着整理上次没整理完的会议记录：${displayTitle(left[0])}${left.length > 1 ? `等 ${left.length} 场` : ''}`)
    for (const s of left) await this.finish(s.id)
  }

  private retries = 0
  private retry?: ReturnType<typeof setTimeout>
  private later(): void {
    if (this.retry !== undefined || this.retries >= 30) return
    this.retry = setTimeout(() => {
      this.retry = undefined
      if (this.live || this.jobs.size || this.noting.size) { this.later(); return }
      this.retries++
      void this.resume(true).catch(this.fail)
    }, Math.min(10, 2 ** this.retries) * 60000)
  }

  down: ('asr' | 'ai')[] = []
  async checkServices(): Promise<void> {
    const list: ['asr' | 'ai', string][] = [...(this.asrServer ? [['asr', this.asrServer.baseUrl] as ['asr', string]] : []), ...(this.ai ? [['ai', this.settings.ai.baseUrl] as ['ai', string]] : [])]
    const found = await Promise.all(list.filter(([, url]) => new URL(url, location.href).origin === location.origin).map(async ([k, url]) => (await serving(url) ? [] : [k])))
    const down = found.flat()
    if (down.length && down.join() !== this.down.join()) log.bad(`${down.join('、')} 连不上`, '服务')
    this.down = down
    this.changed()
  }

  private step(id: string): Pending['step'] | undefined { return this.get(id)?.web?.pending?.step }
  private plan(id: string, pending?: Pending): void { this.mutate(id, s => ({ ...s, web: { ...s.web, pending } })) }

  private async reload(id: string): Promise<void> {
    if (this.live?.id === id || this.saves.has(id)) return
    if (id === SETTINGS) {
      const saved = restore(await this.db.get<Partial<Settings>>('settings'))
      this.settings = { ...saved, ...this.saving, ...this.unsaved }
      this.live?.words()
      void this.live?.swap()
      this.show()
      return
    }
    if (id === '*') {
      this.profiles = await this.db.profiles()
      const terms = await this.db.get<Term[]>('vocabulary')
      if (terms && !this.keepingWords && this.vocabulary.terms === this.storedTerms) { this.adopt(terms); this.live?.words() }
      this.suggest()
      this.changed()
      return
    }
    const s = await this.db.session(id)
    if (s) this.sessions.set(id, s)
    else this.sessions.delete(id)
    this.suggest()
    this.changed()
  }

  say(text: string, o: { undo?: () => void; bad?: boolean } = {}): void {
    if (!text) return
    if (o.bad) log.bad(text)
    this.tell(text, o)
  }
  private tell(text: string, o: { undo?: () => void; bad?: boolean }): void {
    const t = { text, ...o, at: Date.now() }
    this.toast = t
    this.changed()
    setTimeout(() => { if (this.toast === t) { this.toast = undefined; this.changed() } }, o.bad ? 12000 : 7000)
  }
  fail = (e: unknown): void => {
    if (e instanceof DOMException && e.name === 'AbortError') return
    log.bad(e)
    this.tell(e instanceof Error ? e.message : String(e), { bad: true })
  }

  private keeping = false
  private saving: Partial<Settings> = {}
  private unsaved: Partial<Settings> = {}
  private swapping?: ReturnType<typeof setTimeout>
  private async keep(): Promise<void> {
    if (this.keeping) return
    this.keeping = true
    try {
      while (Object.keys(this.unsaved).length) {
        this.saving = this.unsaved
        this.unsaved = {}
        await this.db.change<Partial<Settings>>('settings', old => ({ ...(old ? restore(old) : this.settings), ...this.saving }))
        this.saving = {}
      }
      this.channel.postMessage(SETTINGS)
      this.backup?.note()
    } catch (e) { this.unsaved = { ...this.saving, ...this.unsaved }; this.fail(e) } finally { this.saving = {}; this.keeping = false }
  }

  set(change: Partial<Settings>): void {
    this.settings = { ...this.settings, ...change }
    this.unsaved = { ...this.unsaved, ...change }
    void this.keep()
    if ('bias' in change || 'boost' in change) this.live?.words()
    if ('engine' in change) void this.live?.swap()
    if ('asrApi' in change || 'ai' in change) { clearTimeout(this.swapping); this.swapping = setTimeout(() => void this.live?.swap(), 1500) }
    this.show()
  }

  get(id: string): Session | undefined { return this.sessions.get(id) }
  get list(): Session[] { return [...this.sessions.values()].sort((a, b) => b.startedAt.localeCompare(a.startedAt)) }
  get current(): Session | undefined { return this.selected ? this.sessions.get(this.selected) : undefined }
  select(id: string | null): void { this.selected = id; this.changed() }

  mutate(id: string, f: (s: Session) => Session): void {
    const s = this.sessions.get(id)
    if (!s) return
    this.sessions.set(id, f(s))
    this.changed()
    if (!this.saves.has(id)) this.saves.set(id, setTimeout(() => void this.saveNow(id), 1000))
  }

  async saveNow(id: string): Promise<void> {
    clearTimeout(this.saves.get(id))
    this.saves.delete(id)
    const s = this.sessions.get(id)
    if (!s) return
    this.suggest()
    try { await this.db.putSession(s); this.channel.postMessage(id) } catch (e) { this.say(`没有保存成功：${(e as Error).name === 'QuotaExceededError' ? '浏览器存储空间不够了，请在设置里清理' : (e as Error).message}`, { bad: true }) }
    if (id !== this.live?.id && !this.working(id)) this.keepFiles(id)
  }

  // 写完纪要后的复查只改个别字，不算没整理完
  working(id: string): boolean { const job = this.jobs.get(id); return !!job && job.kind !== 'review' }

  private keepFiles(id: string): void { this.folder.note(id); this.backup.note(id) }

  setLines(id: string, lines: Line[]): void { this.mutate(id, s => ({ ...s, lines })) }
  updateLine(id: string, lineId: string, f: (l: Line) => Line): void {
    this.mutate(id, s => { const i = s.lines.findIndex(l => l.id === lineId); if (i < 0) return s; const lines = [...s.lines]; lines[i] = f(lines[i]); return { ...s, lines } })
  }

  rename(id: string, title: string): void {
    const t = title.trim()
    this.mutate(id, s => (t ? { ...s, title: t, renamed: true } : { ...s, title: defaultTitle(new Date(s.startedAt)), renamed: false }))
  }

  async remove(id: string): Promise<void> {
    if (this.live?.id === id) return
    this.cancel(id)
    clearTimeout(this.saves.get(id))
    this.saves.delete(id)
    this.sessions.delete(id)
    this.fixes.forget(id)
    this.suggest()
    if (this.selected === id) this.selected = null
    await this.db.remove(id)
    this.channel.postMessage(id)
    this.changed()
  }

  private async replace(id: string, f: (s: Session) => Session, words: Words, voices?: Centroids): Promise<void> {
    const s = this.get(id)
    if (!s) return
    await this.db.commit(f(s), words, voices)
    this.mutate(id, f)
  }

  async dropAudio(id: string): Promise<void> { await this.db.clearAudio(id); this.mutate(id, s => ({ ...s, hasAudio: false })) }

  phrases(context?: MeetingContext): string[] {
    if (!this.settings.bias) return []
    const out: string[] = []
    const seen = new Set<string>()
    for (const w of [...(context?.words ?? []), ...this.vocabulary.terms.filter(active).sort((a, b) => rank(a) - rank(b)).map(t => t.word)]) { const k = termKey(w); if (!seen.has(k)) { seen.add(k); out.push(w) } }
    return out.slice(0, 1000)
  }

  async ensure(files: string[], onProgress?: (done: number) => void, signal?: AbortSignal): Promise<void> {
    for (const f of files) {
      if (await models.has(f)) continue
      this.downloads.set(f, 0)
      this.changed()
      try { await models.download(f, BASE, done => { this.downloads.set(f, done); onProgress?.(done); this.changed() }, signal) } finally { this.downloads.delete(f); this.changed() }
    }
    void navigator.storage?.persist?.()
  }

  get asrServer(): AsrConfig | undefined { return asrConfig(this.settings) }
  get spoken(): string | undefined { return (this.asrServer && this.settings.spoken) || undefined }
  asrClient(): AsrClient { return new AsrClient(BASE, ASR_THREADS, this.asrServer) }

  draftClient(): AsrClient { return new AsrClient(BASE, ASR_THREADS) }

  voiceClient(): VoiceClient { return this.voice ??= new VoiceClient(BASE, VOICE_THREADS) }

  async checkWords(words: string[]): Promise<Map<string, boolean>> {
    if (this.asrServer) { this.unencodable.clear(); this.changed(); return new Map(words.map(w => [w, true])) }
    if (!words.length || !(await models.has(LIVE))) return new Map()
    const known = await this.withAsr(asr => asr.check(words))
    for (const [i, w] of words.entries()) { if (known[i]) this.unencodable.delete(w); else this.unencodable.add(w) }
    this.changed()
    return new Map(words.map((w, i) => [w, known[i]]))
  }

  private async withAsr<T>(use: (asr: AsrClient) => Promise<T>): Promise<T> {
    const key = JSON.stringify(this.asrServer ?? '')
    let had = this.fileAsr.get(key)
    if (!had || had.asr.dead) this.fileAsr.set(key, had = { asr: this.asrClient(), users: 0 })
    had.users++
    try {
      await had.asr.ready
      return await use(had.asr)
    } finally {
      if (!--had.users) { had.asr.stop(); if (this.fileAsr.get(key) === had) this.fileAsr.delete(key) }
    }
  }

  private job(id: string, kind: JobKind, text: string, done = 0): void { if (text !== '排队中' && this.jobs.get(id)?.text !== text) log.note(text); this.jobs.set(id, { kind, text, done }); this.changed() }
  cancel(id: string): void { this.aborts.get(id)?.abort() }

  private run(id: string, f: (signal: AbortSignal) => Promise<void>): Promise<void> {
    if (this.jobs.has(id)) return Promise.resolve()
    const abort = new AbortController()
    this.aborts.set(id, abort)
    this.job(id, 'transcribe', '排队中')
    const from = Date.now()
    const p = this.work.then(async () => {
      if (abort.signal.aborted) return
      await navigator.locks.request(`cicada-${id}`, () => f(abort.signal))
    }).catch(e => { if (!abort.signal.aborted) this.fail(e) }).finally(() => { log.note(`${abort.signal.aborted ? '取消了' : '处理结束'}，用了 ${Math.round((Date.now() - from) / 1000)} 秒`); this.jobs.delete(id); this.aborts.delete(id); this.changed() })
    this.work = p
    return p
  }

  async importAudio(file: File, o: { context?: MeetingContext; title?: string } = {}): Promise<string> {
    let at = new Date(Math.min(Date.now(), file.lastModified || Date.now()))
    while (this.sessions.has(sessionId(at))) at = new Date(at.getTime() + 1000)
    const id = sessionId(at)
    const s: Session = { id, title: o.title?.trim() || defaultTitle(at), startedAt: iso(at), lines: [], hasAudio: false, sourceFile: file.name, importing: true, renamed: !!o.title?.trim() || undefined, web: { context: o.context, tracks: ['remote'], language: this.spoken } }
    this.sessions.set(id, s)
    this.selected = id
    await this.db.putSession(s)
    this.changed()
    void this.run(id, async signal => {
      let broken: unknown
      const rec = new Recorder(this.db, id, 'remote', e => { broken = e })
      let samples = 0
      this.job(id, 'decode', '读取录音')
      try {
        await decode(file, async (pcm, done) => { rec.push(pcm); samples += pcm.length; await rec.settled(); if (broken) throw broken; this.job(id, 'decode', '读取录音', done) }, signal)
        await rec.finish()
        if (broken) throw broken
      } catch (e) {
        await rec.finish()
        if (samples < 16000) { this.sessions.delete(id); if (this.selected === id) this.selected = null; await this.db.remove(id); throw e }
        this.fail(e)
      }
      const seconds = samples / 16000
      this.mutate(id, x => ({ ...x, importing: undefined, hasAudio: true, endedAt: iso(new Date(at.getTime() + seconds * 1000)), web: { ...x.web, seconds, pending: { step: 'text' } } }))
      await this.saveNow(id)
      await this.passes(id, signal)
    }).then(() => this.settle(id))
    return id
  }

  async importTranscript(raw: string, file: { name?: string; lastModified?: number } = {}, o: { context?: MeetingContext; title?: string } = {}): Promise<string | undefined> {
    const read = readTranscript(raw, file.name)
    if (!read) return undefined
    let at = read.at ?? new Date(Math.min(Date.now(), file.lastModified || Date.now()))
    while (this.sessions.has(sessionId(at))) at = new Date(at.getTime() + 1000)
    const id = sessionId(at)
    const { lines, names, seconds } = linesOf(read, newId)
    const s: Session = {
      id, title: o.title?.trim() || defaultTitle(at), startedAt: iso(at), endedAt: iso(new Date(at.getTime() + seconds * 1000)), lines: lines.map(l => this.fixes.settle(l)), hasAudio: false, sourceFile: file.name, renamed: !!o.title?.trim() || undefined, room: true,
      voiceNames: Object.keys(names).length ? names : undefined, web: { context: o.context, seconds, untimed: !read.timed || undefined, pending: { step: 'notes' } },
    }
    s.web!.confirmed = [...numbersOf(s).keys()].every(v => names[v])
    if (!this.ai || this.settings.notesWhen === 'off') delete s.web!.pending
    this.sessions.set(id, s)
    this.selected = id
    await this.db.putSession(s)
    this.changed()
    this.say(`已导入文字稿，共 ${lines.length} 句话`)
    if (s.web!.pending) void this.settle(id).catch(this.fail)
    return id
  }

  async takeTranscripts(files: File[], o: { context?: MeetingContext; title?: string } = {}, then?: (id: string) => void): Promise<File[]> {
    const rest: File[] = []
    for (const f of files) {
      const text = mayBeTranscript(f) && f.size < 30e6 ? await readWords(f).catch(() => '') : ''
      const id = text && await this.importTranscript(text, f, files.length > 1 ? { context: o.context } : o)
      if (id) then?.(id)
      else rest.push(f)
    }
    return rest
  }

  retranscribe(id: string, language = this.get(id)?.web?.language): Promise<void> {
    return this.run(id, async signal => {
      if (!this.get(id)?.lines.length) {
        this.mutate(id, s => ({ ...s, web: { ...s.web, language, gaps: undefined, pending: { step: 'text' } } }))
        return this.passes(id, signal)
      }
      const before = this.get(id)?.web?.language
      const speak = (x?: string) => this.mutate(id, s => ({ ...s, web: { ...s.web, language: x } }))
      speak(language)
      try { await this.transcribe(id, signal) } catch (e) { speak(before); throw !signal.aborted ? new Error(`重新转写没有完成，原来的文字没有改动。${(e as Error).message}`) : e }
      await this.passes(id, signal)
    }).then(() => this.settle(id))
  }

  private async passes(id: string, signal: AbortSignal): Promise<void> {
    if (this.step(id) === 'text') {
      const s = this.get(id)
      const fill = !s?.lines.length || !!s.web?.gaps?.length
      try { await (fill ? this.fillGaps(id, signal) : this.transcribe(id, signal)) } catch (e) {
        if (signal.aborted) { this.plan(id); throw e }
        if (this.asrServer) this.later()
        if (this.get(id)?.lines.length && this.get(id)?.web?.gaps?.length) throw new Error(`还有 ${gapText(this.get(id)?.web?.gaps)}没有转成文字：${(e as Error).message.replace(/。$/, '')}。录音已保留，${this.asrServer ? '稍后会自动补上' : '下次打开喵记会接着补'}。`)
        throw new Error(`${(e as Error).message.replace(/。$/, '')}。录音已保留，${this.asrServer ? '过一会儿会自动接着转写' : '下次打开喵记会接着转写'}，也可以点「重新转写」。`)
      }
    }
    if (this.settings.speakers !== 'off') await this.voicesPass(id, signal).finally(() => { if (!this.live) this.voice?.quit() })
  }

  async finish(id: string): Promise<void> {
    if (this.step(id) === 'review') return this.review(id)
    if (this.step(id) !== 'notes' && this.step(id) !== 'follow') await this.run(id, signal => this.passes(id, signal))
    await this.settle(id)
  }

  catchUpText(id: string): Promise<void> {
    this.retries = 0
    this.plan(id, { step: 'text' })
    return this.finish(id)
  }

  // 只转写还没有文字的几段，已有的文字、改过的字和名字都不动。转好一部分就存一部分，中途断了从那里接着来
  private async fillGaps(id: string, signal: AbortSignal): Promise<void> {
    const s = this.get(id)!
    const fresh = !s.lines.length
    const reader = new AudioReader(this.db, id)
    const put = (gaps: Gap[]) => (x: Session): Session => ({ ...x, web: { ...x.web, gaps: gaps.length ? gaps : undefined } })
    let gaps = s.web?.gaps ?? []
    if (!gaps.length) gaps = await Promise.all((await this.tracksOf(id)).map(async track => ({ track, from: 0, to: await this.db.chunks(id, track) * 5 })))
    if (!gaps.length) throw new Error('这场会议没有录音，不能转写')
    // 先转对方的，再转我的，才认得出麦克风里录进来的对方的声音
    gaps = [...gaps].sort((a, b) => (a.track === b.track ? a.from - b.from : a.track === 'remote' ? -1 : 1))
    const left: Gap[] = []
    for (const g of gaps) if (await this.audible(reader, g)) left.push(g)
    this.mutate(id, put(left))
    const refused: Gap[] = []
    const added = new Set<string>()
    if (left.length) await this.withAsr(async asr => {
      await this.loadFull(id, asr, signal)
      const all = left.reduce((n, g) => n + g.to - g.from, 0)
      let done = 0
      for (const [i, g] of left.entries()) {
        asr.onEvents = (_, events) => { for (const e of events) if (e.type === 'missed') refused.push({ track: g.track, from: e.from + g.from, to: e.to + g.from }) }
        const builder = new LineBuilder()
        let pieces: Piece[] = []
        let from = g.from
        let next = 0
        const take = (ws: TimedWord[]) => { pieces.push(...builder.push(ws.map(w => ({ ...w, start: w.start + g.from, end: w.end + g.from })))) }
        const keep = async (to: number) => {
          const rest = [...refused.filter(r => r.track !== g.track || r.from < to), ...(to < g.to ? [{ ...g, from: to }] : []), ...left.slice(i + 1)]
          for (const l of await this.insert(id, reader, { track: g.track, from, to }, pieces, put(rest))) { added.add(l.id); if (this.settings.translate && !fresh && !s.sourceFile) this.translate(id, l.id) }
          from = to
          pieces = []
        }
        await asr.fileOpen(this.phrases(s.web?.context), this.settings.boost, { hold: g.track === 'mic' && this.onlyMe(s), spoken: s.web?.language })
        for (let t = g.from; t < g.to; t += 5) {
          if (signal.aborted) throw new DOMException('已取消', 'AbortError')
          const end = Math.min(t + 5, g.to)
          take(await asr.filePush(await reader.slice(g.track, t, end)))
          this.job(id, 'transcribe', fresh || s.sourceFile ? '正在转写' : '正在补上漏掉的文字', (done += end - t) / all)
          if (pieces.length && !builder.pending.length && end >= next) { await keep(pieces.at(-1)!.end); next = end + SAVE }
        }
        take(await asr.fileFinish())
        pieces.push(...builder.flush())
        await keep(g.to)
      }
      asr.onEvents = undefined
    })
    await this.sift(id, reader, added)
    if (!this.get(id)?.lines.length) { if (refused.length) throw new Error('识别服务没能转写这段录音'); this.say('这段录音里没有听到说话声') }
    this.plan(id, { step: 'voices' })
    if (left.length && !this.asrServer) await new Promise(ok => setTimeout(ok, LET_GO))
  }

  // 分几次存时，开头几句还量不出自己平时多大声；都转完再把旁边人的话去一遍
  private async sift(id: string, reader: AudioReader, added: Set<string>): Promise<void> {
    const s = this.get(id)
    if (!s || !this.onlyMe(s)) return
    const words = await this.db.words(id)
    const mine = s.lines.filter(l => l.speaker === 'me' && added.has(l.id) && words[l.id]?.length)
    const loud = await this.loudness(reader, mine, words)
    const own = ownLevel([...loud.values()])
    const gone = new Set(mine.filter(l => aside(loud.get(l.id)!, own)).map(l => l.id))
    if (gone.size) this.mutate(id, x => ({ ...x, lines: x.lines.filter(l => !gone.has(l.id) || l.fixes?.some(f => f.user)) }))
  }

  private async audible(reader: AudioReader, g: Gap): Promise<boolean> {
    for (let t = g.from; t < g.to; t += 5) {
      const pcm = await reader.slice(g.track, t, Math.min(t + 5, g.to))
      for (let i = 0; i < pcm.length; i += 640) if (level(pcm.subarray(i, i + 640)) > SILENT) return true
    }
    return false
  }

  private async insert(id: string, reader: AudioReader, g: Gap, pieces: Piece[], done: (s: Session) => Session): Promise<Line[]> {
    const s = this.get(id)
    if (!s) return []
    const words = await this.db.words(id)
    const made = pieces.map(p => ({ line: this.lineOf(p, g.track, !!s.room), words: p.words }))
    for (const m of made) words[m.line.id] = m.words
    const heard = (l: Line) => ({ text: l.src, start: l.t, end: words[l.id]?.at(-1)?.end ?? l.t + 2 })
    const both = s.web?.tracks?.length === 2
    const gone = new Set<string>()
    if (both && this.settings.dedupe) {
      const fresh = made.map(m => m.line)
      const them = [...s.lines, ...fresh].filter(l => l.speaker === 'them').map(heard)
      const near = (l: Line) => l.t > g.from - 10 && l.t < g.to + 10 && !l.fixes?.some(f => f.user)
      for (const l of g.track === 'mic' ? fresh : s.lines.filter(x => x.speaker === 'me' && near(x))) if (isEcho(heard(l), them)) gone.add(l.id)
    }
    if (g.track === 'mic' && this.onlyMe(s)) {
      const mine = s.lines.filter(l => l.speaker === 'me' && words[l.id]?.length)
      const step = Math.ceil(mine.length / 80)
      const fresh = made.filter(m => !gone.has(m.line.id)).map(m => m.line)
      const loud = await this.loudness(reader, [...mine.filter((_, i) => i % step === 0), ...fresh], words)
      const own = ownLevel([...loud.values()])
      for (const l of fresh) if (aside(loud.get(l.id)!, own)) gone.add(l.id)
    }
    const kept = made.filter(m => !gone.has(m.line.id)).map(m => this.fixes.settle(m.line))
    for (const k of gone) delete words[k]
    await this.replace(id, x => done({ ...x, lines: [...x.lines.filter(l => !gone.has(l.id) && !kept.some(k => k.id === l.id)), ...kept].sort((a, b) => a.t - b.t) }), words)
    return kept
  }

  private async loudness(reader: AudioReader, lines: Line[], words: Words): Promise<Map<string, Said>> {
    return new Map(await Promise.all(lines.map(async l => [l.id, said(await reader.slice('mic', words[l.id][0].start, words[l.id].at(-1)!.end), words[l.id])] as const)))
  }

  private async loadFull(id: string, asr: AsrClient, signal: AbortSignal): Promise<void> {
    if (signal.aborted) throw new DOMException('已取消', 'AbortError')
    this.job(id, 'model', '准备识别模型')
    if (asr.server) signal.addEventListener('abort', () => asr.stop(), { once: true })
    if (!asr.server) await this.ensure([FULL], d => this.job(id, 'model', '下载识别模型', d), signal)
    await asr.load('full')
  }

  // 关掉识别程序后，浏览器要过一会儿才收回它的内存；不等就开下一个，两份会叠在一起
  private async transcribe(id: string, signal: AbortSignal): Promise<void> {
    await this.withAsr(asr => this.write(id, asr, signal))
    if (!this.asrServer) await new Promise(ok => setTimeout(ok, LET_GO))
  }

  private async write(id: string, asr: AsrClient, signal: AbortSignal): Promise<void> {
    const s = this.get(id)
    if (!s) return
    const tracks = await this.tracksOf(id)
    if (!tracks.length) throw new Error('这场会议没有录音，不能转写')
    const reader = new AudioReader(this.db, id)
    await this.loadFull(id, asr, signal)
    let gaps: Gap[] = []
    const phrases = this.phrases(s.web?.context)
    const words: Words = {}
    const made: { line: Line; track: Track }[] = []
    const n = Math.max(...await Promise.all(tracks.map(t => this.db.chunks(id, t))))
    for (const [k, track] of tracks.entries()) {
      const builder = new LineBuilder()
      asr.onEvents = (_, events) => { for (const e of events) if (e.type === 'missed') gaps = addGap(gaps, { track, from: e.from, to: e.to }) }
      const take = (pieces: Piece[]) => {
        for (const p of pieces) { const line = this.lineOf(p, track, !!s.room); words[line.id] = p.words; made.push({ line, track }) }
      }
      await asr.fileOpen(phrases, this.settings.boost, { hold: track === 'mic' && this.onlyMe(s), spoken: s.web?.language })
      for (let i = 0; i < n; i++) {
        if (signal.aborted) throw new DOMException('已取消', 'AbortError')
        const r = await asr.filePush(await reader.slice(track, i * 5, i * 5 + 5))
        take(builder.push(r))
        this.job(id, 'transcribe', '正在转写', (k + (i + 1) / n) / tracks.length)
      }
      take([...builder.push(await asr.fileFinish()), ...builder.flush()])
    }
    let lines = made
    if (tracks.includes('mic')) {
      const heard = (m: { line: Line }) => ({ text: m.line.src, start: m.line.t, end: words[m.line.id].at(-1)!.end })
      const remote = made.filter(m => m.track === 'remote').map(heard)
      const echoes = new Set(made.filter(m => m.track === 'mic' && isEcho(heard(m), remote)))
      const quiet = new Set<{ line: Line }>()
      if (this.onlyMe(s)) {
        const mine = made.filter(m => m.track === 'mic' && !echoes.has(m))
        const loud = await this.loudness(reader, mine.map(m => m.line), words)
        const own = ownLevel([...loud.values()])
        for (const m of mine) if (aside(loud.get(m.line.id)!, own)) quiet.add(m)
      }
      lines = made.filter(m => !quiet.has(m) && !(this.settings.dedupe && echoes.has(m)))
    }
    asr.onEvents = undefined
    if (!lines.length && gaps.length) throw new Error('识别服务没能转写这段录音')
    if (!lines.length) throw new Error('这段录音里没有听到说话声。')
    const settled = lines.map(m => this.fixes.settle(m.line)).sort((a, b) => a.t - b.t)
    await this.replace(id, x => ({ ...x, lines: settled, notes: undefined, voiceNames: undefined, voiceGuesses: undefined, voiceProfiles: undefined, importing: undefined, web: { ...x.web, gaps: gaps.length ? gaps : undefined, locks: undefined, merged: undefined, suggested: undefined, refined: undefined, done: undefined, checked: undefined, pending: { step: 'voices' } } }), words, {})
    this.stopTranslating(id)
    this.notesState.delete(id)
  }

  lineOf(p: Piece, track: Track, room: boolean): Line {
    const me = track === 'mic' && !room
    return { id: newId(), t: Math.round(p.start * 100) / 100, speaker: me ? 'me' : 'them', src: p.text, srcLang: p.words.find(w => w.lang)?.lang ?? languageOf(p.text), dstLang: 'zh-CN', via: room ? 'room' : undefined }
  }

  async tracksOf(id: string): Promise<Track[]> {
    const out: Track[] = []
    for (const t of ['remote', 'mic'] as const) if (await this.db.chunks(id, t)) out.push(t)
    return out
  }
  onlyMe(s: Session): boolean { return this.settings.onlyMe && !s.room && !!s.web?.tracks?.includes('remote') }
  trackOf(s: Session, l: Line): Track { return l.speaker === 'me' ? 'mic' : this.voiceTrack(s) }
  voiceTrack(s: Session): Track { return s.room ? 'mic' : 'remote' }

  regroup(id: string, count?: number): Promise<void> {
    this.mutate(id, s => ({ ...s, web: { ...s.web, context: { attendees: '', agenda: '', background: '', words: [], ...s.web?.context, speakers: count } } }))
    return this.run(id, signal => this.voicesPass(id, signal))
  }

  async voicesPass(id: string, signal: AbortSignal): Promise<void> {
    const s0 = this.get(id)
    if (!s0) return
    const words = await this.db.words(id)
    const said = speech(s0, words)
    if (!said.length || !(await this.db.chunks(id, this.voiceTrack(s0)))) return
    this.job(id, 'voices', '分辨是谁在说')
    const reader = new AudioReader(this.db, id)
    const voice = this.voiceClient()
    const total = said.reduce((t, w) => t + w.end - w.start, 0)
    const spans = windows(said, total > 2400 ? 1.2 : undefined)
    const starts = [...new Set(said.flatMap(w => { const k = Math.floor(w.start / STEP) * STEP; return [k - STEP, k] }))].filter(t => t >= 0).sort((a, b) => a - b)
    const turns = new Turns()
    for (const [i, start] of starts.entries()) {
      if (signal.aborted) throw new DOMException('已取消', 'AbortError')
      turns.add(start, await voice.turn(await reader.slice(this.voiceTrack(s0), start, start + SPAN)))
      this.job(id, 'voices', '分辨是谁在说', (i + 1) / (starts.length + spans.length))
    }
    const wins: Win[] = []
    for (const [i, [start, end]] of spans.entries()) {
      if (signal.aborted) throw new DOMException('已取消', 'AbortError')
      const v = await voice.embed(await reader.slice(this.voiceTrack(s0), start, end))
      if (v) wins.push({ start, end, v })
      if (i % 4 === 0) this.job(id, 'voices', '分辨是谁在说', (starts.length + i + 1) / (starts.length + spans.length))
    }
    if (!wins.length) return
    const d = assign(wins, await voice.group(clean(wins, turns), s0.web?.context?.speakers), turns)
    const s = this.get(id)
    if (!s) return
    const r = applyVoices(s, words, d)
    const settled = r.lines.map(l => (r.split.has(l.id) ? this.fixes.settle(l) : l))
    await this.replace(id, x => keepVoices(x, { ...x, lines: settled, web: { ...x.web, refined: true, confirmed: false } }), r.words, r.heard)
    this.matchVoices(id, r.heard)
    if (this.settings.translate) for (const l of r.lines) if (r.split.has(l.id)) this.translate(id, l.id)
  }

  matchVoices(id: string, voices: Centroids): void {
    if (!this.settings.memory || !this.profiles.length) return
    this.mutate(id, s => {
      const auto = { ...s.voiceProfiles }
      const suggested = { ...s.web?.suggested }
      const refused = new Set(s.web?.refused ?? [])
      for (const [v, c] of Object.entries(voices)) {
        if (c.seconds < 3 || s.voiceNames?.[v]) continue
        delete auto[v]
        delete suggested[v]
        const m = match(c.v, this.profiles.filter(p => !refused.has(`${v}:${p.id}`)))
        if (!m) continue
        const ref = { id: m.profile.id, name: m.profile.name, similarity: Math.round(m.similarity * 1000) / 1000 }
        const rival = Object.entries(auto).find(([o, r]) => o !== v && r.name === ref.name)
        if (m.kind === 'auto' && (!rival || rival[1].similarity < ref.similarity)) { if (rival) { suggested[rival[0]] = rival[1]; delete auto[rival[0]] } auto[v] = ref } else suggested[v] = ref
      }
      return { ...s, voiceProfiles: Object.keys(auto).length ? auto : undefined, web: { ...s.web, suggested: Object.keys(suggested).length ? suggested : undefined } }
    })
  }

  nameVoice(id: string, voice: number | 'me', name: string, quiet = false): void {
    const n = name.trim()
    const before = this.get(id)!
    this.mutate(id, s => { const voiceNames = { ...s.voiceNames }; if (n) voiceNames[voice] = n; else delete voiceNames[voice]; return { ...s, voiceNames: Object.keys(voiceNames).length ? voiceNames : undefined } })
    if (!quiet) this.renameNotes(id, before)
  }

  // 以前写的纪要里直接写着名字，没有记是哪个声音，只能按名字改
  private renameNotes(id: string, before: Session): boolean {
    const notes = before.notes
    if (!notes) return false
    const pairs = renamedIn(before, this.get(id)!)
    const next = mapNotes(notes, t => replacedAll(t, pairs))
    if (!pairs.size || noteTexts(next).join('\n') === noteTexts(notes).join('\n')) return false
    const swap = (t: string) => replacedAll(t, pairs)
    const linked = this.list.filter(s => s.id !== id && s.web?.follow?.items.some(i => i.sid === id))
    this.mutate(id, s => ({ ...s, notes: next, web: { ...s.web, done: s.web?.done?.map(swap), follow: s.web?.follow && { ...s.web.follow, items: s.web.follow.items.map(i => ({ ...i, note: i.note && swap(i.note), same: i.same && swap(i.same) })) } } }))
    for (const o of linked) this.mutate(o.id, s => ({ ...s, web: { ...s.web, follow: { ...s.web!.follow!, items: s.web!.follow!.items.map(i => (i.sid === id ? { ...i, text: swap(i.text), show: swap(i.show), owner: i.owner && swap(i.owner) } : i)) } } }))
    this.say(`纪要里的${[...pairs].map(([a, b]) => `「${a}」也改成了「${b}」`).join('，')}`, { undo: () => {
      this.mutate(id, s => ({ ...s, notes: { ...notes, voices: s.notes?.voices }, web: { ...s.web, done: before.web?.done, follow: before.web?.follow } }))
      for (const o of linked) this.mutate(o.id, s => ({ ...s, web: { ...s.web, follow: o.web?.follow } }))
    } })
    return true
  }

  refuseMatch(id: string, voice: number): void {
    this.mutate(id, s => {
      const ref = s.voiceProfiles?.[voice] ?? s.web?.suggested?.[voice]
      const voiceProfiles = { ...s.voiceProfiles }
      const suggested = { ...s.web?.suggested }
      delete voiceProfiles[voice]
      delete suggested[voice]
      return { ...s, voiceProfiles, web: { ...s.web, suggested, refused: [...(s.web?.refused ?? []), ...(ref ? [`${voice}:${ref.id}`] : [])] } }
    })
  }

  mergeVoice(id: string, from: number, into: number): void {
    if (from === into) return
    const before = this.get(id)!
    this.mutate(id, s => {
      const move = <T,>(m?: Record<string, T>) => { if (!m) return m; const o = { ...m }; if (o[from] !== undefined && o[into] === undefined) o[into] = o[from]; delete o[from]; return o }
      const locks = Object.fromEntries(Object.entries(s.web?.locks ?? {}).map(([k, v]) => [k, v === from ? into : v]))
      return keepVoices(s, { ...s, lines: s.lines.map(l => (l.voice === from ? { ...l, voice: into } : l)), voiceNames: move(s.voiceNames), voiceGuesses: move(s.voiceGuesses), voiceProfiles: move(s.voiceProfiles), web: { ...s.web, locks, merged: [...new Set([...(s.web?.merged ?? []).filter(v => v !== from), into])], suggested: move(s.web?.suggested) } })
    })
    void this.db.voices(id).then(v => {
      if (v[from] && v[into]) { const a = v[from]; const b = v[into]; v[into] = { v: Array.from(normalized(b.v.map((x, i) => x * b.seconds + a.v[i] * a.seconds))), seconds: a.seconds + b.seconds } } else if (v[from]) v[into] = v[from]
      delete v[from]
      return this.db.putVoices(id, v)
    })
    this.live?.merge(from, into)
    this.say('已合并为同一个人', { undo: () => this.mutate(id, s => ({ ...s, lines: s.lines.map(l => { const o = before.lines.find(x => x.id === l.id); return o ? { ...l, voice: o.voice } : l }), notes: s.notes && { ...s.notes, voices: before.notes?.voices }, voiceNames: before.voiceNames, voiceGuesses: before.voiceGuesses, voiceProfiles: before.voiceProfiles, web: { ...s.web, locks: before.web?.locks, merged: before.web?.merged, suggested: before.web?.suggested, follow: s.web?.follow && { ...s.web.follow, voices: before.web?.follow?.voices } } })) })
  }

  assign(id: string, lineId: string, to: number | 'new' | 'me'): void {
    this.mutate(id, s => {
      const voice = to === 'new' ? Math.max(-1, ...s.lines.map(l => l.voice ?? -1)) + 1 : to === 'me' ? undefined : to
      const locks = { ...s.web?.locks }
      if (voice === undefined) delete locks[lineId]
      else locks[lineId] = voice
      return keepVoices(s, { ...s, lines: s.lines.map(l => (l.id === lineId ? { ...l, speaker: to === 'me' ? 'me' as const : 'them' as const, voice } : l)), web: { ...s.web, locks } })
    })
  }

  async voicePrint(id: string, voice: number): Promise<{ v: number[]; seconds: number } | undefined> {
    const known = (await this.db.voices(id))[voice]
    if (known && known.seconds >= 3) return known
    const s = this.get(id)!
    const words = await this.db.words(id)
    const reader = new AudioReader(this.db, id)
    const spans = s.lines.filter(l => l.voice === voice && l.speaker === 'them').map(l => words[l.id]).filter(w => w?.length).map(w => [w[0].start, w.at(-1)!.end]).sort((a, b) => b[1] - b[0] - a[1] + a[0]).slice(0, 5)
    const sum = new Float32Array(256)
    let seconds = 0
    for (const [a, b] of spans) { const v = await this.voiceClient().embed(await reader.slice(this.voiceTrack(s), a, Math.min(b, a + 12))); if (v) { const w = Math.min(12, b - a); v.forEach((x, i) => { sum[i] += x * w }); seconds += w } }
    return seconds ? { v: Array.from(normalized(sum)), seconds } : undefined
  }

  async remember(id: string, voice: number, name: string): Promise<void> {
    const p = await this.voicePrint(id, voice)
    if (!p || p.seconds < 3) throw new Error('这个人说得太少，声音不够清楚，至少需要 3 秒')
    await this.saveProfile(name, p.v)
    this.nameVoice(id, voice, name)
  }

  async confirmVoices(id: string, answers: { voice: number; name: string; keep: boolean }[]): Promise<void> {
    const named = answers.map(a => ({ ...a, name: a.name.trim() })).filter(a => a.name)
    const failed: string[] = []
    const before = this.get(id)!
    for (const a of named.filter(a => a.keep)) {
      this.set({ memory: true })
      try { await this.remember(id, a.voice, a.name) } catch { failed.push(a.name) }
    }
    const first = new Map<string, number>()
    for (const a of named) this.nameVoice(id, a.voice, a.name, true)
    const fixed = this.renameNotes(id, before)
    for (const a of named) {
      const into = first.get(a.name)
      if (into === undefined) { first.set(a.name, a.voice) } else this.mergeVoice(id, a.voice, into)
    }
    this.mutate(id, s => ({ ...s, web: { ...s.web, confirmed: true } }))
    if (!fixed || failed.length) this.say(failed.length ? `名字已保存。${failed.join('、')}说得太少，声音没有存下来` : '说话人已确认')
  }

  async saveProfile(name: string, v: ArrayLike<number>, into?: string): Promise<void> {
    const old = this.profiles.find(p => (into ? p.id === into : p.name === name.trim()))
    const p = old ? { ...blend(old, v), lastSeenAt: iso(new Date()) } : create(name, v)
    await this.db.putProfile(p)
    this.profiles = [...this.profiles.filter(x => x.id !== p.id), p]
    this.share()
    this.say(old ? `已给「${p.name}」补充一段声音` : `已记住「${p.name}」的声音，只存在这个浏览器里`)
  }
  async editProfile(id: string, change: Partial<Profile>): Promise<void> {
    const p = this.profiles.find(x => x.id === id)
    if (!p) return
    const next = { ...p, ...change, updatedAt: iso(new Date()) }
    await this.db.putProfile(next)
    this.profiles = this.profiles.map(x => (x.id === id ? next : x))
    this.share()
    this.changed()
  }
  async dropProfiles(ids?: string[]): Promise<void> {
    await this.db.dropProfiles(ids)
    const gone = new Set(ids ?? this.profiles.map(p => p.id))
    this.profiles = this.profiles.filter(p => !gone.has(p.id))
    const clean = <T extends { id: string }>(m?: Record<string, T>) => { if (!m) return m; const o = Object.fromEntries(Object.entries(m).filter(([, r]) => !gone.has(r.id))); return Object.keys(o).length ? o : undefined }
    for (const s of this.sessions.values()) if (Object.values({ ...s.voiceProfiles, ...s.web?.suggested }).some(r => gone.has(r.id))) this.mutate(s.id, x => ({ ...x, voiceProfiles: clean(x.voiceProfiles), web: { ...x.web, suggested: clean(x.web?.suggested) } }))
    this.share()
    this.changed()
  }

  get ai(): boolean { return configured(this.settings.ai) }

  ask(s: Session, id?: string): Ask {
    const c = s.web?.context
    const lines = [recordName(s) && s.renamed ? `Meeting: ${s.title}` : '', c?.attendees ? `People invited (use these spellings; do not assume any of them spoke): ${c.attendees}` : '', c?.agenda ? `Agenda (what was planned, not what was said): ${c.agenda}` : '', c?.background ? `Background (context only, not part of the meeting): ${c.background.slice(0, 4000)}` : '']
    const words = [...(c?.words ?? []), ...this.vocabulary.promptLines()].slice(0, 200)
    if (words.length) lines.push(`The user's word list (spellings to use): ${words.join('; ')}`)
    const template = templateOf(id ?? s.notes?.template ?? this.settings.template, this.settings.templates)
    const left = template.layout?.parts.some(p => LAST.test(p.title + p.guide)) ? this.leftBefore(s) : []
    if (left.length) lines.push(`Left open at the previous meeting (context for the part on earlier matters; write only what this transcript says about them): ${left.slice(0, 20).map(i => i.show).join('; ')}`)
    return { template, language: englishName(this.settings.notesLanguage), extra: this.settings.notesExtra, context: lines.filter(Boolean).join('\n') }
  }

  private noting = new Map<string, Promise<void>>()
  lastNotes = 0
  failures = 0

  makeNotes(id: string, mode: Mode, template?: string): Promise<void> {
    const running = this.noting.get(id)
    if (running) return mode === 'live' ? running : running.then(() => this.makeNotes(id, mode, template))
    const s = this.get(id)
    if (!s?.lines.length) return Promise.resolve()
    if (!this.ai) { if (mode !== 'live') this.notesState.set(id, { state: 'failed', message: '还没有设置 AI 接口，设置好后可以生成纪要。', kind: 'config' }); this.changed(); return Promise.resolve() }
    this.notesState.set(id, { state: 'updating' })
    this.changed()
    const p = navigator.locks.request(`cicada-notes-${id}`, async () => {
      const ask = this.ask(s, template)
      const old = s.notes
      if (mode === 'final') { this.plan(id, { step: 'notes', template: ask.template.id }); void this.saveNow(id) }
      const onDraft = (draft: Notes) => { this.notesState.set(id, { state: 'updating', draft }); this.changed() }
      try {
        const base = mode === 'live' ? s : { ...s, notes: s.notes ?? emptyNotes() }
        const n = await writeNotes((system, user, o) => chat(this.settings.ai, system, user, { ...o, model: this.settings.ai.notesModel }), base, ask, mode, { onDraft })
        if (!n) throw new AiError('reply', 'AI 的回答不能用，已保留原来的纪要。')
        const now = this.get(id)?.notes
        if (now !== old && (mode === 'live' || now?.edited)) { this.notesState.delete(id); if (mode === 'final') this.plan(id); return }
        this.mutate(id, x => ({ ...x, notes: keepVoices({ ...s, notes: n }, { ...x, notes: n }).notes, web: { ...x.web, done: carry(x.web?.done, tickable(n)), pending: mode !== 'final' ? x.web?.pending : prior(this.list, x) ? { step: 'follow' } : undefined } }))
        void this.saveNow(id)
        this.notesState.delete(id)
        this.failures = 0
        this.retries = 0
        if (mode === 'final') { this.changed(); await this.catchUp(id) }
      } catch (e) {
        log.bad(e, '写纪要')
        this.failures++
        const wait = mode === 'final' && away(e)
        this.notesState.set(id, { state: 'failed', message: (e as Error).message.replace(/([^。])$/, wait ? '$1。' : '$1') + (wait ? '恢复后会自动接着写。' : ''), kind: e instanceof AiError ? e.kind : undefined })
        if (wait) this.later()
        if (mode === 'final' && (!(e instanceof AiError) || (e.kind === 'reply' && !e.status))) this.plan(id)
      }
    }).finally(() => { this.noting.delete(id); this.lastNotes = Date.now(); this.changed() })
    this.noting.set(id, p)
    return p
  }

  mark(sid: string, text: string, on: boolean): void {
    for (const s of marked(this.list, sid, text, on)) { this.mutate(s.id, () => s); void this.saveNow(s.id) }
  }

  priorOf(s: Session): Session | undefined { return prior(this.list, s) }

  leftBefore(s: Session): Left[] { const p = this.priorOf(s); return p ? leftOf(p) : [] }

  async follow(id: string, after: string): Promise<void> {
    for (const i of this.get(id)?.web?.follow?.items ?? []) if (i.state === 'done' && i.t !== undefined) this.mark(i.sid, i.text, false)
    this.mutate(id, s => ({ ...s, web: { ...s.web, follow: undefined, context: { attendees: '', agenda: '', background: '', words: [], ...s.web?.context, after } } }))
    await this.saveNow(id)
    await navigator.locks.request(`cicada-notes-${id}`, () => this.catchUp(id))
  }

  catching = new Set<string>()
  private async catchUp(id: string): Promise<void> {
    const s = this.get(id)
    const from = s && this.priorOf(s)
    const wanted = (now?: Session) => now && from && this.priorOf(now)?.id === from.id
    if (!s || !from || !this.ai || !s.lines.length) { if (this.step(id) === 'follow') this.plan(id); return }
    const rest = s.web?.pending?.step === 'review' ? s.web.pending : undefined
    if (!rest) this.plan(id, { step: 'follow' })
    this.catching.add(id)
    this.changed()
    try {
      const follow = await followed((system, user, o) => chat(this.settings.ai, system, user, { ...o, model: this.settings.ai.notesModel }), s, from, englishName(this.settings.notesLanguage))
      if (!wanted(this.get(id))) return
      this.mutate(id, x => ({ ...x, web: { ...x.web, follow: follow.items.length ? follow : undefined } }))
      for (const i of follow.items) if (i.state === 'done') this.mark(i.sid, i.text, true)
      this.plan(id, rest)
    } catch (e) {
      if (away(e)) { log.bad(e, '核对上次的事'); this.later() }
      else { this.plan(id, rest); this.say(`没能核对「${displayTitle(from)}」留下的事：${(e as Error).message}`, { bad: true }) }
    } finally { this.catching.delete(id); await this.saveNow(id); this.changed() }
  }

  private answers = new Map<string, AbortController>()

  async question(scope: string, q: string, all: boolean): Promise<void> {
    const text = q.trim()
    if (!text || !this.ai) return
    const before = this.questions.get(scope) ?? []
    const mine: Question = { id: newId(), q: text, all, text: '', refs: [], state: 'asking' }
    const put = (change: Partial<Question>) => { this.questions.set(scope, (this.questions.get(scope) ?? []).map(x => (x.id === mine.id ? { ...x, ...change } : x))); this.changed() }
    this.questions.set(scope, [...before, mine])
    this.changed()
    const stop = new AbortController()
    this.answers.set(mine.id, stop)
    const past = before.filter(x => x.state === 'done' && x.all === all).map((x): Past => ({ q: x.q, answer: x.text }))
    try {
      const list = all ? this.list : this.list.filter(s => s.id === scope)
      const r = await answer((system, user, o) => chat(this.settings.ai, system, user, o), list, text, { past, signal: stop.signal, onText: (t, refs) => put({ text: t, refs }) })
      put({ ...r, state: 'done' })
    } catch (e) {
      if (stop.signal.aborted) this.dropQuestion(scope, mine.id)
      else { log.bad(e, '提问'); put({ state: 'failed', message: (e as Error).message }) }
    } finally { this.answers.delete(mine.id) }
  }

  dropQuestion(scope: string, id: string): void {
    this.answers.get(id)?.abort()
    this.questions.set(scope, (this.questions.get(scope) ?? []).filter(x => x.id !== id))
    this.changed()
  }

  tickNotes(id: string): void {
    const s = this.get(id)
    if (!s || this.settings.notesWhen !== 'live' || !this.ai || this.noting.has(id)) return
    const n = s.notes
    if (s.lines.length <= (n?.covered ?? 0)) return
    const since = (Date.now() - this.lastNotes) / 1000
    const due = this.failures ? since >= INTERVAL * 2 ** Math.min(this.failures - 1, 3) : notesEmpty(n) ? s.lines.length >= 3 || since > 20 : since >= INTERVAL
    if (due) void this.makeNotes(id, 'live')
  }

  async guessNames(id: string): Promise<void> {
    const s = this.get(id)
    const content = s && namingContent(s)
    if (!content || !this.ai) return
    try {
      const guesses = readNaming(await chat(this.settings.ai, content, NAMING, { json: true, maxTokens: 1500, timeout: 90 }), s)
      if (Object.keys(guesses).length) this.mutate(id, x => ({ ...x, voiceGuesses: { ...x.voiceGuesses, ...guesses } }))
    } catch (e) { log.bad(e, '猜说话人名字') }
  }

  async settle(id: string): Promise<void> {
    const { step, template } = this.get(id)?.web?.pending ?? {}
    if (!step || step === 'text') { await this.saveNow(id); return }
    const s = this.get(id)!
    if (step === 'follow') await navigator.locks.request(`cicada-notes-${id}`, () => this.catchUp(id))
    else if (this.ai && s.lines.length && !s.notes?.edited && (this.settings.notesWhen !== 'off' || step === 'notes')) {
      this.plan(id, { step: 'notes', template })
      await this.saveNow(id)
      if (labels(s).any) await this.guessNames(id)
      await this.makeNotes(id, 'final', template)
    } else this.plan(id)
    if (!this.step(id) && this.asrServer && s.hasAudio && s.lines.length) this.plan(id, { step: 'review' })
    await this.saveNow(id)
    this.keepFiles(id)
    if (this.step(id) === 'review') await this.review(id)
  }

  private get busy(): boolean { return !!this.live || this.jobs.size > 1 }

  private review(id: string): Promise<void> {
    if (this.busy || this.jobs.size) { this.later(); return Promise.resolve() }
    if (!this.get(id)?.lines.some(l => !foreign(l.srcLang))) { this.plan(id); return this.saveNow(id) }
    return this.run(id, async signal => {
      const ear = this.draftClient()
      const stop = () => ear.stop()
      signal.addEventListener('abort', stop, { once: true })
      try {
        this.job(id, 'review', '正在对照录音复查文字')
        await this.ensure([FULL], undefined, signal)
        await ear.ready
        await ear.load('full')
        await this.withAsr(main => this.listenAgain(id, main, ear, signal))
      } catch (e) {
        if (signal.aborted) this.plan(id)
        else { log.bad(e, '复查'); this.later() }
      } finally { stop(); signal.removeEventListener('abort', stop); await this.saveNow(id) }
    })
  }

  private async listenAgain(id: string, main: AsrClient, ear: AsrClient, signal: AbortSignal): Promise<void> {
    const s = this.get(id)
    if (!s) return
    const words = await this.db.words(id)
    const reader = new AudioReader(this.db, id)
    const phrases = this.phrases(s.web?.context)
    const hear = async (asr: AsrClient, pcm: Float32Array<ArrayBuffer>) => {
      // 复查本来就要听两次互相印证，每次只听一遍
      await asr.fileOpen(phrases, this.settings.boost, { once: true })
      return wordsText([...await asr.filePush(pcm), ...await asr.fileFinish()])
    }
    await main.load('full')
    const after = s.web?.pending?.after ?? -1
    for (const [i, { id: line, t }] of s.lines.entries()) {
      if (t <= after || !words[line]?.length) continue
      if (signal.aborted || this.busy) break
      const l = this.get(id)?.lines.find(x => x.id === line)
      if (l && !foreign(l.srcLang)) {
        const track: Track = l.speaker === 'me' ? 'mic' : this.voiceTrack(s)
        const cut = () => reader.slice(track, words[line][0].start - EDGE, words[line].at(-1)!.end + EDGE)
        const doubts = worth(l, await hear(ear, await cut()), phrases)
        const again = doubts.length ? await hear(main, slower(await cut())) : ''
        const sure = doubts.length ? [...agreed(doubts, l.src, again), ...unsure(doubts, l.src, again)] : []
        const now = this.get(id)?.lines
        if (sure.length && now) this.rewrite(id, now.map(x => (x.id === line && x.src === l.src && x.fixes === l.fixes ? reviewed(x, sure) : x)))
      }
      this.plan(id, { step: 'review', after: t })
      this.job(id, 'review', '正在对照录音复查文字', (i + 1) / s.lines.length)
    }
    if (signal.aborted) return
    if (this.busy) { this.later(); return }
    this.plan(id)
    const end = this.get(id)!
    if (end.notes && !end.notes.edited) this.mutate(id, x => ({ ...x, notes: reviewNotes(x.notes!, x.lines) }))
    const n = reviewCount(end.lines)
    if (n) this.say(`对照录音复查完「${displayTitle(end)}」，改了 ${n} 处听错的字`)
  }

  private asking = 0
  private browsing = 0
  private waiting: Translating[] = []
  translateProblem?: string
  private paused = 0
  private toldDownload = false

  get canInterpret(): boolean { return !!this.ai && !!this.asrServer && !!SITE.tts.baseUrl && platform() !== 'mobile' }
  get canTranslate(): boolean { return this.ai || localTranslation }

  async setTranslate(on: boolean): Promise<void> {
    if (!on) { this.set({ translate: false }); return }
    this.translateProblem = undefined
    this.toldDownload = false
    if (await this.prepareTranslation()) this.set({ translate: true })
  }

  private async prepareTranslation(): Promise<boolean> {
    if (this.ai) { void this.warmTranslation().catch(() => {}); return true }
    try { await this.warmTranslation(); return true } catch (e) { this.fail(e); return false }
  }

  // 浏览器每次点击只放行一个方向的组件，另一个方向等下一次点击再准备
  private async warmTranslation(): Promise<boolean> {
    if (!localTranslation) return true
    // 已经下载过的组件也会报告下载进度，所以按等了多久来判断是不是真的在下载
    const get = (from: string, to: string) => {
      const slow = setTimeout(() => {
        if (this.toldDownload) return
        this.toldDownload = true
        this.say(`正在下载翻译组件，可能要几分钟，只需要下载一次。${this.ai ? '下载好之前先由 AI 翻译' : '下载好后自动开始翻译'}`)
      }, 2000)
      return translator(from, to).finally(() => clearTimeout(slow))
    }
    const [first, ...rest] = this.directions().filter(([from, to]) => !translatorReady(from, to))
    if (!first) return true
    await get(first[0], first[1])
    for (const [from, to] of rest) if (!await get(from, to).then(() => true, () => false)) return false
    return true
  }

  private directions(): [string, string][] {
    const s = this.live?.session ?? this.current
    const { target } = this.settings
    const other = s ? abroad(s.web?.language, s.lines) : abroad(this.spoken)
    if (target !== 'auto' && !target.startsWith('zh')) return [['zh', target], ...(other === target ? [] : [[other, target] as [string, string]])]
    return target === 'auto' ? [['zh', other], [other, 'zh']] : [[other, 'zh']]
  }

  private warmOnClick(): void {
    if (!localTranslation) return
    const warm = () => {
      if (!this.settings.translate || this.directions().every(([from, to]) => translatorReady(from, to))) return
      this.warmTranslation().catch(() => {})
    }
    // 准备组件会用掉这次点击的许可，共享屏幕、选文件也要用它，所以晚一秒，让它们先用
    const later = () => { setTimeout(warm, 1000) }
    addEventListener('click', later, true)
    warm()
  }

  translate(id: string, line: string, whole = false): void {
    if (!this.canTranslate) return
    const s = this.get(id)
    const ai = this.ai && (whole || (this.live?.id !== id && !!s?.lines.some(l => l.dst && !l.rough)))
    const same = this.waiting.find(j => j.id === id && j.line === line)
    if (same) { same.ai ||= ai; same.whole ||= whole } else this.waiting.push({ id, line, ai, whole, tries: 0, blank: 0 })
    this.pump()
  }

  async translateAll(id: string): Promise<void> {
    if (!(await this.prepareTranslation())) return
    const s = this.get(id)
    if (!s) return
    const todo = s.lines.filter(l => (!l.dst || (this.ai && l.rough)) && !sameLanguage(l.srcLang, targetFor(this.settings, l.srcLang, s)))
    if (!todo.length) { this.say('没有需要翻译的句子'); return }
    this.paused = 0
    for (const l of todo) this.translate(id, l.id, true)
    this.changed()
  }

  stopTranslating(id: string): void { this.waiting = this.waiting.filter(j => j.id !== id); this.changed() }

  translatingAll(id: string): number { return this.waiting.filter(j => j.id === id && j.whole).length }

  get translatingCount(): number { return this.waiting.length + this.asking + this.browsing }

  private inBrowser(j: Translating): boolean {
    if (!this.ai) return true
    const s = this.get(j.id)
    const l = s?.lines.find(x => x.id === j.line)
    return !j.ai && !!l && translatorReady(l.srcLang, targetFor(this.settings, l.srcLang, s))
  }

  private pump(): void {
    const here = this.waiting.filter(j => this.inBrowser(j))
    if (here.length) this.waiting = this.waiting.filter(j => !here.includes(j))
    for (const j of here) { this.browsing++; void this.translateInBrowser(j).finally(() => { this.browsing--; this.translated() }) }
    if (Date.now() < this.paused) { setTimeout(() => this.pump(), 5000); return }
    while (this.asking < 3 && this.waiting.length) {
      const job = this.waiting.shift()!
      this.asking++
      void this.translateByAi(job).finally(() => { this.asking--; this.translated() })
    }
  }

  private translated(): void {
    this.changed()
    this.pump()
  }

  private pairs(s: Session): Pair[] {
    const own = (s.web?.context?.words ?? []).map(word => ({ word, english: this.englishOf({ word, english: this.vocabulary.find(word)?.english }) }))
    return [...own, ...this.vocabulary.terms.filter(active).map(t => ({ word: t.word, english: this.englishOf(t) }))]
  }

  private async translateInBrowser(job: Translating): Promise<void> {
    const s = this.get(job.id)
    const l = s?.lines.find(x => x.id === job.line)
    if (!s || !l) return
    const target = targetFor(this.settings, l.srcLang, s)
    const text = shown(l)
    if (sameLanguage(l.srcLang, target)) return
    try {
      const dst = (await keepingWords(text, this.pairs(s), target, x => translateHere(x, l.srcLang, target))).trim()
      this.translateProblem = undefined
      this.updateLine(job.id, job.line, x => (shown(x) === text && dst ? { ...x, dst, dstLang: target, rough: true } : x))
    } catch (e) {
      if (this.ai) { this.waiting.push({ ...job, ai: true }); return }
      this.waiting = []
      log.bad(e, '翻译')
      this.translateProblem = (e as Error).message
    }
  }

  private async translateByAi(job: Translating): Promise<void> {
    const s = this.get(job.id)
    const i = s ? s.lines.findIndex(l => l.id === job.line) : -1
    if (!s || i < 0) return
    const l = s.lines[i]
    const target = targetFor(this.settings, l.srcLang, s)
    const text = shown(l)
    if (sameLanguage(l.srcLang, target)) return
    const who = labels(s)
    const near = (a: number, b: number) => s.lines.slice(Math.max(0, a), b).map(x => `${who.name(x)}: ${shown(x)}`)
    try {
      const reply = await chat(this.settings.ai, fixingPrompt(text, l.srcLang, target, {
        topic: s.renamed ? s.title : s.notes?.title, words: job.blank ? [] : [...(s.web?.context?.words ?? []).slice(0, 30), ...related(text, this.vocabulary.promptLines())], terms: [...new Set(keptWords(text, this.pairs(s), target).filter(k => k.word !== k.to).map(k => `${k.word} = ${k.to}`))], recent: near(i - 4, i), following: near(i + 1, i + 2), summary: s.notes?.summary,
      }, (s.notes?.terms ?? []).map(t => t.name), this.settings.translateExtra), FIXING_INSTRUCTION, { json: true, maxTokens: 1200, timeout: 60 })
      const r = readTranslation(reply, text, target)
      if (!r.translation && job.blank < 2) { this.waiting.unshift({ ...job, blank: job.blank + 1 }); return }
      this.translateProblem = undefined
      this.updateLine(job.id, job.line, x => {
        const fixed = r.edits.length ? this.fixes.heard(x, r.edits) : x
        return shown(x) === text && r.translation ? { ...fixed, dst: r.translation, dstLang: target, rough: undefined } : fixed
      })
    } catch (e) {
      const kind = e instanceof AiError ? e.kind : 'reply'
      log.bad(e, '翻译')
      this.translateProblem = (e as Error).message
      if (kind === 'key' || kind === 'config' || kind === 'cors' || kind === 'model') { this.waiting = []; return }
      if (job.tries < (kind === 'unreachable' ? 60 : 2)) { this.waiting.unshift({ ...job, tries: job.tries + 1 }); this.paused = Date.now() + 5000 }
    }
  }

  async interpret(id: string, ids: string[], way: Way): Promise<string | undefined> {
    const s = this.get(id)
    const lines = s?.lines.filter(l => ids.includes(l.id)) ?? []
    if (!s || !lines.length) return undefined
    const texts = lines.map(shown)
    const target = way === 'out' ? 'en' : 'zh-CN'
    const terms = [...new Set(keptWords(texts.join('\n'), this.pairs(s), target).filter(k => k.word !== k.to).map(k => `${k.word} = ${k.to}`))]
    const i = s.lines.indexOf(lines[0])
    const reply = await chat(this.settings.ai, interpretPrompt(way, s.lines.slice(Math.max(0, i - 3), i), terms, lines.length), numbered(texts), { maxTokens: 800, timeout: 20 })
    const said = spokenLines(reply, lines.length)
    lines.forEach((l, k) => { if (said[k]) this.updateLine(id, l.id, x => (shown(x) === texts[k] ? { ...x, dst: said[k], dstLang: target, rough: undefined } : x)) })
    return said.filter(Boolean).join(' ')
  }

  private rewrite(id: string, lines: Line[], notes?: Notes, done?: string[]): void {
    const before = new Map(this.get(id)?.lines.map(l => [l.id, shown(l)]))
    const again = lines.filter(l => before.get(l.id) !== shown(l))
    this.setLines(id, lines.map(l => (l.dst && again.includes(l) ? { ...l, dst: undefined, rough: undefined } : l)))
    if (notes) this.mutate(id, s => ({ ...s, notes, web: { ...s.web, done } }))
    if (this.settings.translate) for (const l of again) this.translate(id, l.id)
  }

  applyFixes(id: string, r: { lines: Line[]; say?: string }): void {
    this.rewrite(id, r.lines)
    this.say(r.say ?? '', { undo: () => this.undoFix(id) })
  }

  check(id: string, c: Check, to?: string): (() => void) | undefined {
    const s = this.get(id)
    const l = s?.lines.find(x => x.id === c.line)
    if (!s || !l) return
    if (c.fix && (to === undefined || c.other.includes(to))) {
      const r = this.fixes.settleCheck(s, c.fix, to)
      this.rewrite(id, r.lines, r.notes, s.web?.done)
      return () => this.undoFix(id)
    }
    if (to === undefined) {
      this.updateLine(id, l.id, x => confirmed(x, c))
      return () => this.updateLine(id, l.id, x => ({ ...x, sure: l.sure }))
    }
    const text = shown(l)
    const edited = text.slice(0, c.start) + to + text.slice(c.end)
    const picks = this.fixes.swaps(s, l.id, edited).flatMap(w => spotsOf(s, w, { words: this.fixes.words(), text: x => (x.id === l.id ? edited : shown(x)) }).filter(x => x.on || (x.kind === 'notes' && !s.lines.some(o => o.id !== l.id && shown(o).includes(w.from)))).map(x => ({ sid: id, line: x.line, where: x.kind === 'notes' ? 'notes' as const : undefined, from: x.wrong, to: w.to })))
    const r = this.fixes.correct([s], { edit: { sid: id, id: l.id, text: edited }, picks, learn: [] }).changes.get(id)
    if (!r) return
    this.rewrite(id, r.lines, r.notes, r.done)
    return () => this.undoFix(id)
  }

  correct(id: string, o: Parameters<Fixes['correct']>[1]): void {
    const s = this.get(id)
    if (!s) return
    const r = this.fixes.correct([s, ...this.list.filter(x => x.id !== id && x.id !== this.live?.id)], o)
    for (const [sid, c] of r.changes) this.rewrite(sid, c.lines, c.notes, c.done)
    if (r.say) this.say(r.say, r.changes.size ? { undo: () => this.undoFix([...r.changes.keys()][0]) } : {})
  }

  undoFix(id: string): void {
    for (const u of this.fixes.undo(id)) {
      const s = this.get(u.sid)
      if (!s) continue
      const back = u.notes && s.notes === u.notes[1] ? u.notes[0] : undefined
      this.rewrite(u.sid, s.lines.map(l => (u.fixes.has(l.id) ? { ...l, fixes: u.fixes.get(l.id) } : l)), back, u.done)
    }
    this.toast = undefined
    this.changed()
  }

  async importSessions(files: File[]): Promise<number> {
    const groups = new Map<string, { json?: File; audio?: File }>()
    for (const f of files) {
      const dir = (f.webkitRelativePath || f.name).split('/').slice(0, -1).join('/')
      const g = groups.get(dir) ?? {}
      if (/\.json$/i.test(f.name)) {
        if (!g.json) g.json = f
        else if (f.name === 'session.json') { groups.set(`${dir}/${g.json.name}`, { json: g.json }); g.json = f } else groups.set(`${dir}/${f.name}`, { json: f })
      } else if (/^(system|audio|recording)\.(m4a|wav|ogg|mp3|webm)$/i.test(f.name)) g.audio = f
      groups.set(dir, g)
    }
    let n = 0
    for (const { json, audio } of groups.values()) {
      if (!json) continue
      const o = parseObject(await json.text())
      if (!o || !Array.isArray(o.lines) || !o.startedAt) continue
      let s = readSession(o)
      if (!s.id) s = { ...s, id: sessionId(new Date(s.startedAt)) }
      const { api_key: _, apiKey: __, ...rest } = s as Session & Record<string, unknown>
      s = rest as Session
      if (this.sessions.has(s.id)) { if (JSON.stringify(this.sessions.get(s.id)!.lines) === JSON.stringify(s.lines)) continue; s = { ...s, id: `${s.id}-${newId().slice(0, 4)}` } }
      s = { ...s, importing: undefined, hasAudio: false, endedAt: s.endedAt ?? iso(new Date(Date.parse(s.startedAt) + (s.lines.at(-1)?.t ?? 0) * 1000)), web: { ...obj(s.web), tracks: ['remote'] } }
      if (audio) {
        const rec = new Recorder(this.db, s.id, 'remote', this.fail)
        try { await decode(audio, async pcm => { rec.push(pcm); await rec.settled() }); await rec.finish(); s.hasAudio = true } catch (e) { this.fail(e) }
      }
      this.sessions.set(s.id, s)
      await this.db.putSession(s)
      this.selected = s.id
      n++
    }
    this.suggest()
    this.changed()
    return n
  }

  about(): About {
    const { ai, asrApi, preset: _, ...rest } = this.settings
    return { settings: { ...rest, micId: '', ai: { ...ai, key: '' }, asrApi: { ...asrApi, key: '' } }, vocabulary: this.vocabulary.terms, profiles: this.profiles }
  }

  async backUp(write: (parts: BlobPart[]) => Promise<void> | void, audio: boolean, onDone: (done: number) => void): Promise<number> {
    for (const id of [...this.saves.keys()]) await this.saveNow(id)
    return writeBackup(this.db, this.about(), this.list.filter(s => s.endedAt && s.id !== this.live?.id), write, audio, onDone)
  }

  async restoreBackup(files: File[], onDone: (done: number) => void = () => {}): Promise<string> {
    const added = new Set<string>()
    const list = await inOrder(files.filter(f => /\.miuji$/i.test(f.name)))
    if (!list.length) throw new Error('这里没有喵记的备份文件。')
    for (const [i, file] of list.entries()) try { await this.restoreOne(file, added, done => onDone((i + done) / list.length)) } catch (e) { throw list.length > 1 ? new Error(`「${file.name}」没有恢复成功：${(e as Error).message}`) : e }
    this.suggest()
    this.changed()
    return added.size ? `恢复了 ${added.size} 场会议，词库、模板和声纹也已补上` : '备份里的会议这里都有了，词库、模板和声纹已补上'
  }

  private async restoreOne(file: File, added: Set<string>, onDone: (done: number) => void): Promise<void> {
    await readBackup(this.db, file, {
      session: id => this.get(id),
      add: s => { added.add(s.id); this.sessions.set(s.id, s); this.changed() },
      about: async a => {
        const saved = a.settings as Partial<Settings>
        const now = this.settings
        const key = (k: 'ai' | 'asrApi') => ({ ...now[k], ...saved[k], key: saved[k]?.baseUrl === now[k].baseUrl ? now[k].key : '' })
        const templates = [...now.templates, ...(saved.templates ?? []).filter(t => !now.templates.some(x => x.id === t.id))]
        this.set({ ...restore({ ...now, ...saved, ai: key('ai'), asrApi: key('asrApi'), preset: undefined, micId: now.micId }), templates, skippedWords: [...new Set([...now.skippedWords, ...(saved.skippedWords ?? [])])] })
        this.vocabulary.merge(readTerms(a.vocabulary))
        for (const p of readProfiles(a.profiles)) if (!this.profiles.some(x => x.id === p.id)) await this.db.putProfile(p)
        this.profiles = await this.db.profiles()
        this.share()
      },
    }, onDone)
  }

  async importWords(file: File): Promise<void> {
    const terms = parseFile(file.name, await file.text())
    if (!terms.length) throw new Error('这个文件里没有读到词')
    const r = this.addWords(readTerms(terms))
    this.say(`新增 ${r.added} 个词，更新 ${r.updated} 个`)
  }

  async audioUrl(id: string): Promise<string | undefined> {
    const s = this.get(id)
    const words = s && this.onlyMe(s) ? await this.db.words(id) : undefined
    const mine = words && s!.lines.flatMap((l): Span[] => (l.speaker === 'me' && words[l.id]?.length ? [[words[l.id][0].start, words[l.id].at(-1)!.end]] : []))
    const b = await wav(this.db, id, await this.tracksOf(id), true, mine)
    return b && URL.createObjectURL(b)
  }
  async audioFile(id: string, tracks?: Track[]): Promise<Blob | undefined> { return wav(this.db, id, tracks ?? await this.tracksOf(id)) }
}

export const app = new App()
export function useApp(): App { useSyncExternalStore(app.subscribe, app.snapshot); return app }
