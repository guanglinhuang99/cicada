export interface ModelFile { file: string; name: string; bytes: number; download: number; sha256: string }

// A deployment can ship its own build of a local model (same parts, other weights) without touching the repository:
// VITE_LIVE_MODEL / VITE_FULL_MODEL = {"file":"…","bytes":…,"download":…,"sha256":"…"}, with the files under public/models.
export const own = (base: ModelFile, json?: string): ModelFile => (json ? { ...base, ...(JSON.parse(json) as Omit<ModelFile, 'name'>) } : base)

const live = own({ file: 'xasr-live-960.bin', name: '开会时识别', bytes: 169225972, download: 127.7e6, sha256: 'e7071643af21837e5f4fd15fe0c2882873d0ea9aca75bf021be48d3b01106d5c' }, import.meta.env?.VITE_LIVE_MODEL)
const full = own({ file: 'xasr-full.bin', name: '导入录音和重新转写', bytes: 177169228, download: 133.1e6, sha256: '8452dbfb4c2af340a370246c6f220c2819cdc08ba50dda193e3e768c8020250a' }, import.meta.env?.VITE_FULL_MODEL)

export const LIVE = live.file
export const FULL = full.file

export const MODELS: ModelFile[] = [live, full]

export const PARTS = ['encoder', 'decoder', 'joiner', 'tokens', 'vad'] as const
export type Part = (typeof PARTS)[number]

const RELEASE = 'https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/'
export const ORIGINS: Record<string, { archive: string; files: Partial<Record<Part, string>> }> = {
  [LIVE]: { archive: `${RELEASE}sherpa-onnx-x-asr-960ms-streaming-zipformer-transducer-zh-en-punct-int8-2026-06-05.tar.bz2`, files: { encoder: 'encoder.int8.onnx', decoder: 'decoder.onnx', joiner: 'joiner.int8.onnx', tokens: 'tokens.txt' } },
  [FULL]: { archive: `${RELEASE}sherpa-onnx-x-asr-zipformer-transducer-zh-en-punct-int8-2026-06-03.tar.bz2`, files: { encoder: 'encoder-epoch-99-avg-1.int8.onnx', decoder: 'decoder-epoch-99-avg-1.onnx', joiner: 'joiner-epoch-99-avg-1.int8.onnx', tokens: 'tokens.txt' } },
}
export const VAD_URL = 'https://raw.githubusercontent.com/snakers4/silero-vad/63d4a2a7bfce8cd9bb39ed8fa0afcb5236d73e01/src/silero_vad/data/silero_vad.onnx'

export function pack(parts: Partial<Record<Part, Uint8Array>>): Uint8Array {
  const list = PARTS.flatMap(k => (parts[k] ? [[k, parts[k].length] as const] : []))
  const head = new TextEncoder().encode(JSON.stringify(list))
  const out = new Uint8Array(4 + head.length + list.reduce((n, [, size]) => n + size, 0))
  new DataView(out.buffer).setUint32(0, head.length, true)
  out.set(head, 4)
  let at = 4 + head.length
  for (const [k, size] of list) { out.set(parts[k]!, at); at += size }
  return out
}

export function unpack(b: Uint8Array): Partial<Record<Part, Uint8Array>> {
  const n = new DataView(b.buffer, b.byteOffset).getUint32(0, true)
  let at = 4 + n
  const out: Partial<Record<Part, Uint8Array>> = {}
  for (const [k, size] of JSON.parse(new TextDecoder().decode(b.subarray(4, at))) as [Part, number][]) { out[k] = b.subarray(at, at + size); at += size }
  return out
}
