import { useEffect, type RefObject } from 'react'

const EVERY = 55
type Step = (ms: number, turn: number) => void
const steps = new Set<Step>()
let timer: ReturnType<typeof setInterval> | undefined
let turn = 0
let last = 0

function tick(): void {
  const now = performance.now()
  const ms = Math.min(now - last, 4 * EVERY)
  last = now
  turn++
  if (!document.hidden) for (const s of steps) s(ms, turn)
}

export function onFrame(step: Step): () => void {
  steps.add(step)
  if (timer === undefined) { last = performance.now(); timer = setInterval(tick, EVERY) }
  return () => { steps.delete(step); if (!steps.size) { clearInterval(timer); timer = undefined } }
}

export function useFrames(ref: RefObject<Element | null>, skip = 1, key?: unknown): void {
  useEffect(() => {
    const list = ref.current?.getAnimations({ subtree: true }).filter(a => a instanceof CSSAnimation) ?? []
    for (const a of list) a.pause()
    let owed = 0
    return onFrame((ms, n) => {
      owed += ms
      if (n % skip) return
      for (const a of list) if (a.playState === 'paused') a.currentTime = Number(a.currentTime ?? 0) + owed
      owed = 0
    })
  }, [skip, key])
}
