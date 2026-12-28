import type { AsrEvent, Word } from './tinyasr.ts'
import type { Reply, Request } from './asr.worker.ts'

type Distribute<T> = T extends unknown ? Omit<T, 'id'> : never

export class AsrClient {
  private w: Worker
  private wait = new Map<number, { ok: (v: unknown) => void; no: (e: Error) => void }>()
  private n = 0
  private sent = new Map<string, number>()
  private seen = new Map<string, number>()
  threads = 1
  relaxed = false
  dead = false
  ready: Promise<void>
  onEvents?: (name: string, events: AsrEvent[], heard: number) => void
  onError?: (message: string) => void

  constructor(base: string, threads: number) {
    this.w = new Worker(new URL('./asr.worker.ts', import.meta.url), { type: 'module' })
    let up = () => {}
    let down: (e: Error) => void = () => {}
    this.ready = new Promise((ok, no) => { up = ok; down = no })
    this.ready.catch(() => {})
    this.w.onerror = e => { e.preventDefault(); this.fail(new Error('识别程序意外停止了，请重试')); down(new Error('识别程序启动失败')) }
    this.w.onmessage = (ev: MessageEvent<Reply>) => {
      const m = ev.data
      if (m.type === 'ready') { this.threads = m.threads; this.relaxed = m.relaxed; up() } else if (m.type === 'events') { this.seen.set(m.name, m.heard); this.onEvents?.(m.name, m.events, m.heard) } else if (m.type === 'done') { this.wait.get(m.id)?.ok(m.value); this.wait.delete(m.id) } else {
        if (m.id !== undefined && this.wait.has(m.id)) { this.wait.get(m.id)!.no(new Error(m.message)); this.wait.delete(m.id) } else { down(new Error(m.message)); this.onError?.(m.message) }
      }
    }
    this.post({ type: 'init', base, threads })
  }

  private fail(e: Error): void { this.dead = true; for (const x of this.wait.values()) x.no(e); this.wait.clear(); this.onError?.(e.message) }
  private post(m: Request, transfer: Transferable[] = []): void { this.w.postMessage(m, transfer) }

  private ask<T>(m: Distribute<Extract<Request, { id: number }>>, transfer: Transferable[] = []): Promise<T> {
    if (this.dead) return Promise.reject(new Error('识别程序已停止'))
    const id = ++this.n
    return new Promise((ok, no) => { this.wait.set(id, { ok: ok as (v: unknown) => void, no }); this.post({ ...m, id } as Request, transfer) })
  }

  load(lang: string): Promise<void> { return this.ask({ type: 'load', lang }) }
  check(lang: string, phrases: string[]): Promise<number[]> { return this.ask({ type: 'check', lang, phrases }) }
  detect(pcm: Float32Array, candidates: string): Promise<{ lang: string; p: number } | undefined> { return this.ask({ type: 'detect', pcm, candidates }) }

  open(name: string, lang: string, phrases: string[], score: number, offset: number): void {
    this.sent.set(name, offset)
    this.seen.set(name, offset)
    this.post({ type: 'open', name, lang, phrases, score, offset })
  }
  phrases(phrases: string[], score: number): void { this.post({ type: 'phrases', phrases, score }) }
  push(name: string, pcm: Float32Array): void { this.sent.set(name, (this.sent.get(name) ?? 0) + pcm.length / 16000); this.post({ type: 'push', name, pcm }) }
  behind(): number { return Math.max(0, ...[...this.sent].map(([k, v]) => v - (this.seen.get(k) ?? v))) }
  async close(name: string): Promise<void> { await this.ask({ type: 'close', name }); this.sent.delete(name); this.seen.delete(name) }

  fileOpen(lang: string, phrases: string[], score: number): Promise<void> { return this.ask({ type: 'file-open', lang, phrases, score }) }
  filePush(pcm: Float32Array<ArrayBuffer>): Promise<{ words: Word[]; at: number }> { return this.ask({ type: 'file-push', pcm }, [pcm.buffer]) }
  fileFinish(): Promise<{ words: Word[] }> { return this.ask({ type: 'file-finish' }) }
  stop(): void { this.dead = true; this.w.terminate(); for (const x of this.wait.values()) x.no(new Error('已取消')); this.wait.clear() }
}
