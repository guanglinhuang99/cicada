import type { AsrEvent, Word } from './types.ts'
import { byLanguage, foreign, languageOf, AUTO } from '../core/languages.ts'
import { near } from '../core/correction.ts'
import { wavHeader } from '../core/export.ts'
import { plain, type Hotwords } from './hotwords.ts'
import { BRISK, SENTENCE, TURNS, type Speech, type Vad } from './vad.ts'
import { polish } from './words.ts'

const RATE = 16000
const FRAME = 320
const FRESH = 1.5
const TRIES = 3
// 转写录音时服务短暂断开，隔几次再试，共约 50 秒；还不行就先停下，已转的留着
const PATIENCE = [1, 1, 2, 4, 8, 8]
const CLOSING = 15000
const PROBE = 10000
const KEEP = 600
const MOST = 200
const ALIKE = 0.75
const UNITS = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]|[^\s\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]+/gu
const MARK = /^[^\p{L}\p{N}]+$/u
const sleep = (ms: number) => new Promise<void>(ok => setTimeout(ok, ms))
const end = (s: Speech): number => s.at + s.pcm.length / RATE

export interface AsrConfig { baseUrl: string; key: string; model: string }
export type Hear = (pcm: Float32Array, words: string[], force?: string) => Promise<{ text: string; lang?: string }>

// refused：服务有回应，只是这一段声音它处理不了；其余的都是服务本身连不上或没设置好
export class ServerError extends Error {
  refused: boolean
  constructor(message: string, refused = false) { super(message); this.refused = refused }
}
const WAITING = [408, 429, 502, 503, 504]

function loudness(pcm: Float32Array): number[] {
  const loud: number[] = []
  for (let i = 0; i < pcm.length; i += FRAME) { let e = 0; const x = pcm.subarray(i, i + FRAME); for (const v of x) e += v * v; loud.push(Math.sqrt(e / x.length)) }
  return loud
}
const peak = (loud: number[]): number => [...loud].sort((a, b) => b - a)[Math.floor(loud.length / 10)] ?? 0

function voiced(pcm: Float32Array): number[] {
  const loud = loudness(pcm)
  const top = peak(loud)
  const on = loud.flatMap((v, i) => (v > top * 0.15 ? [i] : []))
  return on.length ? on : loud.map((_, i) => i)
}

interface Unit { text: string; lang?: string; join?: boolean }

// 外语原文的空格照留：日文字母和汉字之间不加空格，韩文、德文、法文按原来的空格
function unitsOf(text: string, lang?: string): Unit[] {
  const units: Unit[] = []
  let lead = ''
  for (const m of text.matchAll(UNITS)) {
    const spaced = /\s/.test(text[m.index - 1] ?? ' ')
    if (!MARK.test(m[0])) { units.push(lang ? { text: lead + m[0], lang, join: (units.length > 0 && !spaced) || undefined } : { text: m[0] }); lead = '' } else if (units.length) units.at(-1)!.text += (lang && spaced ? ' ' : '') + m[0]
    else if (lang) lead += m[0]
  }
  return units
}

// 一段里先后有两种语言时，识别服务常只写出其中一种；在听得出的停顿处拆开，分别再听
const GAP = 15
export function turns(pcm: Float32Array): { pcm: Float32Array; at: number }[] {
  const loud = loudness(pcm)
  const top = peak(loud)
  const cuts = [0]
  let last = -1
  loud.forEach((v, i) => { if (v < top * 0.1) return; if (last >= 0 && i - last > GAP) cuts.push(Math.round((last + i) / 2) * FRAME); last = i })
  return cuts.map((from, i) => ({ pcm: pcm.subarray(from, cuts[i + 1]), at: from / RATE }))
}

export function place(text: string, pcm: Float32Array, label?: string): Word[] {
  const parts: { text: string; lang?: string }[] = label ? byLanguage(text, label) : [{ text }]
  const units = parts.flatMap(p => unitsOf(p.text, foreign(p.lang) ? p.lang : undefined))
  const size = units.map(({ text: u }) => { const p = [...plain(u)]; return p.length && /^[\p{L}']+$/u.test(p.join('')) && !/\p{Script=Han}/u.test(u) ? Math.max(1, p.length / 3) : p.length || 1 })
  const total = size.reduce((a, b) => a + b, 0)
  const on = voiced(pcm)
  const time = (part: number) => { const k = part * on.length; const i = Math.min(on.length - 1, Math.floor(k)); return ((on[i] + Math.min(1, k - i)) * FRAME) / RATE }
  let at = 0
  return units.map((u, i) => {
    const start = time(at / total)
    at += size[i]
    return { ...u, start, end: Math.max(start + 0.05, time(at / total - 1e-9)) }
  })
}

export function server({ baseUrl, key, model }: AsrConfig): { hear: Hear; check: () => Promise<void> } {
  const url = `${baseUrl.trim().replace(/\/+$/, '').replace(/\/(audio\/transcriptions|chat\/completions)$/, '')}/audio/transcriptions`
  let plainOnly = false
  async function hear(pcm: Float32Array, words: string[], force?: string): Promise<{ text: string; lang?: string }> {
    const wav = new Int16Array(pcm.length)
    pcm.forEach((x, i) => { wav[i] = Math.max(-1, Math.min(1, x)) * 32767 })
    const form = new FormData()
    form.set('file', new Blob([wavHeader(pcm.length), wav], { type: 'audio/wav' }), 'audio.wav')
    form.set('model', model.trim())
    form.set('response_format', plainOnly ? 'json' : 'verbose_json')
    if (force) form.set('language', force)
    if (words.length) form.set('prompt', words.slice(0, MOST).join(' '))
    const r = await fetch(url, { method: 'POST', credentials: 'omit', referrerPolicy: 'no-referrer', headers: key.trim() ? { authorization: `Bearer ${key.trim()}` } : {}, body: form, signal: AbortSignal.timeout(60000) }).catch(() => undefined)
    if (!r) throw new ServerError('连不上识别服务')
    // OpenAI 的 gpt-4o-transcribe 只支持 json，不返回语言
    if (r.status === 400 && !plainOnly) { plainOnly = true; return hear(pcm, words, force) }
    if (r.status === 401 || r.status === 403) throw new ServerError('识别服务的 API Key 没有填或不对')
    if (r.status === 404) throw new ServerError('识别服务里没有这个模型，请检查地址和模型名')
    const out = r.ok ? await r.json().catch(() => undefined) as { text?: unknown; language?: unknown } | undefined : undefined
    if (typeof out?.text !== 'string') throw new ServerError(`识别服务出错了（${r.status}）`, !WAITING.includes(r.status))
    const lang = Array.isArray(out.language) ? out.language[0] : out.language
    return { text: out.text, lang: typeof lang === 'string' ? lang : undefined }
  }
  return { hear, check: async () => { await hear(new Float32Array(RATE), []) } }
}

// 选了日语等语言时，只该听到它、中文和英文；认成别的语言就按选的再听一遍
async function understood(hear: Hear, pcm: Float32Array, list: string[], spoken: string): Promise<{ text: string; lang?: string }> {
  const first = await hear(pcm, list)
  if (!spoken || spoken === AUTO || !first.lang) return first
  const lang = languageOf(first.text, first.lang)
  return foreign(lang) && lang !== spoken ? hear(pcm, list, spoken) : first
}

// 中文的数字写法和热词写法不能套用到外语上
function tidied(ws: Word[], hot: Hotwords): Word[] {
  const out: Word[] = []
  for (let i = 0; i < ws.length;) {
    let k = i + 1
    while (k < ws.length && ws[k].lang === ws[i].lang) k++
    const run = ws.slice(i, k)
    out.push(...(ws[i].lang ? run : polish(run, hot)))
    i = k
  }
  return out
}

async function words(hear: Hear, s: Speech, hot: Hotwords, list: string[], offset: number, spoken: string, final = true): Promise<Word[]> {
  const { text, lang } = await understood(hear, s.pcm, list, spoken)
  let ws = place(text, s.pcm, lang)
  const parts = ws.some(w => w.lang) ? turns(s.pcm) : []
  if (final && parts.length > 1) {
    ws = []
    for (const p of parts) { const r = await understood(hear, p.pcm, list, spoken); ws.push(...place(r.text, p.pcm, r.lang).map(w => ({ ...w, start: w.start + p.at, end: w.end + p.at }))) }
  }
  return tidied(ws, hot).map(w => ({ ...w, start: w.start + s.at + offset, end: w.end + s.at + offset }))
}

const textOf = (ws: Word[]): string => ws.filter(w => !w.lang).map(w => w.text).join('')

// 整张热词表会干扰识别，只发和这句话读音相近的几个；一个都不像时才发整张表，会上有外语时不发
function likely(text: string, list: string[], spoken: string): string[] {
  const found = near(text, list)
  return found.length ? found.map(x => x.word) : whole(list, spoken)
}
const whole = (list: string[], spoken: string): string[] => (spoken ? [] : list)

export class RemoteLive {
  private todo: Speech[] = []
  private n = 0
  private asked = 0
  private away?: 'gone' | 'refused'
  private closing = 0
  private over = false
  private tried = 0
  peek = true
  private spoken = ''
  guess = ''
  private running?: Promise<void>
  private hear: Hear
  private vad: Vad
  private hot: Hotwords
  private list: string[]
  private offset: number
  private out: (events: AsrEvent[]) => void
  private trouble: (problem?: string) => void
  private wait: number

  constructor(hear: Hear, vad: Vad, hot: Hotwords, list: string[], offset: number, out: (events: AsrEvent[]) => void, trouble: (problem?: string) => void, wait = 2000) {
    this.hear = hear; this.vad = vad; this.hot = hot; this.list = list; this.offset = offset; this.out = out; this.trouble = trouble; this.wait = wait
  }

  speak(spoken: string, brisk = false): void { this.spoken = spoken; this.vad.cut = spoken ? TURNS : brisk ? BRISK : SENTENCE }
  setWords(hot: Hotwords, list: string[]): void { this.hot = hot; this.list = list }
  get heard(): number { return this.offset + (this.todo.length ? end(this.todo[0]) : this.n / RATE) }

  async push(pcm: Float32Array): Promise<void> {
    this.todo.push(...await this.vad.push(pcm))
    this.n += pcm.length
    // 断线太久时只攒最近的，更早的留到会后补，免得占满内存；第一段可能正在识别，不能动
    while (this.todo.length > 2 && end(this.todo.at(-1)!) - this.todo[1].at > KEEP) this.miss(this.todo.splice(1, 1)[0])
    this.kick()
  }

  down(problem: string, why: 'gone' | 'refused' = 'gone'): void { this.away = why; this.trouble(problem) }
  private back(): void { if (this.away) { this.away = undefined; this.trouble() } }
  private miss(s: Speech): void { this.out([{ type: 'missed', from: s.at + this.offset, to: end(s) + this.offset }]) }
  private giveUp(): void { this.over = true; for (const s of this.todo.splice(0)) this.miss(s) }

  private kick(): Promise<void> { return (this.running ??= this.run().finally(() => { this.running = undefined })) }

  private async run(): Promise<void> {
    for (let failed = 0; ;) {
      const s = this.todo[0]
      const open = s ? undefined : this.vad.current
      const idle = !s && (!open || !this.peek || !!this.closing || end(open) - this.asked < FRESH)
      if (this.over || (idle && (!this.away || this.closing || Date.now() - this.tried < PROBE))) return
      this.tried = Date.now()
      try {
        if (idle) await this.hear(new Float32Array(RATE), [])
        else if (s) {
          const ws = await words(this.hear, s, this.hot, likely(this.guess, this.list, this.spoken), this.offset, this.spoken)
          if (this.over) return
          if (this.peek) this.guess = ''
          this.todo.shift()
          this.asked = end(s)
          this.out([{ type: 'commit', words: ws, until: end(s) + this.offset }, ...(this.todo.length || this.vad.current ? [] : [{ type: 'eou' } as const]), { type: 'partial', words: [] }])
        } else {
          this.asked = end(open!)
          const ws = await words(this.hear, open!, this.hot, whole(this.list, this.spoken), this.offset, this.spoken, false)
          if (this.over) return
          this.guess = textOf(ws)
          if (!this.todo.length && this.peek) this.out([{ type: 'partial', words: ws }])
        }
        failed = 0
        this.back()
      } catch (e) {
        if (!(e instanceof ServerError)) throw e
        if (this.over) return
        if (e.refused && idle) { this.back(); return }
        if (e.refused && !s) { this.asked = end(open!); continue }
        failed++
        if (e.refused && s && failed >= TRIES) { this.todo.shift(); this.asked = end(s); this.miss(s); this.down(e.message, 'refused'); failed = 0; continue }
        if (!e.refused) {
          if (this.away !== 'gone') this.down(e.message)
          if (this.closing && (failed >= TRIES || Date.now() - this.closing > CLOSING)) { this.giveUp(); return }
        }
        await sleep(this.wait)
      }
    }
  }

  async finish(): Promise<void> {
    this.closing = Date.now()
    this.todo.push(...this.vad.finish())
    if (this.away === 'gone') { this.giveUp(); return }
    await this.running
    await this.kick()
  }
}

export class RemoteFile {
  private hear: Hear
  private once: boolean
  private spoken = ''
  private vad: Vad
  private hot: Hotwords
  private list: string[]
  private missed: (from: number, to: number) => void
  private wait: number

  constructor(hear: Hear, vad: Vad, hot: Hotwords, list: string[], once = false, missed: (from: number, to: number) => void = () => {}, wait = 2000) { this.hear = hear; this.vad = vad; this.hot = hot; this.list = list; this.once = once; this.missed = missed; this.wait = wait }

  speak(spoken: string, brisk = false): void { this.spoken = spoken; this.vad.cut = spoken ? TURNS : brisk ? BRISK : SENTENCE }
  async push(pcm: Float32Array): Promise<Word[]> { return this.read(await this.vad.push(pcm)) }
  async finish(): Promise<Word[]> { return this.read(this.vad.finish()) }

  private async twice(s: Speech): Promise<Word[]> {
    const ws = await words(this.hear, s, this.hot, whole(this.list, this.spoken), 0, this.spoken)
    if (this.once) return ws
    const found = near(textOf(ws), this.list)
    return found.some(x => !x.there && x.score >= ALIKE) ? words(this.hear, s, this.hot, found.map(x => x.word), 0, this.spoken) : ws
  }

  private async read(found: Speech[]): Promise<Word[]> {
    const out: Word[] = []
    for (const s of found) for (let tried = 1; ; tried++) {
      try { out.push(...await this.twice(s)); break } catch (e) {
        if (!(e instanceof ServerError) || (!e.refused && tried > PATIENCE.length)) throw e
        if (e.refused && tried >= TRIES) { this.missed(s.at, end(s)); break }
      }
      await sleep(this.wait * (PATIENCE[tried - 1] ?? 1))
    }
    return out
  }
}
