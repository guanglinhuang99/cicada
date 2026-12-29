import { Resampler } from './resample.ts'

declare const sampleRate: number
declare const registerProcessor: (name: string, c: unknown) => void
declare class AudioWorkletProcessor { port: MessagePort }

const BLOCK = 640

class Capture extends AudioWorkletProcessor {
  private re = [new Resampler(sampleRate), new Resampler(sampleRate)]
  private out = [new Float32Array(BLOCK * 4), new Float32Array(BLOCK * 4)]
  private have = [0, 0]
  private live = [false, false]
  private mono = new Float32Array(128)

  process(inputs: Float32Array[][]): boolean {
    const n = inputs[0]?.[0]?.length ?? inputs[1]?.[0]?.length ?? 128
    if (this.mono.length !== n) this.mono = new Float32Array(n)
    const { mono } = this
    for (let k = 0; k < 2; k++) {
      const ch = inputs[k]
      const count = ch?.length ?? 0
      mono.fill(0)
      for (let c = 0; c < count; c++) for (let i = 0; i < n; i++) mono[i] += ch[c][i] / count
      if (count) this.live[k] = true
      const room = this.have[k] + this.re[k].size(n)
      if (room > this.out[k].length) { const b = new Float32Array(room * 2); b.set(this.out[k]); this.out[k] = b }
      this.have[k] += this.re[k].into(mono, this.out[k], this.have[k])
    }
    while (this.have[0] >= BLOCK) {
      const mic = this.take(0)
      const remote = this.take(1)
      this.port.postMessage({ mic, remote, live: this.live }, [mic.buffer, remote.buffer])
      this.live = [false, false]
    }
    return true
  }

  private take(k: number): Float32Array<ArrayBuffer> {
    const block = this.out[k].slice(0, BLOCK)
    this.out[k].copyWithin(0, BLOCK, this.have[k])
    this.have[k] -= BLOCK
    return block
  }
}

registerProcessor('cicada-capture', Capture)
