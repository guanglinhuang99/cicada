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
  private pos: number

  constructor(from: number, to = RATE) {
    this.ratio = from / to
    const { half, table } = kernel(this.ratio)
    this.half = half
    this.table = table
    this.buf = new Float32Array(half - 1)
    this.pos = half - 1
  }

  push(x: Float32Array): Float32Array<ArrayBuffer> {
    if (this.ratio === 1) return Float32Array.from(x)
    const { half, table } = this
    const width = half * 2
    const buf = new Float32Array(this.buf.length + x.length)
    buf.set(this.buf)
    buf.set(x, this.buf.length)
    const out: number[] = []
    while (Math.floor(this.pos) + half < buf.length) {
      const i = Math.floor(this.pos)
      const row = Math.round((this.pos - i) * PHASES) * width
      const at = i - half + 1
      let s = 0
      for (let k = 0; k < width; k++) s += buf[at + k] * table[row + k]
      out.push(s)
      this.pos += this.ratio
    }
    const drop = Math.max(0, Math.floor(this.pos) - half + 1)
    this.buf = buf.slice(drop)
    this.pos -= drop
    return Float32Array.from(out)
  }

  flush(): Float32Array<ArrayBuffer> { return this.push(new Float32Array(this.half)) }
}
