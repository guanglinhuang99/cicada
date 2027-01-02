import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { Cat, type Mood } from './Cat.tsx'

export function Thumb() {
  const ref = useRef<HTMLElement>(null)
  useLayoutEffect(() => {
    const i = ref.current!
    const g = i.parentElement!
    const place = () => {
      const b = g.querySelector<HTMLElement>(':scope > [aria-pressed=true], :scope > [aria-current=true]')
      i.style.opacity = b ? '1' : '0'
      if (b) Object.assign(i.style, { width: `${b.offsetWidth}px`, height: `${b.offsetHeight}px`, transform: `translate(${b.offsetLeft}px,${b.offsetTop}px)` })
    }
    place()
    const f = requestAnimationFrame(() => { i.dataset.on = '' })
    const o = new ResizeObserver(place)
    o.observe(g)
    return () => { cancelAnimationFrame(f); o.disconnect() }
  })
  return <i ref={ref} className="thumb" aria-hidden="true" />
}

export const Roll = ({ text }: { text: string }) => <span className="roll">{[...text].map((c, i) => <span key={`${text.length - i}${c}`}>{c}</span>)}</span>

const STEP = 7
function bars(c: HTMLCanvasElement, heights: (n: number) => ArrayLike<number>, paint: (i: number, n: number) => string): void {
  const w = c.clientWidth
  const h = c.clientHeight
  if (!w || !h) return
  const d = Math.min(2, devicePixelRatio || 1)
  if (c.width !== Math.round(w * d) || c.height !== Math.round(h * d)) { c.width = Math.round(w * d); c.height = Math.round(h * d) }
  const g = c.getContext('2d')!
  const n = Math.floor(w / STEP)
  const v = heights(n)
  g.clearRect(0, 0, c.width, c.height)
  for (let i = 0; i < n; i++) {
    const y = Math.max(3, (v[i] ?? 0) * h) * d
    g.fillStyle = paint(i, n)
    g.beginPath()
    g.roundRect(i * STEP * d, (c.height - y) / 2, 3.4 * d, y, 3 * d)
    g.fill()
  }
}

export function Wave({ read, className = '' }: { read: () => number; className?: string }) {
  const ref = useRef<HTMLCanvasElement>(null)
  const now = useRef(read)
  now.current = read
  useEffect(() => {
    const past: number[] = []
    const t = setInterval(() => {
      const c = ref.current
      if (!c) return
      past.push(now.current())
      if (past.length > 400) past.splice(0, 200)
      const css = getComputedStyle(c)
      const [ink, tip] = [css.color, css.getPropertyValue('--tip').trim() || css.color]
      bars(c, n => Array.from({ length: n }, (_, i) => past[past.length - n + i] ?? 0), (i, n) => (i / n > 0.86 ? tip : ink))
    }, 80)
    return () => clearInterval(t)
  }, [])
  return <canvas ref={ref} className={`wave ${className}`} aria-hidden="true" />
}

export function Track({ heights, at }: { heights: (n: number) => ArrayLike<number>; at: number }) {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const c = ref.current!
    const draw = () => { const css = getComputedStyle(c); const [ink, rest] = [css.color, css.getPropertyValue('--rest').trim()]; bars(c, heights, (i, n) => (i / n < at ? ink : rest)) }
    draw()
    const o = new ResizeObserver(draw)
    o.observe(c)
    return () => o.disconnect()
  }, [heights, at])
  return <canvas ref={ref} className="wave" aria-hidden="true" />
}

const R = 38
const LENGTH = 2 * Math.PI * R
export const Dial = ({ value, mood = 'write' }: { value?: number; mood?: Mood }) => (
  <span className={`dial ${value === undefined ? 'going' : ''}`} aria-hidden="true">
    <Cat mood={mood} />
    <svg viewBox="0 0 100 100"><circle cx="50" cy="50" r={R} /><circle className="arc" cx="50" cy="50" r={R} strokeDasharray={LENGTH} strokeDashoffset={LENGTH * (1 - (value ?? 0.28))} transform="rotate(-90 50 50)" /></svg>
    {value !== undefined && <b><Roll text={String(Math.round(value * 100))} /><small>%</small></b>}
  </span>
)

export const Empty = ({ mood, children }: { mood: Mood; children: ReactNode }) => <div className="empty with-cat"><Cat mood={mood} size={132} /><p>{children}</p></div>

export function useCheer(on: boolean, ms = 2800): boolean {
  const [cheer, setCheer] = useState(false)
  const was = useRef(on)
  useEffect(() => {
    if (was.current === on) return
    was.current = on
    setCheer(!on)
    if (on) return
    const t = setTimeout(() => setCheer(false), ms)
    return () => clearTimeout(t)
  }, [on])
  return cheer && !on
}

const PRESS = '.primary,.new,.listen,.round,.tile,.choice,.danger'
const TILT = '.tile,.choice'
const calm = () => matchMedia('(prefers-reduced-motion:reduce)').matches

export function useTouch(): void {
  useEffect(() => {
    let over: HTMLElement | null = null
    const near = (e: PointerEvent, what: string) => (e.target instanceof Element ? e.target.closest<HTMLElement>(what) : null)
    const leave = () => { for (const k of ['--rx', '--ry']) over?.style.removeProperty(k); over = null }
    const down = (e: PointerEvent) => {
      if (calm()) return
      const tick = near(e, '.tick[aria-checked=false]')
      if (tick) tick.animate([{ opacity: 1, transform: 'scale(.3)' }, { opacity: 1, offset: 0.55 }, { opacity: 0, transform: 'scale(1.25)' }], { duration: 620, easing: 'cubic-bezier(.22,1,.36,1)', pseudoElement: '::before' })
      const b = near(e, PRESS)
      if (!b || b.matches(':disabled')) return
      const r = b.getBoundingClientRect()
      b.style.setProperty('--x', `${e.clientX - r.left}px`)
      b.style.setProperty('--y', `${e.clientY - r.top}px`)
      b.style.setProperty('--d', `${2 * Math.hypot(r.width, r.height)}px`)
      b.animate([{ opacity: 0.3, transform: 'translate(-50%,-50%) scale(0)' }, { opacity: 0, transform: 'translate(-50%,-50%) scale(1)' }], { duration: 760, easing: 'cubic-bezier(.22,1,.36,1)', pseudoElement: '::after' })
    }
    const move = (e: PointerEvent) => {
      if (e.pointerType !== 'mouse') return
      const b = near(e, TILT)
      if (b !== over) leave()
      if (!b || calm()) return
      over = b
      const r = b.getBoundingClientRect()
      const [x, y] = [(e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height]
      b.style.setProperty('--mx', `${(x * 100).toFixed(1)}%`)
      b.style.setProperty('--my', `${(y * 100).toFixed(1)}%`)
      b.style.setProperty('--rx', `${((0.5 - y) * 9).toFixed(2)}deg`)
      b.style.setProperty('--ry', `${((x - 0.5) * 11).toFixed(2)}deg`)
    }
    addEventListener('pointerdown', down)
    addEventListener('pointermove', move, { passive: true })
    document.documentElement.addEventListener('pointerleave', leave)
    return () => { removeEventListener('pointerdown', down); removeEventListener('pointermove', move); document.documentElement.removeEventListener('pointerleave', leave) }
  }, [])
}
