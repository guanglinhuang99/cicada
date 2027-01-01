const TABLE = Uint32Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n })

function crc32(b: Uint8Array): number {
  let c = 0xffffffff
  for (const x of b) c = TABLE[(c ^ x) & 255] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

export function zip(files: [string, string | Uint8Array][]): Uint8Array<ArrayBuffer> {
  const enc = new TextEncoder()
  const parts: Uint8Array[] = []
  const central: Uint8Array[] = []
  let at = 0
  const u = (...v: [number, 2 | 4][]) => { const d = new DataView(new ArrayBuffer(v.reduce((n, x) => n + x[1], 0))); let o = 0; for (const [n, w] of v) { if (w === 2) d.setUint16(o, n, true); else d.setUint32(o, n, true); o += w } return new Uint8Array(d.buffer) }
  for (const [name, text] of files) {
    const n = enc.encode(name)
    const b = typeof text === 'string' ? enc.encode(text) : text
    const same: [number, 2 | 4][] = [[20, 2], [0x800, 2], [0, 2], [0, 2], [0x21, 2], [crc32(b), 4], [b.length, 4], [b.length, 4], [n.length, 2], [0, 2]]
    parts.push(u([0x04034b50, 4], ...same), n, b)
    central.push(u([0x02014b50, 4], [20, 2], ...same, [0, 2], [0, 2], [0, 2], [0, 4], [at, 4]), n)
    at += 30 + n.length + b.length
  }
  const size = central.reduce((n, p) => n + p.length, 0)
  const all = [...parts, ...central, u([0x06054b50, 4], [0, 2], [0, 2], [files.length, 2], [files.length, 2], [size, 4], [at, 4], [0, 2])]
  const out = new Uint8Array(all.reduce((n, p) => n + p.length, 0))
  let o = 0
  for (const p of all) { out.set(p, o); o += p.length }
  return out
}

async function inflate(b: Uint8Array<ArrayBuffer>): Promise<Uint8Array<ArrayBuffer>> {
  return new Uint8Array(await new Response(new Blob([b]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer())
}

export async function unzip(b: Uint8Array<ArrayBuffer>, want: (name: string) => boolean): Promise<Map<string, Uint8Array<ArrayBuffer>>> {
  const d = new DataView(b.buffer, b.byteOffset, b.byteLength)
  let end = b.length - 22
  while (end >= 0 && d.getUint32(end, true) !== 0x06054b50) end--
  if (end < 0) throw new Error('不是 zip 文件')
  const out = new Map<string, Uint8Array<ArrayBuffer>>()
  let at = d.getUint32(end + 16, true)
  for (let i = d.getUint16(end + 10, true); i > 0; i--) {
    const [method, size, name, extra, note, from] = [d.getUint16(at + 10, true), d.getUint32(at + 20, true), d.getUint16(at + 28, true), d.getUint16(at + 30, true), d.getUint16(at + 32, true), d.getUint32(at + 42, true)]
    const path = new TextDecoder().decode(b.subarray(at + 46, at + 46 + name))
    if (want(path)) {
      const start = from + 30 + d.getUint16(from + 26, true) + d.getUint16(from + 28, true)
      const data = b.slice(start, start + size)
      out.set(path, method ? await inflate(data) : data)
    }
    at += 46 + name + extra + note
  }
  return out
}
