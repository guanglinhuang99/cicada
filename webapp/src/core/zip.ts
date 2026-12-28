const TABLE = Uint32Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n })

function crc32(b: Uint8Array): number {
  let c = 0xffffffff
  for (const x of b) c = TABLE[(c ^ x) & 255] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

export function zip(files: [string, string][]): Uint8Array<ArrayBuffer> {
  const enc = new TextEncoder()
  const parts: Uint8Array[] = []
  const central: Uint8Array[] = []
  let at = 0
  const u = (...v: [number, 2 | 4][]) => { const d = new DataView(new ArrayBuffer(v.reduce((n, x) => n + x[1], 0))); let o = 0; for (const [n, w] of v) { if (w === 2) d.setUint16(o, n, true); else d.setUint32(o, n, true); o += w } return new Uint8Array(d.buffer) }
  for (const [name, text] of files) {
    const n = enc.encode(name)
    const b = enc.encode(text)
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
