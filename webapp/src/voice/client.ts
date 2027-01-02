import type { Ask } from './voice.worker.ts'
import { engines } from '../core/engines.ts'
import { log } from '../core/log.ts'
import type { Win } from './cluster.ts'

const REST = 20000

export class VoiceClient {
  private w?: Worker
  private n = 0
  private wait = new Map<number, { ok: (v: unknown) => void; no: (e: Error) => void }>()
  private rest?: ReturnType<typeof setTimeout>
  private base: string
  private threads: number

  constructor(base: string, threads: number) { this.base = base; this.threads = threads }

  private start(): Worker {
    const w = new Worker(new URL('./voice.worker.ts', import.meta.url), { type: 'module' })
    w.onmessage = (ev: MessageEvent<{ id: number; value?: unknown; error?: string; memory?: number }>) => {
      if (ev.data.memory !== undefined) { if (this.w === w) engines.used(this, 'voice', ev.data.memory); return }
      const p = this.wait.get(ev.data.id)
      this.wait.delete(ev.data.id)
      if (!this.wait.size) this.rest = setTimeout(() => this.stop(), REST)
      if (ev.data.error !== undefined) p?.no(new Error(ev.data.error))
      else p?.ok(ev.data.value)
    }
    w.onerror = e => { e.preventDefault(); log.bad(e.message || '没有说明', '声纹程序停止'); this.stop(); for (const p of this.wait.values()) p.no(new Error('声纹程序意外停止了')); this.wait.clear() }
    this.w = w
    this.ask({ base: this.base, threads: this.threads }).catch(() => {})
    return w
  }

  private stop(): void { clearTimeout(this.rest); this.w?.terminate(); this.w = undefined; engines.gone(this) }

  quit(): void { if (!this.wait.size) this.stop() }

  private ask(ask: Ask): Promise<unknown> {
    const w = this.w ?? this.start()
    clearTimeout(this.rest)
    const id = ++this.n
    return new Promise((ok, no) => { this.wait.set(id, { ok, no }); w.postMessage({ id, ask }) })
  }

  warm(): Promise<unknown> { return this.ask({ group: [] }) }
  embed(pcm: Float32Array): Promise<Float32Array | null> { return this.ask({ embed: pcm }) as Promise<Float32Array | null> }
  turn(pcm: Float32Array): Promise<Uint8Array> { return this.ask({ turn: pcm }) as Promise<Uint8Array> }
  group(wins: Win[], count?: number): Promise<Float32Array[]> { return this.ask({ group: wins, count }) as Promise<Float32Array[]> }
}
