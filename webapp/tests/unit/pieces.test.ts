import { describe, expect, it } from 'vitest'
import { fields, joined, sized } from '../../src/asr/outside.ts'
import { FRONT, divide } from '../../src/asr/pieces.ts'
import { Features, encode, type FileParts, type Ort } from '../../src/asr/xasr.ts'

const enc = new TextEncoder()
const dec = new TextDecoder()
const text = (no: number, s: string) => sized(no, [enc.encode(s)])
const node = (op: string, name: string, from: string[], to: string[]) => sized(1, [...from.flatMap(s => text(1, s)), ...to.flatMap(s => text(2, s)), ...text(3, name), ...text(4, op)])
const LAYER = '/encoder/0/layers.0/self_attn_weights/'
const turned = ['Transpose', 'Transpose_1', 'Transpose_2', 'Transpose_3']
const model = (layer = LAYER) => joined([...sized(7, [
  ...node('Conv', '/encoder_embed/conv', ['x', 'kernel'], [FRONT]),
  ...node('Add', '/in', [FRONT, 'bias'], ['in']),
  ...turned.flatMap(t => node('Transpose', layer + t, ['in'], [t])),
  ...node('MatMul', `${layer}MatMul`, ['Transpose', 'Transpose_2'], ['a']),
  ...node('MatMul', `${layer}MatMul_1`, ['Transpose_1', 'Transpose_3'], ['b']),
  ...node('Add', `${layer}Add_1`, ['a', 'b'], ['sum']),
  ...node('Where', `${layer}Where`, ['x_lens', 'low', 'sum'], ['masked']),
  ...node('Softmax', `${layer}Softmax`, ['masked'], ['weights']),
  ...node('Mul', '/out', ['weights', 'in'], ['encoder_out']),
  ...node('Mul', '/unused', ['x', 'x'], ['nobody']),
  ...['kernel', 'bias', 'low'].flatMap(s => sized(5, text(8, s))),
  ...['x', 'x_lens'].flatMap(s => sized(11, text(1, s))), ...sized(12, text(1, 'encoder_out')),
])])

function read(b: Uint8Array) {
  const [g] = [...fields(b, 0, b.length)].filter(x => x.no === 7)
  const inside = [...fields(b, g.at, g.to)]
  const all = (x: { at: number; to: number }, no: number) => [...fields(b, x.at, x.to)].filter(y => y.no === no).map(y => dec.decode(b.subarray(y.at, y.to)))
  const names = (no: number, key: number) => inside.filter(x => x.no === no).map(x => all(x, key)[0])
  return { nodes: inside.filter(x => x.no === 1).map(x => ({ op: all(x, 4)[0], in: all(x, 1), out: all(x, 2) })), weights: names(5, 8), inputs: names(11, 1), outputs: names(12, 1) }
}

describe('识别模型拆成小块算', () => {
  it('开头的卷积单独成一个模型，各带各的参数', () => {
    const { front, rest } = divide(model())
    const [f, r] = [read(front), read(rest)]
    expect(f).toEqual({ nodes: [{ op: 'Conv', in: ['x', 'kernel'], out: [FRONT] }], weights: ['kernel'], inputs: ['x'], outputs: [FRONT] })
    expect(r.weights).toEqual(['bias', 'low'])
    expect(r.inputs).toEqual(['x_lens', FRONT])
    expect(r.outputs).toEqual(['encoder_out'])
  })

  it('注意力的四个头各算各的，最后合起来，前后接得上', () => {
    const { nodes, inputs, weights } = read(divide(model()).rest)
    expect(nodes.filter(n => n.op === 'Softmax')).toHaveLength(4)
    expect(nodes.filter(n => n.op === 'MatMul')).toHaveLength(8)
    expect(nodes.find(n => n.op === 'Concat')?.out).toEqual(['weights'])
    const known = new Set([...inputs, ...weights])
    for (const n of nodes) { for (const s of n.in) expect(known).toContain(s); for (const s of n.out) { expect(known).not.toContain(s); known.add(s) } }
    expect(known).toContain('encoder_out')
  })

  it('结构对不上时直接说明，不会算错', () => {
    expect(() => divide(model('/encoder/9/other/'))).toThrow('结构')
  })
})

describe('开头的卷积按时间分块', () => {
  const ort = { Tensor: class { type: string; data: Float32Array; dims: number[]; constructor(type: string, data: Float32Array, dims: number[]) { this.type = type; this.data = data; this.dims = dims } } } as unknown as Ort
  const BINS = 80
  const run = async (seconds: number) => {
    let most = 0
    let got = new Float32Array(0)
    const reach = (x: Float32Array, j: number, n: number) => { let s = 0; for (let k = Math.max(0, j - 3); k <= Math.min(n - 1, j + 3); k++) for (let i = 0; i < 9; i++) s += x[(k * 2 + i) * BINS + 5]; return s }
    const front = { run: async ({ x }: { x: { data: Float32Array; dims: number[] } }) => {
      const t = x.dims[1]
      most = Math.max(most, t)
      const n = Math.floor((t - 9) / 2) + 1
      return { [FRONT]: new ort.Tensor('float32', Float32Array.from({ length: n }, (_, j) => reach(x.data, j, n)), [1, n, 1]) }
    } }
    const encoder = { run: async (o: Record<string, { data: Float32Array }>) => { got = o[FRONT].data.slice(); return { encoder_out: { data: new Float32Array(512) } } } }
    const pcm = Float32Array.from({ length: seconds * 16000 }, (_, i) => Math.sin(i * i / 9e5) * 0.3)
    await encode(ort, { front, encoder } as unknown as FileParts, pcm, async () => {})
    return { most, got }
  }

  it('长段每次只算一小块，接缝处和整段算的一样', async () => {
    const long = await run(30)
    expect(long.most).toBeLessThan(430)
    expect(long.got.length).toBeGreaterThan(1500)
    const f = new Features()
    f.push(Float32Array.from({ length: 30 * 16000 }, (_, i) => Math.sin(i * i / 9e5) * 0.3))
    f.push(new Float32Array(8000))
    const n = long.got.length
    for (const j of [0, 2, 197, 199, 200, 203, 400, 799, 800, n - 2, n - 1]) {
      let s = 0
      for (let k = Math.max(0, j - 3); k <= Math.min(n - 1, j + 3); k++) for (let i = 0; i < 9; i++) s += f.frames[k * 2 + i][5]
      expect(long.got[j]).toBeCloseTo(s, 2)
    }
  })

  it('很短的一段也能算', async () => { expect((await run(1)).got.length).toBeGreaterThan(50) })
})
