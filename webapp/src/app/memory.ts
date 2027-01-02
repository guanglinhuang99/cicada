import { engines } from '../core/engines.ts'
import { log } from '../core/log.ts'

export interface Sample { at: number; page?: number; asr: number; voice: number }

const TICK = 10000
const JUMP = 100e6
const OFTEN = 600000

const mb = (n: number): number => Math.round(n / 1e6)
const total = (s: Sample): number => (s.page ?? 0) + s.asr + s.voice
export const sampleText = (s: Sample): string => `${mb(total(s))} MB：网页 ${s.page === undefined ? '读不到' : mb(s.page)}，识别 ${mb(s.asr)}，声纹 ${mb(s.voice)}`

let peak: Sample | undefined
let noted: Sample | undefined

function take(): Sample {
  const s: Sample = { at: Date.now(), page: (performance as Performance & { memory?: { usedJSHeapSize: number } }).memory?.usedJSHeapSize, ...engines.now() }
  if (!peak || total(s) > total(peak)) peak = s
  return s
}

export function watchMemory(busy: () => boolean): void {
  const look = (): void => {
    const s = take()
    if (noted && Math.abs(total(s) - total(noted)) < JUMP && !(busy() && s.at - noted.at >= OFTEN)) return
    noted = s
    log.note(`内存 ${sampleText(s)}`)
  }
  engines.onChange(look)
  setInterval(look, TICK)
  look()
}

export function memoryText(stamp: (at: number) => string): string {
  const now = take()
  return `内存：现在 ${sampleText(now)}；打开以来最高 ${sampleText(peak!)}（${stamp(peak!.at)}）`
}
