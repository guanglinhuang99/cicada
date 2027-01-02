import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Cat, type Mood } from './Cat.tsx'
import { useFrames } from './frames.ts'

const SIZE = 112
const MOTES = [[90, 236, 2.2, 11], [215, 204, 1.6, 14], [342, 246, 2.6, 12], [455, 190, 1.5, 16], [520, 232, 2, 13], [650, 210, 1.7, 15], [705, 250, 2.4, 10]] as const

function bend(): string {
  const c = document.createElement('canvas')
  c.width = c.height = SIZE
  const x = c.getContext('2d')!
  const d = x.createImageData(SIZE, SIZE)
  for (let j = 0; j < SIZE; j++) for (let i = 0; i < SIZE; i++) {
    const u = (i - 55.5) / 56
    const v = (j - 55.5) / 56
    const r = Math.hypot(u, v)
    const k = r < 1 ? r ** 4 : 0
    d.data.set([128 - u * k * 127, 128 - v * k * 127, 128, 255], (j * SIZE + i) * 4)
  }
  x.putImageData(d, 0, 0)
  return c.toDataURL()
}

const TRICKS: Mood[] = ['done', 'speak', 'think', 'catch', 'wave']

export function Hero({ title, mood = 'idle', children }: { title: string[]; mood?: Mood; children?: ReactNode }) {
  const [trick, setTrick] = useState<Mood | undefined>('wave')
  const turn = useRef(0)
  const land = useRef<SVGSVGElement>(null)
  useFrames(land)
  useEffect(() => { if (!trick) return; const t = setTimeout(() => setTrick(undefined), 2700); return () => clearTimeout(t) }, [trick])
  const lens = useRef<HTMLDivElement>(null)
  const map = useRef<SVGFEImageElement>(null)
  useEffect(() => { map.current?.setAttribute('href', bend()) }, [])
  const move = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType !== 'mouse' || !lens.current) return
    const r = e.currentTarget.getBoundingClientRect()
    const [x, y] = [(e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height]
    e.currentTarget.style.setProperty('--px', (x - 0.5).toFixed(3))
    e.currentTarget.style.setProperty('--py', (y - 0.5).toFixed(3))
    lens.current.style.left = `${e.clientX - r.left - SIZE / 2}px`
    lens.current.style.top = `${e.clientY - r.top - SIZE / 2}px`
  }
  return (
    <div className="hero" onPointerMove={move}>
      <svg className="land" ref={land} viewBox="0 0 960 308" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
        <defs>
          <linearGradient id="sky" x2="0" y2="1"><stop stopColor="#E3B48C" /><stop offset=".55" stopColor="#F0CDA6" /><stop offset="1" stopColor="#FBEBD3" /></linearGradient>
          <linearGradient id="far" x2="0" y2="1"><stop stopColor="#EBC199" /><stop offset="1" stopColor="#DBA67A" /></linearGradient>
          <linearGradient id="near" x2="0" y2="1"><stop stopColor="#D9A377" /><stop offset="1" stopColor="#BF875C" /></linearGradient>
          <filter id="bend" x="0" y="0" width="100%" height="100%" colorInterpolationFilters="sRGB"><feImage ref={map} x="0" y="0" width={SIZE} height={SIZE} preserveAspectRatio="none" result="m" /><feDisplacementMap in="SourceGraphic" in2="m" scale="62" xChannelSelector="R" yChannelSelector="G" /></filter>
        </defs>
        <rect width="960" height="308" fill="url(#sky)" /><g className="sun"><circle className="halo" cx="560" cy="112" r="38" /><circle className="halo" cx="560" cy="112" r="38" /><circle cx="560" cy="112" r="38" fill="#FFF9EC" /></g>
        <path className="hill" d="M-60 210C80 120 210 150 330 196S560 120 700 164 920 130 1040 186V330H-60z" fill="url(#far)" opacity=".75" />
        <path className="hill" d="M-60 246C90 180 250 236 400 232S640 178 780 214 960 222 1040 206V330H-60z" fill="url(#far)" />
        <path className="hill" d="M-60 282C120 226 260 268 440 270S740 236 1040 268V330H-60z" fill="url(#near)" />
        {MOTES.map(([x, y, r, s], i) => <circle className="mote" key={i} cx={x} cy={y} r={r} style={{ animationDuration: `${s}s`, animationDelay: `${-i * 1.7}s` }} />)}
      </svg>
      <h1 aria-label={title.join('')}>{title.map((part, k) => <span className="part" key={part} aria-hidden="true">{[...part].map((c, i) => <span key={i} style={{ animationDelay: `${(k * 3 + i) * 0.045}s` }}>{c}</span>)}</span>)}</h1>
      <div className="lens" ref={lens} />
      <span className="cat" onClick={() => setTrick(TRICKS[turn.current++ % TRICKS.length])}><Cat mood={trick ?? mood} /></span>
      {children}
    </div>
  )
}
