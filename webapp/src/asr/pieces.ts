import { fields, joined, sized, type Field } from './outside.ts'

// 整段录音的识别有两步最占内存：开头的卷积，和最细一层的注意力。
// 卷积单独成一个模型，按时间分块算；注意力的几个头改成一个接一个算。结果不变，只有卷积分块处有极小的舍入差。
export const FRONT = '/encoder_embed/Reshape_output_0'
const WEIGHTS = /^\/encoder\/0\/layers\.\d+\/self_attn_weights\//
const HEADS = 4

interface Node { raw: Uint8Array; name: string; op: string; in: string[]; out: string[]; inner: string[] }

const write = new TextEncoder()
const read = new TextDecoder()
const named = (no: number, s: string): Uint8Array[] => sized(no, [write.encode(s)])

function parse(b: Uint8Array, f: Field): Node {
  const n: Node = { raw: b.subarray(f.at, f.to), name: '', op: '', in: [], out: [], inner: [] }
  for (const x of fields(b, f.at, f.to)) {
    const s = () => read.decode(b.subarray(x.at, x.to))
    if (x.no === 1) n.in.push(s())
    else if (x.no === 2) n.out.push(s())
    else if (x.no === 3) n.name = s()
    else if (x.no === 4) n.op = s()
    else if (x.no === 5) for (const g of fields(b, x.at, x.to)) if (g.no === 6) for (const y of fields(b, g.at, g.to)) if (y.no === 1) { const k = parse(b, y); n.inner.push(...k.in, ...k.inner) }
  }
  return n
}

function made(op: string, name: string, inputs: string[], outputs: string[], axis: number): Node {
  const attribute = sized(5, [...named(1, 'axis'), Uint8Array.from([3 * 8, axis, 0xa0, 1, 2])])
  return { raw: joined([...inputs.flatMap(s => named(1, s)), ...outputs.flatMap(s => named(2, s)), ...named(3, name), ...named(4, op), ...attribute]), name, op, in: inputs, out: outputs, inner: [] }
}

function renamed(n: Node, to: (s: string) => string, name: string): Node {
  const [inputs, outputs] = [n.in.map(to), n.out.map(to)]
  const kept = [...fields(n.raw, 0, n.raw.length)].filter(x => x.no > 3).map(x => n.raw.subarray(x.from, x.to))
  return { ...n, raw: joined([...inputs.flatMap(s => named(1, s)), ...outputs.flatMap(s => named(2, s)), ...named(3, name), ...kept]), name, in: inputs, out: outputs }
}

function behind(nodes: Node[], ends: string[], stop: Set<string> = new Set()): Set<Node> {
  const from = new Map(nodes.flatMap(n => n.out.map(o => [o, n] as const)))
  const seen = new Set<Node>()
  const todo = [...ends]
  while (todo.length) {
    const s = todo.pop()!
    const n = stop.has(s) ? undefined : from.get(s)
    if (n && !seen.has(n)) { seen.add(n); todo.push(...n.in, ...n.inner) }
  }
  return seen
}

function oneByOne(nodes: Node[]): Node[] {
  const out: Node[] = []
  const layers = new Set(nodes.flatMap(n => WEIGHTS.exec(n.name) ?? []))
  if (!layers.size) throw new Error('识别模型的结构和预想的不一样')
  const moved = new Map<Node, Node[]>()
  const gone = new Set<Node>()
  for (const layer of layers) {
    const own = nodes.filter(n => n.name.startsWith(layer))
    const starts = own.filter(n => n.op === 'Transpose').map(n => n.out[0])
    const end = own.find(n => n.op === 'Softmax')
    if (starts.length !== 4 || !end) throw new Error('识别模型的结构和预想的不一样')
    const split = new Set(starts)
    for (const n of own) if (n.in.some(s => split.has(s))) for (const s of n.out) split.add(s)
    const body = own.filter(n => n.op !== 'Transpose' && split.has(n.out[0]))
    const at = (s: string, i: number) => (split.has(s) ? `${s}/head${i}` : s)
    const heads = Array.from({ length: HEADS }, (_, i) => i)
    moved.set(end, [
      ...starts.map(s => made('Split', `${s}/split`, [s], heads.map(i => at(s, i)), 0)),
      ...heads.flatMap(i => body.map(n => renamed(n, s => at(s, i), `${n.name}/head${i}`))),
      made('Concat', `${end.name}/concat`, heads.map(i => at(end.out[0], i)), end.out, 0),
    ])
    for (const n of body) gone.add(n)
  }
  for (const n of nodes) if (moved.has(n)) out.push(...moved.get(n)!); else if (!gone.has(n)) out.push(n)
  return out
}

const value = (no: number, name: string): Uint8Array[] =>
  sized(no, [...named(1, name), ...sized(2, sized(1, [Uint8Array.from([8, 1]), ...sized(2, ['one', 'time', 'wide'].flatMap(d => sized(1, named(2, d))))]))])

export function divide(b: Uint8Array): { front: Uint8Array; rest: Uint8Array } {
  const top = [...fields(b, 0, b.length)]
  const graph = top.find(x => x.no === 7)
  if (!graph) throw new Error('模型文件不完整')
  const inside = [...fields(b, graph.at, graph.to)]
  const nodes = inside.filter(x => x.no === 1).map(x => parse(b, x))
  const label = (x: Field, no: number) => { const f = [...fields(b, x.at, x.to)].find(y => y.no === no); return f ? read.decode(b.subarray(f.at, f.to)) : '' }
  const outputs = inside.filter(x => x.no === 12)
  const model = (list: Node[], ends: Uint8Array[], extra: Uint8Array[] = []) => {
    const used = new Set(list.flatMap(n => [...n.in, ...n.inner]))
    const kept = inside.filter(x => x.no === 5 ? used.has(label(x, 8)) : x.no === 11 ? used.has(label(x, 1)) : x.no === 2).map(x => b.subarray(x.from, x.to))
    const g = sized(7, [...list.flatMap(n => sized(1, [n.raw])), ...kept, ...extra, ...ends])
    return joined(top.flatMap(x => (x === graph ? g : [b.subarray(x.from, x.to)])))
  }
  const front = behind(nodes, [FRONT])
  const rest = behind(nodes, outputs.map(x => label(x, 1)), new Set([FRONT]))
  if (!front.size) throw new Error('识别模型的结构和预想的不一样')
  return {
    front: model(nodes.filter(n => front.has(n)), value(12, FRONT)),
    rest: model(oneByOne(nodes.filter(n => rest.has(n))), outputs.map(x => b.subarray(x.from, x.to)), value(11, FRONT)),
  }
}
