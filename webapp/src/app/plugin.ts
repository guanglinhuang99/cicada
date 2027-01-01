export type Mic = 'none' | 'idle' | 'locked' | 'using'

// 喵记麦克风插件（webapp/plugin）：把念出来的英文直接送进会议网页的麦克风
export class Plugin {
  mic: Mic = 'none'
  private on = false
  private hear: (e: MessageEvent<{ from?: string; type: 'here' } | { from?: string; type: 'mic'; mic: Mic }>) => void

  constructor(changed: () => void) {
    this.hear = e => {
      if (e.source !== window || e.data?.from !== 'cicada-mic') return
      if (e.data.type === 'here') { this.post({ type: 'on', on: this.on }); return }
      this.mic = e.data.mic
      changed()
    }
    addEventListener('message', this.hear)
    this.post({ type: 'hello' })
  }

  private post(m: { type: 'hello' } | { type: 'on'; on: boolean } | { type: 'pcm'; pcm: Int16Array; rate: number }): void { postMessage({ to: 'cicada-mic', ...m }, location.origin) }
  turn(on: boolean): void { this.on = on; this.post({ type: 'on', on }) }
  send(pcm: Float32Array, rate: number): void { this.post({ type: 'pcm', pcm: Int16Array.from(pcm, x => Math.max(-1, Math.min(1, x)) * 32767), rate }) }
  close(): void { this.turn(false); removeEventListener('message', this.hear) }
}
