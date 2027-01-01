import type { InferenceSession } from 'onnxruntime-web'
import { divide } from './pieces.ts'

const LARGE = 1024
const text = new TextEncoder()

export interface Field { no: number; wire: number; from: number; at: number; to: number }

function varint(b: Uint8Array, at: number): [value: number, next: number] {
  let value = 0
  for (let scale = 1; ; scale *= 128) {
    if (at >= b.length) throw new Error('模型文件不完整')
    const x = b[at++]
    value += (x & 127) * scale
    if (x < 128) return [value, at]
  }
}

export function* fields(b: Uint8Array, at: number, end: number): Generator<Field> {
  while (at < end) {
    const from = at
    const [tag, body] = varint(b, at)
    const wire = tag & 7
    let start = body
    let to: number
    if (wire === 0) to = varint(b, body)[1]
    else if (wire === 1) to = body + 8
    else if (wire === 5) to = body + 4
    else if (wire === 2) { const [size, next] = varint(b, body); start = next; to = next + size } else throw new Error('模型文件的格式不对')
    if (to > end) throw new Error('模型文件不完整')
    yield { no: Math.floor(tag / 8), wire, from, at: start, to }
    at = to
  }
}

const number = (n: number): number[] => { const out: number[] = []; for (; n > 127; n = Math.floor(n / 128)) out.push((n % 128) | 128); out.push(n); return out }
export const sized = (no: number, parts: Uint8Array[]): Uint8Array[] => [Uint8Array.from([...number(no * 8 + 2), ...number(parts.reduce((n, p) => n + p.length, 0))]), ...parts]
const entry = (key: string, value: string): Uint8Array[] => sized(13, [...sized(1, [text.encode(key)]), ...sized(2, [text.encode(value)])])

function swap(b: Uint8Array, f: Field, no: number, change: (x: Field) => Uint8Array[] | undefined): Uint8Array[] {
  const out: Uint8Array[] = []
  for (const x of fields(b, f.at, f.to)) out.push(...(x.no === no && x.wire === 2 && change(x) || [b.subarray(x.from, x.to)]))
  return out
}

export function joined(parts: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
  let at = 0
  for (const p of parts) { out.set(p, at); at += p.length }
  return out
}

export function outside(b: Uint8Array, path: string): Uint8Array {
  const tensor = (t: Field) => {
    const raw = [...fields(b, t.at, t.to)].find(x => x.no === 9)
    if (!raw || raw.to - raw.at < LARGE) return undefined
    const kept = swap(b, t, 9, () => [new Uint8Array()])
    return sized(5, [...kept, ...entry('location', path), ...entry('offset', String(raw.at)), ...entry('length', String(raw.to - raw.at)), Uint8Array.from([14 * 8, 1])])
  }
  return joined(swap(b, { no: 0, wire: 2, from: 0, at: 0, to: b.length }, 7, g => sized(7, swap(b, g, 5, tensor))))
}

type Runtime = Pick<typeof import('onnxruntime-web'), 'InferenceSession'>
const PATH = 'weights'

const create = (ort: Runtime, model: Uint8Array, data: Uint8Array) => ort.InferenceSession.create(model, { executionProviders: ['wasm'], logSeverityLevel: 3, externalData: [{ path: PATH, data }] })

export const openModel = (ort: Runtime, b: Uint8Array): Promise<InferenceSession> => create(ort, outside(b, PATH), b)

export async function openInPieces(ort: Runtime, b: Uint8Array): Promise<{ front: InferenceSession; encoder: InferenceSession }> {
  const { front, rest } = divide(outside(b, PATH))
  return { front: await create(ort, front, b), encoder: await create(ort, rest, b) }
}

export const release = (b: ArrayBufferView): void => { (b.buffer as ArrayBuffer & { transfer?(size: number): ArrayBuffer }).transfer?.(0) }
