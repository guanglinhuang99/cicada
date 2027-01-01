import { describe, expect, it } from 'vitest'
import { outside } from '../../src/asr/outside.ts'

const varint = (n: number): number[] => (n > 127 ? [(n % 128) | 128, ...varint(Math.floor(n / 128))] : [n])
const field = (no: number, body: number[]): number[] => [...varint(no * 8 + 2), ...varint(body.length), ...body]
const text = (s: string): number[] => [...new TextEncoder().encode(s)]
const tensor = (name: string, raw: number[]): number[] => field(5, [8, 4, 16, 2, ...field(8, text(name)), ...field(9, raw)])
const has = (b: Uint8Array, s: string): boolean => Buffer.from(b).includes(s)

describe('把模型里的大块数据留在外面', () => {
  const big = Array.from({ length: 5000 }, (_, i) => i % 251)
  const small = text('SMALLDATA')
  const model = Uint8Array.from([8, 9, ...field(7, [...field(2, text('graph')), ...tensor('big', big), ...tensor('small', small)]), ...field(2, text('maker'))])

  it('大块换成位置，小块和其余内容不动', () => {
    const out = outside(model, 'weights')
    expect(out.length).toBeLessThan(200)
    for (const s of ['graph', 'maker', 'big', 'small', 'SMALLDATA', 'weights']) expect(has(out, s)).toBe(true)
    const at = Buffer.from(model).indexOf(Buffer.from(big))
    expect(has(out, String(at))).toBe(true)
    expect(has(out, '5000')).toBe(true)
  })

  it('没有大块数据时原样返回', () => {
    const plain = Uint8Array.from([8, 9, ...field(7, tensor('small', small))])
    expect(outside(plain, 'weights')).toEqual(plain)
  })

  it('不完整的文件直接报错', () => {
    expect(() => outside(model.subarray(0, 3000), 'weights')).toThrow('不完整')
    expect(() => outside(model.subarray(0, 3), 'weights')).toThrow()
  })
})
