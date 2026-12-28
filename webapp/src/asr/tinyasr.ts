export interface Word { text: string; start: number; end: number; join?: boolean }
export type AsrEvent =
  | { type: 'commit'; words: Word[] }
  | { type: 'replace'; words: Word[] }
  | { type: 'partial'; open: Word[]; tail: Word[] }
  | { type: 'eou'; at: number; p: number }

export interface ThreadPool {
  memory: WebAssembly.Memory
  threads: number
  use: (threads: number) => void
  parallelFor: (n: number, task: number, ctx: number) => void
}

type Exports = Record<string, (...args: number[]) => number>

export const BEAM = 4

export class TinyAsr {
  private x: Exports
  private memory: WebAssembly.Memory
  private models = 0
  private pool?: ThreadPool

  private constructor(instance: WebAssembly.Instance, pool?: ThreadPool) {
    this.x = instance.exports as unknown as Exports
    this.memory = pool?.memory ?? (instance.exports.memory as WebAssembly.Memory)
    this.pool = pool
  }

  static async create(module: WebAssembly.Module, pool?: ThreadPool): Promise<TinyAsr> {
    let self: TinyAsr
    const env: Record<string, WebAssembly.ImportValue> = { now: () => performance.now() / 1000 }
    if (pool) {
      env.memory = pool.memory
      env.parallel_for = (n: number, task: number, ctx: number) => pool.parallelFor(n, task, ctx)
    }
    const instance = await WebAssembly.instantiate(module, { env })
    self = new TinyAsr(instance, pool)
    return self
  }

  get raw(): Exports { return this.x }

  private bytes(): Uint8Array { return new Uint8Array(this.memory.buffer) }

  private read(p: number): string {
    const m = this.bytes()
    let e = p
    while (m[e]) e++
    return new TextDecoder().decode(m.slice(p, e))
  }

  private withBytes<T>(b: Uint8Array, f: (p: number) => T): T {
    const p = this.x.tinyasr_alloc(b.length)
    this.bytes().set(b, p)
    try { return f(p) } finally { this.x.tinyasr_dealloc(p, b.length) }
  }

  private withText<T>(s: string, f: (p: number) => T): T {
    return this.withBytes(new TextEncoder().encode(s + '\0'), f)
  }

  private withPcm<T>(pcm: Float32Array, f: (p: number) => T): T {
    const n = pcm.length * 4
    const p = this.x.tinyasr_alloc(n)
    new Float32Array(this.memory.buffer, p, pcm.length).set(pcm)
    try { return f(p) } finally { this.x.tinyasr_dealloc(p, n) }
  }

  private create(f: (err: number, len: number) => number): number {
    return this.withBytes(new Uint8Array(512), err => {
      const h = f(err, 512)
      if (!h) throw new Error(this.read(err) || 'TinyASR 返回空对象')
      return h
    })
  }

  load(model: Uint8Array, vad: Uint8Array): void {
    this.unload()
    this.models = this.withBytes(model, m => this.withBytes(vad, v =>
      this.create((err, n) => this.x.tinyasr_load(m, model.length, v, vad.length, err, n))))
    if (this.pool && this.pool.threads > 1) {
      this.x.tinyasr_set_parallel_for(this.models, this.x.tinyasr_web_parallel_for(), 0, this.pool.threads)
    }
  }

  unload(): void {
    if (this.models) this.x.tinyasr_free(this.models)
    this.models = 0
  }

  langs(): string[] {
    const n = this.x.tinyasr_lang_count(this.models)
    return Array.from({ length: n }, (_, i) => this.read(this.x.tinyasr_lang(this.models, i)))
  }

  phraseTokens(lang: string, phrase: string): number {
    return this.withText(lang, l => this.withText(phrase, p => this.x.tinyasr_phrase_tokens(this.models, l, p)))
  }

  session(lang: string, phrases: string[], score: number, low: boolean): LiveSession {
    const h = this.withText(lang, l => this.create((err, n) =>
      this.x.tinyasr_session_new(this.models, l, this.x.tinyasr_clock(), BEAM, Number(low), err, n)))
    const setPhrases = (p: string[], s: number) => this.withText(p.join('\n'), t => { this.x.tinyasr_session_set_phrases(h, t, s) })
    setPhrases(phrases, score)
    return {
      setPhrases,
      setLow: on => { this.x.tinyasr_session_set_low_cpu(h, Number(on)) },
      push: pcm => JSON.parse(this.read(this.withPcm(pcm, p => this.x.tinyasr_session_push(h, p, pcm.length)))) as AsrEvent[],
      finish: () => {
        const ev = JSON.parse(this.read(this.x.tinyasr_session_finish(h))) as AsrEvent[]
        this.x.tinyasr_session_free(h)
        return ev
      },
      free: () => { this.x.tinyasr_session_free(h) },
    }
  }

  lidLoad(model: Uint8Array, vad: Uint8Array): number {
    const h = this.withBytes(model, p => this.x.tinylid_load(p, model.length))
    if (!h) throw new Error('语言判断模型打不开')
    this.withBytes(vad, p => this.x.tinylid_set_vad(h, p, vad.length))
    if (this.pool && this.pool.threads > 1) this.x.tinylid_set_parallel_for(h, this.x.tinyasr_web_parallel_for(), 0, this.pool.threads)
    return h
  }

  lidDetect(h: number, pcm: Float32Array, candidates: string): { lang: string; p: number } | undefined {
    return this.withText(candidates, c => this.withPcm(pcm, a => this.withBytes(new Uint8Array(40), out => {
      if (this.x.tinylid_detect(h, a, pcm.length, c, out, 32, out + 36) !== 1) return undefined
      return { lang: this.read(out), p: new DataView(this.memory.buffer).getFloat32(out + 36, true) }
    })))
  }

  file(lang: string, phrases: string[], score: number): FileSession {
    const h = this.withText(lang, l => this.create((err, n) => this.x.tinyasr_file_new(this.models, l, BEAM, err, n)))
    this.withText(phrases.join('\n'), t => { this.x.tinyasr_file_set_phrases(h, t, score) })
    return {
      push: pcm => { this.withPcm(pcm, p => this.x.tinyasr_file_push(h, p, pcm.length)) },
      finish: () => { this.x.tinyasr_file_finish(h) },
      next: () => {
        const r = this.x.tinyasr_file_next(h)
        return r ? JSON.parse(this.read(r)) as Word[] : null
      },
      position: () => this.x.tinyasr_file_position(h),
      free: () => { this.x.tinyasr_file_free(h) },
    }
  }
}

export interface LiveSession {
  setPhrases(phrases: string[], score: number): void
  setLow(on: boolean): void
  push(pcm: Float32Array): AsrEvent[]
  finish(): AsrEvent[]
  free(): void
}

export interface FileSession {
  push(pcm: Float32Array): void
  finish(): void
  next(): Word[] | null
  position(): number
  free(): void
}
