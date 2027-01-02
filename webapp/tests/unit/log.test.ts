import { beforeEach, expect, test } from 'vitest'
import { frames, log, mask } from '../../src/core/log.ts'

beforeEach(() => log.clear())

test('报错里的会议内容、名字、网址和 Key 不留下', () => {
  const cases: [string, string][] = [
    [`Unexpected token '会', "{"title":"蓝鲸试飞"}" is not valid JSON`, `Unexpected token '…', "…" is not valid JSON`],
    ['没能核对「蓝鲸试飞会」留下的事：接口返回错误 500（提示词：张三说（预算）三千万）', '没能核对「…」留下的事：接口返回错误 500（…）'],
    ['识别服务出错了（502）', '识别服务出错了（502）'],
    ["Cannot read properties of undefined (reading 'lines')", "Cannot read properties of undefined (reading 'lines')"],
    ['can\'t open, don\'t retry', 'can\'t open, don\'t retry'],
    ['connect https://ai.example.com/v1?key=abc failed', 'connect 网址 failed'],
    ['key sk-abcdef123456 zhang.san@example.com', 'key … 邮箱'],
  ]
  for (const [from, to] of cases) expect(mask(from)).toBe(to)
})

test('记下出错的位置，不带网址和报错原文', () => {
  const e = new TypeError('坏了「蓝鲸」\n    at 蓝鲸')
  e.stack = 'TypeError: 坏了「蓝鲸」\n    at 蓝鲸\n    at go (https://a.b/assets/index-x1.js:3:14)\n    at async https://a.b/assets/index-x1.js:9:2'
  expect(frames(e)).toEqual(['at go (index-x1.js:3:14)', 'at async index-x1.js:9:2'])
})

test('连着一样的合成一条，取消的不记，最多留 200 条', () => {
  log.note('打开喵记')
  log.bad(new Error('连不上'), '翻译')
  log.bad(new Error('连不上'), '翻译')
  log.bad(new DOMException('x', 'AbortError'))
  log.bad(Object.assign(new Error('已取消'), { kind: 'aborted' }))
  expect(log.all().map(e => [e.text, e.bad, e.n])).toEqual([['打开喵记', undefined, undefined], ['翻译：连不上', true, 2]])
  for (let i = 0; i < 230; i++) log.note(`第 ${i} 条`)
  expect(log.all()).toHaveLength(200)
  expect(log.all().at(-1)!.text).toBe('第 229 条')
})
