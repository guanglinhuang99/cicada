import type { AsrEvent, Word } from './types.ts'
import type { Hotwords } from './hotwords.ts'
import { toWords } from './words.ts'
import { STEP, Search, Stream, encode, type Heard, type Ort, type FileParts, type Parts } from './xasr.ts'
import { Vad } from './vad.ts'

const PAUSE = 1.2
const LONG = 12
const KEEP = 2
const FLUSH = 1.2
const STOP = /[。！？!?.，,；;：:]$/
const END = /[\p{P}\p{S}]$/u
const CJK = /\p{Script=Han}/u

const shift = (ws: Word[], by: number): Word[] => ws.map(w => ({ ...w, start: w.start + by, end: w.end + by }))

function closed(ws: Word[]): Word[] {
  const last = ws.at(-1)
  if (last && !END.test(last.text)) last.text += CJK.test(ws.map(w => w.text).join('')) ? '。' : '.'
  return ws
}

export class LiveSession {
  private stream: Stream
  private parts: Parts
  private words: Hotwords
  private offset: number

  constructor(ort: Ort, parts: Parts, words: Hotwords, offset: number) {
    this.stream = new Stream(ort, parts, words)
    this.parts = parts
    this.words = words
    this.offset = offset
  }

  setWords(w: Hotwords): void { this.words = w; this.stream.search.setWords(w) }

  private text(h: Heard[]): Word[] { return shift(toWords(h, this.parts.tokens, this.words, this.stream.frames * STEP), this.offset) }

  private cut(heard: Heard[]): number {
    for (let i = heard.length - 2; i > 0; i--) if (STOP.test(this.parts.tokens[heard[i].id].text)) return i + 1
    if (!heard.length || heard.at(-1)!.at - heard[0].at < LONG) return 0
    for (let i = heard.length - 1; i > 0; i--) if (heard[i].at < heard.at(-1)!.at - KEEP && this.parts.tokens[heard[i].id].start && heard[i].at - heard[i - 1].at > STEP * 5) return i
    return 0
  }

  async push(pcm: Float32Array): Promise<AsrEvent[]> {
    if (!await this.stream.push(pcm)) return []
    const out: AsrEvent[] = []
    const { search } = this.stream
    const heard = search.best()
    const quiet = heard.length ? this.stream.frames * STEP - heard.at(-1)!.at : 0
    if (quiet > PAUSE) {
      out.push({ type: 'commit', words: closed(this.text(heard)) }, { type: 'eou' })
      search.reset()
    } else if (!search.busy) {
      const n = this.cut(heard)
      if (n) out.push({ type: 'commit', words: this.text(search.take(n)) })
    }
    out.push({ type: 'partial', words: this.text(search.best()) })
    return out
  }

  async finish(): Promise<AsrEvent[]> {
    await this.stream.push(new Float32Array(FLUSH * 16000))
    const words = closed(this.text(this.stream.search.best()))
    this.stream.search.reset()
    return words.length ? [{ type: 'commit', words }, { type: 'eou' }] : []
  }
}

export class FileSession {
  private vad: Vad
  private ort: Ort
  private parts: FileParts
  private words: Hotwords

  constructor(ort: Ort, parts: FileParts, words: Hotwords, vad: Vad) { this.ort = ort; this.parts = parts; this.words = words; this.vad = vad }

  async push(pcm: Float32Array): Promise<Word[]> { return this.read(await this.vad.push(pcm)) }
  async finish(): Promise<Word[]> { return this.read(this.vad.finish()) }

  private async read(found: { pcm: Float32Array; at: number }[]): Promise<Word[]> {
    const out: Word[] = []
    for (const s of found) {
      const search = new Search(this.ort, this.parts, this.words)
      const n = await encode(this.ort, this.parts, s.pcm, (enc, at) => search.frame(enc, at))
      const ws = toWords(search.best(), this.parts.tokens, this.words, n * STEP)
      out.push(...shift(ws, s.at))
    }
    return out
  }
}
