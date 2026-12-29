import type { Ask } from './voice.worker.ts'
import type { Win } from './cluster.ts'

export class VoiceClient {
  private w: Worker
  private n = 0
  private wait = new Map<number, { ok: (v: unknown) => void; no: (e: Error) => void }>()
  ready: Promise<unknown>

  constructor(base: string, threads: number) {
    this.w = new Worker(new URL('./voice.worker.ts', import.meta.url), { type: 'module' })
    this.w.onmessage = (ev: MessageEvent<{ id: number; value?: unknown; error?: string }>) => {
      const p = this.wait.get(ev.data.id)
      this.wait.delete(ev.data.id)
      if (ev.data.error !== undefined) p?.no(new Error(ev.data.error))
      else p?.ok(ev.data.value)
    }
    this.w.onerror = e => { e.preventDefault(); for (const p of this.wait.values()) p.no(new Error('声纹程序意外停止了')); this.wait.clear() }
    this.ready = this.ask({ base, threads })
    this.ready.catch(() => {})
  }

  private ask(ask: Ask): Promise<unknown> {
    const id = ++this.n
    return new Promise((ok, no) => { this.wait.set(id, { ok, no }); this.w.postMessage({ id, ask }) })
  }

  embed(pcm: Float32Array): Promise<Float32Array | null> { return this.ask({ embed: pcm }) as Promise<Float32Array | null> }
  turn(pcm: Float32Array): Promise<Uint8Array> { return this.ask({ turn: pcm }) as Promise<Uint8Array> }
  group(wins: Win[], count?: number): Promise<Float32Array[]> { return this.ask({ group: wins, count }) as Promise<Float32Array[]> }
}
