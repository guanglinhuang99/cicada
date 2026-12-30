import { useEffect, useLayoutEffect, useRef } from 'react'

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
export const Dial = ({ value }: { value?: number }) => (
  <span className={`dial ${value === undefined ? 'going' : ''}`} aria-hidden="true">
    <svg viewBox="0 0 100 100"><circle cx="50" cy="50" r={R} /><circle className="arc" cx="50" cy="50" r={R} strokeDasharray={LENGTH} strokeDashoffset={LENGTH * (1 - (value ?? 0.28))} transform="rotate(-90 50 50)" /></svg>
    {value !== undefined && <b><Roll text={String(Math.round(value * 100))} /><small>%</small></b>}
  </span>
)
