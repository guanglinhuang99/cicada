export type Engine = 'asr' | 'voice'
export interface Used { asr: number; voice: number }

const using = new Map<object, { engine: Engine; bytes: number }>()
const listeners = new Set<() => void>()
const tell = (): void => { for (const f of listeners) f() }

export const engines = {
  used(owner: object, engine: Engine, bytes: number): void { using.set(owner, { engine, bytes }); tell() },
  gone(owner: object): void { if (using.delete(owner)) tell() },
  now(): Used { const u: Used = { asr: 0, voice: 0 }; for (const x of using.values()) u[x.engine] += x.bytes; return u },
  onChange(f: () => void): void { listeners.add(f) },
}

export function watchEngine(report: (bytes: number) => void): void {
  const made: WebAssembly.Memory[] = []
  const { Memory } = WebAssembly
  WebAssembly.Memory = class extends Memory { constructor(d: WebAssembly.MemoryDescriptor) { super(d); made.push(this) } }
  let said = 0
  setInterval(() => {
    const bytes = made.reduce((n, m) => n + m.buffer.byteLength, 0)
    if (bytes !== said) report(said = bytes)
  }, 500)
}
