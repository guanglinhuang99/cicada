export const BINS = 80
const FRAME = 400
const SHIFT = 160
const NFFT = 512
const COLS = NFFT / 2 + 1
export const MIN_SECONDS = 0.5
export const MAX_SECONDS = 20

const window_ = Float64Array.from({ length: FRAME }, (_, i) =>
  Math.pow(0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (FRAME - 1)), 0.85))

const banks = (() => {
  const mel = (f: number) => 1127 * Math.log(1 + f / 700)
  const lo = mel(20)
  const delta = (mel(8000) - lo) / (BINS + 1)
  return Array.from({ length: BINS }, (_, m) => {
    const left = lo + m * delta
    const center = left + delta
    const right = center + delta
    const w: [number, number][] = []
    for (let k = 0; k < NFFT / 2; k++) {
      const x = mel((k * 16000) / NFFT)
      const v = Math.min((x - left) / (center - left), (right - x) / (right - center))
      if (v > 0) w.push([k, v])
    }
    return w
  })
})()

const twiddle = Array.from({ length: NFFT / 2 }, (_, k) =>
  [Math.cos((-2 * Math.PI * k) / NFFT), Math.sin((-2 * Math.PI * k) / NFFT)] as const)

function fft(re: Float64Array, im: Float64Array): void {
  for (let i = 1, j = 0; i < NFFT; i++) {
    let bit = NFFT >> 1
    for (; j & bit; bit >>= 1) j ^= bit
    j ^= bit
    if (i < j) {
      const r = re[i]; re[i] = re[j]; re[j] = r
      const m = im[i]; im[i] = im[j]; im[j] = m
    }
  }
  for (let len = 2; len <= NFFT; len <<= 1) {
    const step = NFFT / len
    for (let i = 0; i < NFFT; i += len) {
      for (let k = 0; k < len / 2; k++) {
        const [c, s] = twiddle[k * step]
        const a = i + k
        const b = a + len / 2
        const tr = re[b] * c - im[b] * s
        const ti = re[b] * s + im[b] * c
        re[b] = re[a] - tr; im[b] = im[a] - ti
        re[a] += tr; im[a] += ti
      }
    }
  }
}

export function fbank(pcm: Float32Array): Float32Array | null {
  if (pcm.length < MIN_SECONDS * 16000) return null
  const n = Math.min(pcm.length, MAX_SECONDS * 16000)
  const frames = 1 + Math.floor((n - FRAME) / SHIFT)
  if (frames < 48) return null
  const out = new Float32Array(frames * BINS)
  const re = new Float64Array(NFFT)
  const im = new Float64Array(NFFT)
  const power = new Float64Array(COLS)
  const x = new Float64Array(FRAME)
  for (let f = 0; f < frames; f++) {
    const start = f * SHIFT
    let mean = 0
    for (let i = 0; i < FRAME; i++) mean += pcm[start + i] * 32768
    mean /= FRAME
    for (let i = 0; i < FRAME; i++) x[i] = pcm[start + i] * 32768 - mean
    for (let i = FRAME - 1; i > 0; i--) x[i] -= 0.97 * x[i - 1]
    x[0] -= 0.97 * x[0]
    re.fill(0); im.fill(0)
    for (let i = 0; i < FRAME; i++) re[i] = x[i] * window_[i]
    fft(re, im)
    for (let k = 0; k < COLS; k++) power[k] = re[k] * re[k] + im[k] * im[k]
    for (let b = 0; b < BINS; b++) {
      let e = 0
      for (const [k, w] of banks[b]) e += w * power[k]
      out[f * BINS + b] = Math.log(Math.max(e, 1.1920929e-7))
    }
  }
  for (let b = 0; b < BINS; b++) {
    let sum = 0
    for (let f = 0; f < frames; f++) sum += out[f * BINS + b]
    const m = sum / frames
    for (let f = 0; f < frames; f++) out[f * BINS + b] -= m
  }
  return out
}
