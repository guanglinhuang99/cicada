export const RATE = 16000
const PHASES = 128
const ZEROS = 16

const kernels = new Map<number, { half: number; table: Float32Array }>()
function kernel(ratio: number): { half: number; table: Float32Array } {
  const known = kernels.get(ratio)
  if (known) return known
  const cut = Math.min(1, 1 / ratio) * 0.94
  const half = Math.ceil(ZEROS / cut)
  const width = half * 2
  const table = new Float32Array((PHASES + 1) * width)
  for (let p = 0; p <= PHASES; p++) {
    let sum = 0
    for (let i = 0; i < width; i++) {
      const x = i - half + 1 - p / PHASES
      const a = Math.PI * x * cut
      const w = Math.abs(x) >= half ? 0 : 0.42 + 0.5 * Math.cos((Math.PI * x) / half) + 0.08 * Math.cos((2 * Math.PI * x) / half)
      const v = (Math.abs(a) < 1e-9 ? 1 : Math.sin(a) / a) * w
      table[p * width + i] = v
      sum += v
    }
    for (let i = 0; i < width; i++) table[p * width + i] /= sum
  }
  const k = { half, table }
  kernels.set(ratio, k)
  return k
}

export class Resampler {
  private ratio: number
  private half: number
  private table: Float32Array
  private buf: Float32Array
  private n: number
  private pos: number

  constructor(from: number, to = RATE) {
    this.ratio = from / to
    const { half, table } = kernel(this.ratio)
    this.half = half
    this.table = table
    this.buf = new Float32Array(half * 2 + 1024)
    this.n = half - 1
    this.pos = half - 1
  }

  size(input: number): number { return this.ratio === 1 ? input : Math.ceil((this.n + input) / this.ratio) + 1 }

  into(x: Float32Array, out: Float32Array, at: number): number {
    if (this.ratio === 1) { out.set(x, at); return x.length }
    const { half, table } = this
    const width = half * 2
    if (this.n + x.length > this.buf.length) { const b = new Float32Array((this.n + x.length) * 2); b.set(this.buf.subarray(0, this.n)); this.buf = b }
    const { buf } = this
    buf.set(x, this.n)
    this.n += x.length
    let made = 0
    while (Math.floor(this.pos) + half < this.n) {
      const i = Math.floor(this.pos)
      const row = Math.round((this.pos - i) * PHASES) * width
      const from = i - half + 1
      let s = 0
      for (let k = 0; k < width; k++) s += buf[from + k] * table[row + k]
      out[at + made++] = s
      this.pos += this.ratio
    }
    const drop = Math.min(this.n, Math.max(0, Math.floor(this.pos) - half + 1))
    buf.copyWithin(0, drop, this.n)
    this.n -= drop
    this.pos -= drop
    return made
  }

  push(x: Float32Array): Float32Array<ArrayBuffer> {
    const out = new Float32Array(this.size(x.length))
    return out.slice(0, this.into(x, out, 0))
  }

  flush(): Float32Array<ArrayBuffer> { return this.push(new Float32Array(this.half)) }
}
