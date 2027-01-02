import type { AsrConfig } from './remote.ts'
import type { AsrEvent, Word } from './types.ts'
import { engines } from '../core/engines.ts'
import { log } from '../core/log.ts'
import type { Kind, Reply, Request } from './asr.worker.ts'

type Distribute<T> = T extends unknown ? Omit<T, 'id'> : never

export class AsrClient {
  private w: Worker
  private wait = new Map<number, { ok: (v: unknown) => void; no: (e: Error) => void }>()
  private n = 0
  private sent = new Map<string, number>()
  private seen = new Map<string, number>()
  threads = 1
  dead = false
  readonly server?: AsrConfig
  private lost = new Map<string, string>()
  ready: Promise<void>
  onEvents?: (name: string, events: AsrEvent[], heard: number) => void
  onError?: (message: string) => void

  constructor(base: string, threads: number, server?: AsrConfig) {
    this.server = server
    this.w = new Worker(new URL('./asr.worker.ts', import.meta.url), { type: 'module' })
    let up = () => {}
    let down: (e: Error) => void = () => {}
    this.ready = new Promise((ok, no) => { up = ok; down = no })
    this.ready.catch(() => {})
    this.w.onerror = e => { e.preventDefault(); log.bad(e.message || '没有说明', '识别程序停止'); this.fail(new Error('识别程序意外停止了，请重试')); down(new Error('识别程序启动失败')) }
    this.w.onmessage = (ev: MessageEvent<Reply>) => {
      const m = ev.data
      if (m.type === 'ready') { this.threads = m.threads; up() } else if (m.type === 'events') { this.seen.set(m.name, m.heard); this.onEvents?.(m.name, m.events, m.heard) } else if (m.type === 'away') { if (m.problem) this.lost.set(m.name, m.problem); else this.lost.delete(m.name) } else if (m.type === 'memory') { if (!this.dead) engines.used(this, 'asr', m.bytes) } else if (m.type === 'done') { this.wait.get(m.id)?.ok(m.value); this.wait.delete(m.id) } else {
        if (m.id !== undefined && this.wait.has(m.id)) { this.wait.get(m.id)!.no(new Error(m.message)); this.wait.delete(m.id) } else { down(new Error(m.message)); this.onError?.(m.message) }
      }
    }
    this.post({ type: 'init', base, threads, server })
  }

  private fail(e: Error): void { this.dead = true; for (const x of this.wait.values()) x.no(e); this.wait.clear(); this.onError?.(e.message) }
  private post(m: Request, transfer: Transferable[] = []): void { this.w.postMessage(m, transfer) }

  private ask<T>(m: Distribute<Extract<Request, { id: number }>>, transfer: Transferable[] = []): Promise<T> {
    if (this.dead) return Promise.reject(new Error('识别程序已停止'))
    const id = ++this.n
    return new Promise((ok, no) => { this.wait.set(id, { ok: ok as (v: unknown) => void, no }); this.post({ ...m, id } as Request, transfer) })
  }

  load(kind: Kind): Promise<void> { return this.ask({ type: 'load', kind }) }
  check(phrases: string[]): Promise<boolean[]> { return this.ask({ type: 'check', phrases }) }

  open(name: string, phrases: string[], score: number, offset: number, hold = false, spoken = ''): void {
    this.sent.set(name, offset)
    this.seen.set(name, offset)
    this.post({ type: 'open', name, phrases, score, offset, hold, spoken })
  }
  phrases(phrases: string[], score: number): void { this.post({ type: 'phrases', phrases, score }) }
  speak(spoken: string, brisk = false): void { this.post({ type: 'speak', spoken, brisk }) }
  peek(on: boolean): void { this.post({ type: 'peek', on }) }
  guess(name: string, text: string): void { this.post({ type: 'guess', name, text }) }
  push(name: string, pcm: Float32Array): void { this.sent.set(name, (this.sent.get(name) ?? 0) + pcm.length / 16000); this.post({ type: 'push', name, pcm }) }
  get away(): string | undefined { return [...this.lost.values()][0] }
  behind(): number { return Math.max(0, ...[...this.sent].map(([k, v]) => v - (this.seen.get(k) ?? v))) }
  async close(name: string): Promise<void> { try { await this.ask({ type: 'close', name }) } finally { this.sent.delete(name); this.seen.delete(name); this.lost.delete(name) } }

  fileOpen(phrases: string[], score: number, o: { hold?: boolean; once?: boolean; spoken?: string } = {}): Promise<void> { return this.ask({ type: 'file-open', phrases, score, ...o }) }
  filePush(pcm: Float32Array<ArrayBuffer>): Promise<Word[]> { return this.ask({ type: 'file-push', pcm }, [pcm.buffer]) }
  fileFinish(): Promise<Word[]> { return this.ask({ type: 'file-finish' }) }
  stop(): void { this.dead = true; this.w.terminate(); engines.gone(this); for (const x of this.wait.values()) x.no(new Error('已取消')); this.wait.clear() }
}
