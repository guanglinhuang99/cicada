import type { AsrEvent, Word } from './types.ts'
import { near } from '../core/correction.ts'
import { wavHeader } from '../core/export.ts'
import { plain, type Hotwords } from './hotwords.ts'
import type { Speech, Vad } from './vad.ts'
import { polish } from './words.ts'

const RATE = 16000
const FRAME = 320
const FRESH = 1.5
const TRIES = 3
const MOST = 200
const ALIKE = 0.75
const UNITS = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]|[^\s\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]+/gu
const MARK = /^[^\p{L}\p{N}]+$/u
const sleep = (ms: number) => new Promise<void>(ok => setTimeout(ok, ms))
const end = (s: Speech): number => s.at + s.pcm.length / RATE

export interface AsrConfig { baseUrl: string; key: string; model: string }
export type Hear = (pcm: Float32Array, words: string[]) => Promise<string>

export class ServerError extends Error {}

function voiced(pcm: Float32Array): number[] {
  const loud: number[] = []
  for (let i = 0; i < pcm.length; i += FRAME) { let e = 0; const x = pcm.subarray(i, i + FRAME); for (const v of x) e += v * v; loud.push(Math.sqrt(e / x.length)) }
  const top = [...loud].sort((a, b) => b - a)[Math.floor(loud.length / 10)] ?? 0
  const on = loud.flatMap((v, i) => (v > top * 0.15 ? [i] : []))
  return on.length ? on : loud.map((_, i) => i)
}

export function place(text: string, pcm: Float32Array): Word[] {
  const units: string[] = []
  for (const [u] of text.matchAll(UNITS)) { if (!MARK.test(u)) units.push(u); else if (units.length) units[units.length - 1] += u }
  const size = units.map(u => { const p = [...plain(u)]; return p.length && /^[\p{L}']+$/u.test(p.join('')) && !/\p{Script=Han}/u.test(u) ? Math.max(1, p.length / 3) : p.length || 1 })
  const total = size.reduce((a, b) => a + b, 0)
  const on = voiced(pcm)
  const time = (part: number) => { const k = part * on.length; const i = Math.min(on.length - 1, Math.floor(k)); return ((on[i] + Math.min(1, k - i)) * FRAME) / RATE }
  let at = 0
  return units.map((text, i) => {
    const start = time(at / total)
    at += size[i]
    return { text, start, end: Math.max(start + 0.05, time(at / total - 1e-9)) }
  })
}

export function server({ baseUrl, key, model }: AsrConfig): { hear: Hear; check: () => Promise<void> } {
  const url = `${baseUrl.trim().replace(/\/+$/, '').replace(/\/(audio\/transcriptions|chat\/completions)$/, '')}/audio/transcriptions`
  async function hear(pcm: Float32Array, words: string[]): Promise<string> {
    const wav = new Int16Array(pcm.length)
    pcm.forEach((x, i) => { wav[i] = Math.max(-1, Math.min(1, x)) * 32767 })
    const form = new FormData()
    form.set('file', new Blob([wavHeader(pcm.length), wav], { type: 'audio/wav' }), 'audio.wav')
    form.set('model', model.trim())
    form.set('response_format', 'json')
    if (words.length) form.set('prompt', words.slice(0, MOST).join(' '))
    const r = await fetch(url, { method: 'POST', credentials: 'omit', referrerPolicy: 'no-referrer', headers: key.trim() ? { authorization: `Bearer ${key.trim()}` } : {}, body: form, signal: AbortSignal.timeout(60000) }).catch(() => undefined)
    if (!r) throw new ServerError('连不上识别服务')
    if (r.status === 401 || r.status === 403) throw new ServerError('识别服务的 API Key 没有填或不对')
    if (r.status === 404) throw new ServerError('识别服务里没有这个模型，请检查地址和模型名')
    const out = r.ok ? await r.json().catch(() => undefined) as { text?: unknown } | undefined : undefined
    if (typeof out?.text !== 'string') throw new ServerError(`识别服务出错了（${r.status}）`)
    return out.text
  }
  return { hear, check: async () => { await hear(new Float32Array(RATE), []) } }
}

const words = async (hear: Hear, s: Speech, hot: Hotwords, list: string[], offset: number): Promise<Word[]> =>
  polish(place(await hear(s.pcm, list), s.pcm), hot).map(w => ({ ...w, start: w.start + s.at + offset, end: w.end + s.at + offset }))

const textOf = (ws: Word[]): string => ws.map(w => w.text).join('')

// 整张热词表会干扰识别，只发和这句话读音相近的几个；一个都不像时才发整张表
function likely(text: string, list: string[]): string[] {
  const found = near(text, list)
  return found.length ? found.map(x => x.word) : list
}

export class RemoteLive {
  private todo: Speech[] = []
  private n = 0
  private asked = 0
  private away = false
  private closing = false
  peek = true
  guess = ''
  private running?: Promise<void>
  private hear: Hear
  private vad: Vad
  private hot: Hotwords
  private list: string[]
  private offset: number
  private out: (events: AsrEvent[]) => void
  private trouble: (away: boolean) => void
  private wait: number

  constructor(hear: Hear, vad: Vad, hot: Hotwords, list: string[], offset: number, out: (events: AsrEvent[]) => void, trouble: (away: boolean) => void, wait = 2000) {
    this.hear = hear; this.vad = vad; this.hot = hot; this.list = list; this.offset = offset; this.out = out; this.trouble = trouble; this.wait = wait
  }

  setWords(hot: Hotwords, list: string[]): void { this.hot = hot; this.list = list }
  get heard(): number { return this.offset + (this.todo.length ? end(this.todo[0]) : this.n / RATE) }

  async push(pcm: Float32Array): Promise<void> {
    this.todo.push(...await this.vad.push(pcm))
    this.n += pcm.length
    this.kick()
  }

  private kick(): Promise<void> { return (this.running ??= this.run().finally(() => { this.running = undefined })) }

  private async run(): Promise<void> {
    for (let failed = 0; ;) {
      const s = this.todo[0]
      const open = s ? undefined : this.vad.current
      if (!s && (!open || !this.peek || this.closing || end(open) - this.asked < FRESH)) return
      try {
        if (s) {
          const ws = await words(this.hear, s, this.hot, likely(this.guess, this.list), this.offset)
          if (this.peek) this.guess = ''
          this.todo.shift()
          this.asked = end(s)
          this.out([{ type: 'commit', words: ws, until: end(s) + this.offset }, ...(this.todo.length || this.vad.current ? [] : [{ type: 'eou' } as const]), { type: 'partial', words: [] }])
        } else {
          this.asked = end(open!)
          const ws = await words(this.hear, open!, this.hot, this.list, this.offset)
          this.guess = textOf(ws)
          if (!this.todo.length && this.peek) this.out([{ type: 'partial', words: ws }])
        }
        failed = 0
        if (this.away) this.trouble(this.away = false)
      } catch (e) {
        if (!(e instanceof ServerError)) throw e
        if (!this.away) this.trouble(this.away = true)
        if (this.closing && ++failed >= TRIES) throw e
        await sleep(this.wait)
      }
    }
  }

  async finish(): Promise<void> {
    this.closing = true
    this.todo.push(...this.vad.finish())
    await this.running
    await this.kick()
  }
}

export class RemoteFile {
  private hear: Hear
  private once: boolean
  private vad: Vad
  private hot: Hotwords
  private list: string[]
  private wait: number

  constructor(hear: Hear, vad: Vad, hot: Hotwords, list: string[], once = false, wait = 2000) { this.hear = hear; this.vad = vad; this.hot = hot; this.list = list; this.once = once; this.wait = wait }

  async push(pcm: Float32Array): Promise<Word[]> { return this.read(await this.vad.push(pcm)) }
  async finish(): Promise<Word[]> { return this.read(this.vad.finish()) }

  private async twice(s: Speech): Promise<Word[]> {
    const ws = await words(this.hear, s, this.hot, this.list, 0)
    if (this.once) return ws
    const found = near(textOf(ws), this.list)
    return found.some(x => !x.there && x.score >= ALIKE) ? words(this.hear, s, this.hot, found.map(x => x.word), 0) : ws
  }

  private async read(found: Speech[]): Promise<Word[]> {
    const out: Word[] = []
    for (const s of found) for (let tried = 1; ; tried++) {
      try { out.push(...await this.twice(s)); break } catch (e) { if (!(e instanceof ServerError) || tried >= TRIES) throw e }
      await sleep(this.wait)
    }
    return out
  }
}
