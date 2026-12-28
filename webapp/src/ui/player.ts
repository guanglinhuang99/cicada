import { app } from '../app/app.ts'

class Player {
  id: string | null = null
  loading = false
  time = 0
  duration = 0
  playing = false
  rate = 1
  private audio = new Audio()
  private url?: string
  private listeners = new Set<() => void>()
  private stopAt?: number

  constructor() {
    this.audio.preservesPitch = true
    const tick = () => { this.time = this.audio.currentTime; this.duration = Number.isFinite(this.audio.duration) ? this.audio.duration : 0; this.playing = !this.audio.paused; if (this.stopAt !== undefined && this.time >= this.stopAt) { this.audio.pause(); this.stopAt = undefined } this.emit() }
    for (const e of ['timeupdate', 'play', 'pause', 'ended', 'loadedmetadata', 'seeked']) this.audio.addEventListener(e, tick)
  }
  private emit(): void { for (const f of this.listeners) f() }
  private n = 0
  subscribe = (f: () => void): (() => void) => { const g = () => { this.n++; f() }; this.listeners.add(g); return () => this.listeners.delete(g) }
  snapshot = (): number => this.n

  async load(id: string): Promise<boolean> {
    if (this.id === id && this.url) return true
    this.release()
    this.id = id
    this.loading = true
    this.emit()
    const url = await app.audioUrl(id).catch(() => undefined)
    this.loading = false
    if (this.id !== id) { if (url) URL.revokeObjectURL(url); return false }
    if (!url) { this.id = null; this.emit(); app.say('这场会议没有可以回放的录音'); return false }
    this.url = url
    this.audio.src = url
    this.audio.playbackRate = this.audio.defaultPlaybackRate = this.rate
    return true
  }

  async play(id: string, at?: number, until?: number): Promise<void> {
    if (!(await this.load(id))) return
    this.stopAt = until
    if (at !== undefined) this.audio.currentTime = at
    await this.audio.play().catch(() => {})
  }
  toggle(id: string): void { if (this.id === id && this.playing) this.audio.pause(); else void this.play(id) }
  seek(t: number): void { this.stopAt = undefined; this.audio.currentTime = t }
  speed(): void { this.rate = { 1: 1.25, 1.25: 1.5, 1.5: 2, 2: 1 }[this.rate] ?? 1; this.audio.playbackRate = this.audio.defaultPlaybackRate = this.rate; this.emit() }
  release(): void { this.audio.pause(); this.audio.removeAttribute('src'); if (this.url) URL.revokeObjectURL(this.url); this.url = undefined; this.id = null; this.time = 0; this.duration = 0; this.playing = false; this.emit() }
}
export const player = new Player()
