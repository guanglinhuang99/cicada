import { afterEach, expect, test, vi } from 'vitest'
import { learn } from '../../src/core/layout.ts'
import { AiError, chat, endpoint } from '../../src/core/llm.ts'
import { orderOf, parse, templateOf, TEMPLATES, writeNotes, merge } from '../../src/core/notes.ts'
import type { Line, Session } from '../../src/core/models.ts'
import { namingContent, readNaming } from '../../src/core/speakers.ts'
import { readTranslation } from '../../src/core/translate.ts'

const cfg = { baseUrl: 'https://ai.example.com/v1', key: 'sk-secret-123456', model: 'm' }
const reply = (content: string, status = 200) => new Response(status === 200 ? JSON.stringify({ choices: [{ message: { content } }] }) : content, { status })
afterEach(() => vi.unstubAllGlobals())

test('接口地址补全', () => {
  expect(endpoint('https://a.com')).toBe('https://a.com/v1/chat/completions')
  expect(endpoint('https://a.com/v1/')).toBe('https://a.com/v1/chat/completions')
  expect(endpoint('https://a.com/api/paas/v4')).toBe('https://a.com/api/paas/v4/chat/completions')
  expect(endpoint('https://a.com/v1/audio/transcriptions')).toBe('https://a.com/v1/chat/completions')
  expect(endpoint('https://a.com/v1/chat/completions')).toBe('https://a.com/v1/chat/completions')
})

test('不支持 JSON 模式时去掉重试；错误里不带 Key', async () => {
  const f = vi.fn().mockResolvedValueOnce(reply('{"error":{"message":"response_format unsupported"}}', 400)).mockResolvedValueOnce(reply('<think>x</think>{"ok":true}'))
  vi.stubGlobal('fetch', f)
  expect(await chat(cfg, 's', 'u', { json: true })).toBe('{"ok":true}')
  expect(JSON.parse(f.mock.calls[1][1].body).response_format).toBeUndefined()
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(reply('{"error":{"message":"bad key sk-secret-123456"}}', 401)))
  const e = await chat(cfg, 's', 'u').catch(x => x) as AiError
  expect(e.kind).toBe('key')
  expect(e.message).not.toContain('secret')
})

test('区分跨域限制和连不上', async () => {
  vi.stubGlobal('fetch', vi.fn(async (_: string, o: RequestInit) => { if (o.mode === 'no-cors') return new Response(null); throw new TypeError('Failed to fetch') }))
  expect((await chat(cfg, 's', 'u').catch(x => x)).kind).toBe('cors')
  vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch') }))
  expect((await chat(cfg, 's', 'u').catch(x => x)).kind).toBe('unreachable')
})

const session: Session = { id: 's', title: '会议 1', startedAt: '2026-01-01T00:00:00Z', hasAudio: false, lines: ['信用风险敞口三千万', '建议先压降', '下周五前给方案'].map((src, i) => ({ id: String(i), t: i * 10, src, speaker: 'them' as const, srcLang: 'zh-CN', dstLang: 'en' })) }

test('风险模板的栏目齐全，时间能追到原话', async () => {
  const t = templateOf('risk')
  let seen = ''
  const n = await writeNotes(async s => {
    seen = s
    return JSON.stringify({ title: '风险评审', summary: '讨论信用风险敞口。', topics: [{ start: 0, title: '敞口', summary: '敞口三千万', points: [{ text: '敞口三千万', evidence: ['L1'] }], evidence: ['L1'] }], conclusions: [], todos: [{ text: '给方案', owner: '对方', due: '下周五', evidence: ['L3'] }], terms: [], sections: [{ title: '主要风险', items: [{ text: '信用风险', evidence: ['L1'] }] }] })
  }, session, { template: t, language: 'Simplified Chinese' }, 'final')
  for (const s of t.sections) expect(seen).toContain(s)
  expect(n!.todos[0]).toMatchObject({ t: 20, due: '下周五', support: 1 })
  expect(n!.sections!.map(s => s.title)).toEqual(t.sections)
  expect(orderOf(n!)).toEqual(TEMPLATES.find(x => x.id === 'risk')!.order)
  expect(TEMPLATES.length).toBe(5)
})

test('坏的回答不用', () => {
  expect(parse('不是 JSON', [0], 0)).toBeUndefined()
  expect(parse('{"summary":""}', [0], 0)).toBeUndefined()
  expect(merge([], 0, [{ start: 5, title: 'a', summary: '', points: [] }]).length).toBe(1)
})

test('猜名字要有原话依据', () => {
  const s: Session = { ...session, endedAt: 'x', lines: [{ ...session.lines[0], voice: 0, src: '大家好我是张三来汇报' }, { ...session.lines[1], voice: 1, src: '李四你先说说看吧' }] }
  expect(readNaming('{"speakers":[{"speaker":1,"name":"张三","evidence":"L1"},{"speaker":9,"name":"王五","evidence":"L1"},{"speaker":2,"name":"赵六","evidence":"L40"}]}', s)).toMatchObject({ 0: { name: '张三' } })
})

test('本地模型把字段名写成 .translation 时，译文不会丢', () => {
  expect(readTranslation('{".translation": "So this matter has.", ".fixes": [{".from": "这个", "to": "那个", "confidence": 0.9}]}', '那这个事情有。', 'en')).toEqual({ translation: 'So this matter has.', edits: [{ from: '这个', to: '那个', confidence: 0.9 }] })
  expect(readTranslation('{"translation": "see \\".x\\": it", "fixes": []}', '看', 'en').translation).toBe('see ".x": it')
})

test('认名字和归纳模板时，太长的内容会截到模型装得下', async () => {
  const lines = Array.from({ length: 390 }, (_, i): Line => ({ id: String(i), t: i * 20, src: i === 389 ? '我是张敏' : '这件事我们再对一下数据，看看能不能支持这个结论。'.repeat(4), voice: 0, speaker: 'them', srcLang: 'zh-CN', dstLang: 'en' }))
  const s = { id: 's', title: '', startedAt: '2026-12-30T01:00:00Z', hasAudio: false, lines } as Session
  const sent = namingContent(s)!
  expect(sent.length).toBeLessThan(15000)
  const last = /\[L(\d+) [^\n]*我是张敏/.exec(sent)![1]
  expect(readNaming(JSON.stringify({ speakers: [{ speaker: 1, name: '张敏', evidence: `L${last}` }] }), s)).toMatchObject({ 0: { name: '张敏' } })
  const sizes: number[] = []
  await learn(async (_, text) => { sizes.push(text.length); return '{"minutes":true,"name":"例会","parts":[{"title":"议题","style":"text","guide":"写议题"}]}' }, { text: '字'.repeat(40000) }).catch(() => undefined)
  expect(Math.max(...sizes)).toBeLessThan(14100)
})
