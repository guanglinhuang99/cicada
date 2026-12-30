export type Json = null | boolean | number | string | Json[] | { [k: string]: Json | undefined }
export type Obj = Record<string, unknown>

const ESC: Record<string, string> = { '"': '\\"', '\\': '\\\\', '/': '\\/', '\n': '\\n', '\r': '\\r', '\t': '\\t', '\b': '\\b', '\f': '\\f' }

function quote(s: string): string {
  let out = '"'
  for (const c of s) out += ESC[c] ?? (c < ' ' ? '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0') : c)
  return out + '"'
}

export function writeJson(v: unknown, pretty = true, depth = 0): string {
  const pad = pretty ? '\n' + '  '.repeat(depth + 1) : ''
  const end = pretty ? '\n' + '  '.repeat(depth) : ''
  if (v === null || v === undefined) return 'null'
  if (typeof v === 'boolean') return String(v)
  if (typeof v === 'number') return Number.isFinite(v) ? String(v) : '0'
  if (typeof v === 'string') return quote(v)
  if (Array.isArray(v)) {
    if (!v.length) return pretty ? '[\n' + end + ']' : '[]'
    return '[' + v.map(x => pad + writeJson(x, pretty, depth + 1)).join(',') + end + ']'
  }
  const items = Object.entries(v as Obj).filter(([, x]) => x !== null && x !== undefined).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
  if (!items.length) return pretty ? '{\n' + end + '}' : '{}'
  return '{' + items.map(([k, x]) => pad + quote(k) + (pretty ? ' : ' : ':') + writeJson(x, pretty, depth + 1)).join(',') + end + '}'
}

export const str = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined)
export const bool = (v: unknown): boolean | undefined => (typeof v === 'boolean' ? v : undefined)
export const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : [])
export const obj = (v: unknown): Obj | undefined => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Obj) : undefined)
export const objs = (v: unknown): Obj[] => arr(v).map(obj).filter((x): x is Obj => !!x)
export const strs = (v: unknown): string[] => arr(v).filter((x): x is string => typeof x === 'string')
export function num(v: unknown): number | undefined {
  if (typeof v === 'number') return v
  if (typeof v === 'string' && v.trim() && Number.isFinite(Number(v))) return Number(v)
  return undefined
}

export function parseObject(text: string): Obj | undefined {
  const a = text.indexOf('{')
  const b = text.lastIndexOf('}')
  if (a < 0 || b <= a) return undefined
  try { return obj(JSON.parse(text.slice(a, b + 1).replace(/([{,]\s*")\.(?=\w+"\s*:)/g, '$1'))) } catch { return undefined }
}
