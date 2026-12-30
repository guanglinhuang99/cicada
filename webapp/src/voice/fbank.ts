import { BINS, FRAME, SHIFT, banks, logMel } from '../audio/mel.ts'

export { BINS }
export const MIN_SECONDS = 0.5
export const MAX_SECONDS = 20
const BANKS = banks(8000)

const MUTE = 160
const quiet = (v: number): boolean => Math.abs(v) < 5e-5

function heard(pcm: Float32Array): Float32Array {
  const out = new Float32Array(pcm.length)
  let n = 0
  for (let i = 0; i < pcm.length;) {
    let k = i
    while (k < pcm.length && quiet(pcm[k])) k++
    if (k - i < MUTE) { while (k < pcm.length && !quiet(pcm[k])) k++; out.set(pcm.subarray(i, k), n); n += k - i }
    i = k
  }
  return out.subarray(0, n)
}

export function fbank(all: Float32Array): Float32Array | null {
  const pcm = heard(all)
  if (pcm.length < MIN_SECONDS * 16000) return null
  const n = Math.min(pcm.length, MAX_SECONDS * 16000)
  const frames = 1 + Math.floor((n - FRAME) / SHIFT)
  if (frames < 48) return null
  const out = new Float32Array(frames * BINS)
  for (let f = 0; f < frames; f++) logMel(pcm, f * SHIFT, 32768, BANKS, out, f * BINS)
  for (let b = 0; b < BINS; b++) {
    let sum = 0
    for (let f = 0; f < frames; f++) sum += out[f * BINS + b]
    const m = sum / frames
    for (let f = 0; f < frames; f++) out[f * BINS + b] -= m
  }
  return out
}
