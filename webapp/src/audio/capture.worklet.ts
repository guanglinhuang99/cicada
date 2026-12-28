import { Resampler } from './resample.ts'

declare const sampleRate: number
declare const registerProcessor: (name: string, c: unknown) => void
declare class AudioWorkletProcessor { port: MessagePort }

const BLOCK = 640

class Capture extends AudioWorkletProcessor {
  private re = [new Resampler(sampleRate), new Resampler(sampleRate)]
  private out: number[][] = [[], []]
  private live = [false, false]
  private quiet = new Float32Array(128)

  process(inputs: Float32Array[][]): boolean {
    const n = inputs.find(i => i.length)?.[0].length ?? 128
    for (let k = 0; k < 2; k++) {
      const ch = inputs[k] ?? []
      let mono = this.quiet.length === n ? this.quiet : new Float32Array(n)
      if (ch.length === 1) mono = ch[0] as Float32Array<ArrayBuffer>
      else if (ch.length > 1) { mono = new Float32Array(n); for (const c of ch) for (let i = 0; i < n; i++) mono[i] += c[i] / ch.length }
      if (ch.length) this.live[k] = true
      for (const v of this.re[k].push(mono)) this.out[k].push(v)
    }
    while (this.out[0].length >= BLOCK) {
      const mic = Float32Array.from(this.out[0].splice(0, BLOCK))
      const remote = Float32Array.from(this.out[1].splice(0, BLOCK))
      this.port.postMessage({ mic, remote, live: this.live }, [mic.buffer, remote.buffer])
      this.live = [false, false]
    }
    return true
  }
}

registerProcessor('cicada-capture', Capture)
