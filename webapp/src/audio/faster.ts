// 念得快一点而音调不变：一小窗一小窗地取声音，每次在附近找和上一窗接得最顺的位置再叠上去
export class Faster {
  private hop: number
  private reach: number
  private window: Float32Array
  private tail: Float32Array
  private input = new Float32Array(0)
  private at = 0
  private from = -1
  private speed: number

  constructor(speed: number, rate: number) {
    this.speed = speed
    this.hop = Math.round(rate * 0.02)
    this.reach = Math.round(rate * 0.01)
    this.window = Float32Array.from({ length: this.hop * 2 }, (_, i) => 0.5 - 0.5 * Math.cos((Math.PI * i) / this.hop))
    this.tail = new Float32Array(this.hop)
  }

  push(pcm: Float32Array, last = false): Float32Array {
    if (this.speed === 1) return pcm
    const { hop, reach, window } = this
    const all = new Float32Array(this.input.length + pcm.length + (last ? hop * 2 + reach : 0))
    all.set(this.input); all.set(pcm, this.input.length)
    const out: number[] = []
    const end = all.length - (last ? hop * 2 + reach : 0)
    while (Math.round(this.at) + reach + hop * 2 <= all.length && (!last || this.at < end)) {
      const here = this.from < 0 ? 0 : this.join(all, Math.round(this.at), this.from + hop)
      for (let i = 0; i < hop; i++) out.push(this.from < 0 ? all[here + i] : this.tail[i] + all[here + i] * window[i])
      for (let i = 0; i < hop; i++) this.tail[i] = all[here + hop + i] * window[hop + i]
      this.from = here
      this.at += hop * this.speed
    }
    const drop = Math.max(0, Math.min(this.from, Math.round(this.at) - reach))
    this.input = all.slice(drop)
    this.at -= drop
    this.from -= this.from < 0 ? 0 : drop
    return Float32Array.from(out)
  }

  private join(all: Float32Array, near: number, next: number): number {
    let best = near
    let top = -Infinity
    for (let k = Math.max(0, near - this.reach); k <= near + this.reach; k += 2) {
      let same = 0
      let size = 1e-6
      for (let i = 0; i < this.hop; i += 2) { same += all[k + i] * all[next + i]; size += all[k + i] ** 2 }
      const score = same / Math.sqrt(size)
      if (score > top) { top = score; best = k }
    }
    return best
  }
}
