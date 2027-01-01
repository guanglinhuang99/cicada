import { expect, it } from 'vitest'
import { numbers } from '../../src/asr/numbers.ts'
import { wordsText } from '../../src/core/lines.ts'
import { pack, unpack } from '../../src/asr/catalog.ts'

const write = (s: string) => wordsText(numbers((s.match(/[^\p{P}][\p{P}]*/gu) ?? []).map((text, i) => ({ text, start: i, end: i + 1 })))).replaceAll(' ', '')

it.each([
  ['下降到百分之一百五十，偿付', '下降到150%，偿付'],
  ['再压缩百分之十左右', '再压缩10%左右'],
  ['利率是百分之三点二五。', '利率是3.25%。'],
  ['二零二六年十二月三十一日', '2026年12月31日'],
  ['一共三千五百万元', '一共3500万元'],
  ['大概三点五亿', '大概3.5亿'],
  ['一百零五个', '105个'],
  ['二十五个人', '25个人'],
])('数字写成 %s → %s', (a, b) => { expect(write(a)).toBe(b) })

it.each(['十分重要', '一起看一下', '千万不要', '一万五左右', '三千五左右', '二十几个', '几十个', '三点五十分开会', '百分之几', '第一次', '两三个人', '一一对应'])('不该改的不改：%s', s => { expect(write(s)).toBe(s) })

it('合并后的数字带着整段时间', () => {
  expect(numbers([...'二十五个'].map((text, i) => ({ text, start: i, end: i + 1 })))[0]).toEqual({ text: '25', start: 0, end: 3 })
})

it('模型打包后能原样拆开', async () => {
  const parts = { encoder: Uint8Array.of(1, 2, 3), tokens: Uint8Array.of(9) }
  const out = await unpack(new Blob([pack(parts) as Uint8Array<ArrayBuffer>]))
  expect(Object.keys(out)).toEqual(['encoder', 'tokens'])
  for (const k of ['encoder', 'tokens'] as const) expect(new Uint8Array(await out[k]!.arrayBuffer())).toEqual(parts[k])
})
