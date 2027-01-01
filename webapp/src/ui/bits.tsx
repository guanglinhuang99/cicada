import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { AUTO, chineseName, SPOKEN } from '../core/languages.ts'
import { Thumb } from './motion.tsx'

const PATHS: Record<string, string> = {
  send: 'M12 19V5m-6 6 6-6 6 6', plus: 'M12 5v14M5 12h14', search: 'M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14ZM20 20l-4-4', import: 'M12 3v12m0 0 4-4m-4 4-4-4M5 20h14', gear: 'M4 7h9m5 0h2M4 17h2m5 0h9M15.5 9.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5ZM8.500 19.500a2.500 2.500 0 1 0 0-5 2.500 2.500 0 0 0 0 5Z',
  mic: 'M12 15a3 3 0 0 0 3-3V6a3 3 0 0 0-6 0v6a3 3 0 0 0 3 3Zm-6-4a6 6 0 0 0 12 0M12 17v4', micoff: 'M12 15a3 3 0 0 0 3-3V6a3 3 0 0 0-6 0v6a3 3 0 0 0 3 3Zm-6-4a6 6 0 0 0 12 0M12 17v4M4 4l16 16',
  speaker: 'M4 10v4h4l5 4V6L8 10H4Zm12-1a4 4 0 0 1 0 6m2.500-8.500a8 8 0 0 1 0 11', speakeroff: 'M4 10v4h4l5 4V6L8 10H4Zm12 0 5 5m0-5-5 5', pause: 'M8 5v14M16 5v14', play: 'M7 4.500v15l12-7.500-12-7.500Z', stop: 'M7 7h10v10H7z',
  close: 'M6 6l12 12M18 6 6 18', more: 'M5 12h.01M12 12h.01M19 12h.01', export: 'M12 15V3m0 0 4 4m-4-4L8 7M5 13v6h14v-6', edit: 'M4 20h4L19 9l-4-4L4 16v4Z', check: 'M5 12.500l4.500 4.500L19 7.500', trash: 'M5 7h14M10 7V4h4v3m-7 0 1 13h8l1-13', redo: 'M19 12a7 7 0 1 1-2-5l2 2m0-4v4h-4',
  left: 'M4 5h16v14H4zM10 5v14', right: 'M4 5h16v14H4zM14 5v14', full: 'M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5', pip: 'M4 5h16v14H4zM12 12h6v5h-6z', back: 'M15 5l-7 7 7 7', down: 'M6 9l6 6 6-6', up: 'M6 15l6-6 6 6', folder: 'M3 6h6l2 2h10v11H3z', undo: 'M8 5 4 9l4 4M4 9h10a5 5 0 0 1 0 10h-3', text: 'M4 6h16M4 12h16M4 18h10', chat: 'M4 5h16v11H9l-5 4V5Z', copy: 'M12 9h5a3 3 0 0 1 3 3v5a3 3 0 0 1-3 3h-5a3 3 0 0 1-3-3v-5a3 3 0 0 1 3-3ZM5 15V7a3 3 0 0 1 3-3h7', window: 'M6 5h12a3 3 0 0 1 3 3v8a3 3 0 0 1-3 3H6a3 3 0 0 1-3-3V8a3 3 0 0 1 3-3ZM3 10h18', globe: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18ZM3 12h18M12 3c3.500 3 3.500 15 0 18M12 3c-3.500 3-3.500 15 0 18',
  shield: 'M12 3 5 6v6c0 4.500 3 7.500 7 9 4-1.500 7-4.500 7-9V6z', pie: 'M12 3a9 9 0 1 0 9 9h-9zM16 3.500A9 9 0 0 1 20.500 8H16z', bank: 'M4 10 12 4l8 6zM6 10v8m4-8v8m4-8v8m4-8v8M4 20h16', trend: 'M4 17 9.500 11l4 4L20 7m-5 0h5v5', paper: 'M7 4h10v16H7zM10 8h4m-4 4h4', seed: 'M12 20v-8M12 12c0-4 3-6 7-6 0 4-3 6-7 6zM12 14c0-3-2.500-5-6-5 0 3 2.500 5 6 5z', none: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18ZM6 6l12 12',
  person: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8Zm-7 8a7 7 0 0 1 14 0',
}
export const Icon = ({ name, size = 16, fill }: { name: string; size?: number; fill?: boolean }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill={fill ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth={name === 'more' ? 3 : 1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={PATHS[name]} /></svg>
)

export const IconButton = ({ icon, label, onClick, on, disabled, className = '' }: { icon: string; label: string; onClick: (e: React.MouseEvent<HTMLButtonElement>) => void; on?: boolean; disabled?: boolean; className?: string }) => (
  <button type="button" className={`icon ${on ? 'on' : ''} ${className}`} title={label} aria-label={label} aria-pressed={on} disabled={disabled} onClick={onClick}><Icon name={icon} /></button>
)

export function Segmented<T extends string>({ value, options, onChange, label }: { value: T; options: [T, string][]; onChange: (v: T) => void; label: string }) {
  return <div className="seg" role="group" aria-label={label}><Thumb />{options.map(([v, t]) => <button type="button" key={v} aria-pressed={v === value} onClick={() => onChange(v)}>{t}</button>)}</div>
}

export const Toggle = ({ on, onChange, label, disabled }: { on: boolean; onChange: (v: boolean) => void; label: string; disabled?: boolean }) => (
  <button type="button" role="switch" aria-checked={on} aria-label={label} className="toggle" disabled={disabled} onClick={() => onChange(!on)}><i /></button>
)

export const Row = ({ title, help, children }: { title: ReactNode; help?: ReactNode; children?: ReactNode }) => (
  <div className="row"><div><div className="row-title">{title}</div>{help && <div className="help">{help}</div>}</div>{children && <div className="row-end">{children}</div>}</div>
)

export function Pop({ at, onClose, children, label, wide }: { at: DOMRect; onClose: () => void; children: ReactNode; label: string; wide?: boolean }) {
  const ref = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState<{ left: number; top: number }>()
  useLayoutEffect(() => {
    const el = ref.current!
    const place = () => {
      const { width, height } = el.getBoundingClientRect()
      const below = at.bottom + 6
      setPos({ left: Math.max(8, Math.min(at.left, innerWidth - width - 8)), top: below + height <= innerHeight - 8 ? below : Math.max(8, at.top - height - 6) })
    }
    place()
    const o = new ResizeObserver(place)
    o.observe(el)
    return () => o.disconnect()
  }, [at])
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null
    const first = ref.current?.querySelector<HTMLElement>('input,button,select,textarea')
    first?.focus({ preventScroll: true })
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); onClose() } }
    addEventListener('keydown', key, true)
    return () => { removeEventListener('keydown', key, true); before?.focus?.({ preventScroll: true }) }
  }, [])
  return <><div className="pop-back" onMouseDown={onClose} /><div ref={ref} role="dialog" aria-label={label} className={`pop ${wide ? 'wide' : ''}`} style={pos ? { left: pos.left, top: pos.top } : { visibility: 'hidden' }}>{children}</div></>
}

export function SpokenSelect({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return <select aria-label="会上说的语言" value={value} onChange={e => onChange(e.target.value)}><option value="">中文和英文</option>{SPOKEN.map(l => <option key={l} value={l}>{chineseName(l)}</option>)}<option value={AUTO}>自动识别</option></select>
}

export function Modal({ title, onClose, children, wide }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => { const d = ref.current!; d.showModal(); return () => d.close() }, [])
  return (
    <dialog ref={ref} className={wide ? 'wide' : ''} aria-label={title} onCancel={e => { e.preventDefault(); onClose() }} onMouseDown={e => { if (e.target === ref.current) onClose() }}>
      <div className="modal"><header><h2>{title}</h2><IconButton icon="close" label="关闭" onClick={onClose} /></header>{children}</div>
    </dialog>
  )
}

export function Confirm({ title, text, action, onYes, onClose, danger = true }: { title: string; text: ReactNode; action: string; onYes: () => void; onClose: () => void; danger?: boolean }) {
  return <Modal title={title} onClose={onClose}><p className="body">{text}</p><footer><button type="button" onClick={onClose}>取消</button><button type="button" className={danger ? 'danger' : 'primary'} onClick={() => { onClose(); onYes() }}>{action}</button></footer></Modal>
}

export function pick(accept: string, onFiles: (f: File[]) => void, o: { multiple?: boolean; folder?: boolean } = {}): void {
  const i = document.createElement('input')
  i.type = 'file'
  i.accept = accept
  i.multiple = !!o.multiple
  if (o.folder) i.webkitdirectory = true
  i.style.display = 'none'
  i.onchange = () => { const f = [...i.files ?? []]; i.remove(); if (f.length) onFiles(f) }
  i.oncancel = () => i.remove()
  document.body.append(i)
  i.click()
}

export function save(name: string, data: Blob | string, type = 'text/plain'): void {
  const url = URL.createObjectURL(typeof data === 'string' ? new Blob([data], { type: `${type};charset=utf-8` }) : data)
  const a = document.createElement('a')
  a.href = url
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 60000)
}

export const megabytes = (n: number): string => (n >= 1e9 ? `${(n / 1e9).toFixed(1)} GB` : `${n >= 1e7 ? Math.round(n / 1e6) : (n / 1e6).toFixed(1)} MB`)
