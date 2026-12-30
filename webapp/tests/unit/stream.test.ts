import { afterEach, expect, test, vi } from 'vitest'
import { parseObject, parsePartial } from '../../src/core/json.ts'
import { AiError, chat } from '../../src/core/llm.ts'
import { emptyNotes, type Line, type Notes, type Session } from '../../src/core/models.ts'
import { parse, parts, templateOf, writeNotes } from '../../src/core/notes.ts'

const cfg = { baseUrl: 'https://ai.example.com/v1', key: 'k', model: 'm' }
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers() })

const events = (parts: string[], end = 'data: [DONE]\n\n') => {
  const bytes = new TextEncoder().encode(parts.map(content => `data: ${JSON.stringify({ choices: [{ delta: { content } }] })}\r\n\r\n`).join('') + end)
  return new Response(new ReadableStream({ start(c) { for (let i = 0; i < bytes.length; i += 7) c.enqueue(bytes.slice(i, i + 7)); c.close() } }), { headers: { 'content-type': 'text/event-stream' } })
}

test('没写完的 JSON 在任何位置断开都能读', () => {
  const full = '前言{"title":"敞口\\n\\"讨论\\"","n":-1.5,"topics":[{"title":"一","points":[{"text":"三千万\\u4e07"}],"ok":true},{"title":"二"}],"none":null}'
  for (let i = 3; i <= full.length; i++) expect(parsePartial(full.slice(0, i)), full.slice(0, i)).toBeDefined()
  expect(parsePartial('{"summary":"讨论了敞')).toEqual({ summary: '讨论了敞' })
  expect(parsePartial(full)).toEqual(JSON.parse(full.slice(2)))
  expect(parsePartial('还没开始')).toBeUndefined()
})

test('模型在文字里直接写英文双引号也读得出来，写到一半时也一样', () => {
  const raw = '{"title":"纪要","parts":[{"title":"听取","cn":true,"guide":"每条以"会议听取了{部门}的汇报"开头，再以"会议认为"或"会议指出"引出"},{"title":"议定","guide":"常用"原则同意""会议要求""}],"foot":["记录人"甲"","抄送"],"rules":""会议"开头，时间写为"下午X:00"。写到"为止", 不展开"}'
  const want = { title: '纪要', parts: [{ title: '听取', cn: true, guide: '每条以"会议听取了{部门}的汇报"开头，再以"会议认为"或"会议指出"引出' }, { title: '议定', guide: '常用"原则同意""会议要求"' }], foot: ['记录人"甲"', '抄送'], rules: '"会议"开头，时间写为"下午X:00"。写到"为止", 不展开' }
  expect(parseObject(raw)).toEqual(want)
  expect(parsePartial(raw)).toEqual(want)
  for (let i = 1; i <= raw.length; i++) expect(parsePartial(raw.slice(0, i)), raw.slice(0, i)).toBeDefined()
  expect(parsePartial(raw.slice(0, raw.indexOf('"会议指出')))).toEqual({ title: '纪要', parts: [{ title: '听取', cn: true, guide: '每条以"会议听取了{部门}的汇报"开头，再以"会议认为"或' }] })
  const good = { a: '他说"好", "b": 1', b: ['x"y', 'c, "d"'], c: { d: '"}' } }
  expect(parseObject(JSON.stringify(good))).toEqual(good)
  expect(parsePartial(JSON.stringify(good))).toEqual(good)
})

test('模型多写了一组右括号，后面的栏目也读得到', () => {
  const part = (title: string) => `{"title":"${title}","items":[{"text":"甲","evidence":["L1"]}]}`
  const want = { title: '纪要', sections: ['一', '二', '三'].map(title => ({ title, items: [{ text: '甲', evidence: ['L1'] }] })) }
  const raw = `{"title":"纪要","sections":[${part('一')}]},${part('二')}]}, ${part('三')}]}`
  expect(parseObject(raw)).toEqual(want)
  expect(parsePartial(raw)).toEqual(want)
  expect(parsePartial(raw.slice(0, raw.indexOf(',{"title":"二') + 14))?.sections).toHaveLength(2)
})

test('边收边给，思考过程不给出来；接口不支持时照旧', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(events(['想一想</think>', '{"a":', '"敞口"}'])))
  const seen: string[] = []
  expect(await chat(cfg, 's', 'u', { onText: t => seen.push(t) })).toBe('{"a":"敞口"}')
  expect(seen).toEqual(['', '{"a":', '{"a":"敞口"}'])
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('{"choices":[{"message":{"content":"整段"}}]}', { headers: { 'content-type': 'application/json' } })))
  expect(await chat(cfg, 's', 'u', { onText: () => {} })).toBe('整段')
})

test('中途断开要报错，不能当成写完了', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(events(['{"a":'], '')))
  const e = await chat(cfg, 's', 'u', { onText: () => {} }).catch(x => x) as AiError
  expect(e.kind).toBe('unreachable')
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(new ReadableStream({ pull(c) { c.error(new TypeError('network error')) } }), { headers: { 'content-type': 'text/event-stream' } })))
  expect((await chat(cfg, 's', 'u', { onText: () => {} }).catch(x => x)).message).toContain('中途断开')
})

const line = (i: number, t: number) => ({ id: String(i), t, src: `第${i}句`, speaker: 'them' as const, srcLang: 'zh-CN', dstLang: 'en' })
test('写纪要时陆续给出草稿，长会议按各段拼起来', async () => {
  vi.useFakeTimers()
  const session: Session = { id: 's', title: '会议', startedAt: '2026-01-01T00:00:00Z', hasAudio: false, notes: emptyNotes(), lines: Array.from({ length: 121 }, (_, i) => line(i, i * 60)) }
  const drafts: Notes[] = []
  const n = await writeNotes(async (system, _, o) => {
    const part = /part (\d) of 2 only/.exec(system)?.[1]
    const all = JSON.stringify(part ? { summary: `第${part}段`, topics: [{ start: 0, title: `议题${part}`, summary: '讨论了事项', points: [], evidence: ['L1'] }], conclusions: [], todos: [], terms: [] } : { title: '全部', summary: '整场会议讨论了事项。', topics: [], conclusions: [{ text: '同意', evidence: ['L1'] }], todos: [], terms: [] })
    for (let i = 10; i <= all.length; i += 10) { o.onText?.(all.slice(0, i)); vi.advanceTimersByTime(300); await Promise.resolve() }
    return all
  }, session, { template: templateOf('cicada'), language: 'Simplified Chinese' }, 'final', { onDraft: d => drafts.push(d) })
  expect(n!.topics.map(t => t.title)).toEqual(['议题1', '议题2'])
  expect(drafts.length).toBeGreaterThan(5)
  expect(drafts.some(d => d.topics.length === 2 && d.summary === '第1段')).toBe(true)
  expect(drafts.at(-1)!.topics.map(t => t.title)).toEqual(['议题1', '议题2'])
})

test('长会议按字数分段，一段一段写；中途出错会再试', async () => {
  const lines = Array.from({ length: 600 }, (_, i): Line => ({ id: String(i), t: i * 9, src: '这件事我们再对一下数据，看看能不能支持这个结论。', speaker: 'them', srcLang: 'zh-CN', dstLang: 'en' }))
  expect(parts(lines.slice(0, 300))).toEqual([[0, 300]])
  expect(parts(lines)).toHaveLength(2)
  let busy = 0
  let most = 0
  const reply = JSON.stringify({ title: '数据核对', summary: '会议核对了数据口径。', topics: [{ title: '数据核对', summary: '统一口径。', points: ['核对数据'], evidence: ['L1'] }], conclusions: [], todos: [], terms: [] })
  const asked: string[] = []
  const n = await writeNotes(async system => { asked.push(system); most = Math.max(most, ++busy); await new Promise(r => setTimeout(r, 5)); busy--; return reply }, { id: 's', title: '会议', startedAt: '2026-12-30T01:00:00Z', lines, hasAudio: false }, { template: templateOf('cicada'), language: 'Simplified Chinese' }, 'final')
  expect(most).toBe(1)
  expect(n?.topics).toHaveLength(2)
  expect(asked.map(a => /At most (\d+) conclusions/.exec(a)?.[1])).toEqual(['5', '5', '10'])
})

test('话说得密、句子短的会议，每次发出去的内容都装得进模型，开会中途换模板也一样', async () => {
  const lines = Array.from({ length: 1200 }, (_, i): Line => ({ id: String(i), t: i * 4, src: '北湖项目展期之前先补材料', speaker: 'them', srcLang: 'zh-CN', dstLang: 'en' }))
  const reply = JSON.stringify({ title: '数据核对', summary: '会议核对了数据口径。', topics: [{ title: '数据核对', summary: '统一口径。', points: ['核对数据'], evidence: ['L1'] }], conclusions: [], todos: [], terms: [] })
  for (const mode of ['final', 'fresh'] as const) {
    const sizes: number[] = []
    const n = await writeNotes(async system => { sizes.push(system.length); return reply }, { id: 's', title: '会议', startedAt: '2026-12-30T01:00:00Z', lines, hasAudio: false }, { template: templateOf('cicada'), language: 'Simplified Chinese' }, mode)
    expect(Math.max(...sizes)).toBeLessThan(19000)
    expect(n?.final).toBe(mode === 'final')
    expect(n?.covered).toBe(1200)
  }
})

test('写到一半接口报错，会后写纪要时自动重试', async () => {
  vi.useFakeTimers()
  const f = vi.fn().mockResolvedValueOnce(events(['{"a":'], 'data: {"error":{"message":"out of memory"}}\n\n')).mockResolvedValueOnce(events(['{"a":1}']))
  vi.stubGlobal('fetch', f)
  const p = chat(cfg, 's', 'u', { onText: () => {}, patient: true })
  await vi.advanceTimersByTimeAsync(6000)
  expect(await p).toBe('{"a":1}')
  expect(f).toHaveBeenCalledTimes(2)
})

test('模型反复写同一段时停下重写，重复列出的议题只留一个', async () => {
  const topic = '{"title":"敞口","summary":"压降敞口","evidence":["L1"],"points":[' + Array.from({ length: 12 }, (_, i) => `{"text":"第${i}条要点说的是抵押物评估","evidence":["L${i}"]}`).join(',') + ']},'
  let stopped = false
  const endless = new Response(new ReadableStream({ pull(c) { c.enqueue(new TextEncoder().encode(`data: ${JSON.stringify({ choices: [{ delta: { content: topic } }] })}\n\n`)) }, cancel() { stopped = true } }), { headers: { 'content-type': 'text/event-stream' } })
  const f = vi.fn().mockResolvedValueOnce(endless).mockResolvedValueOnce(events(['{"a":1}']))
  vi.stubGlobal('fetch', f)
  expect(await chat(cfg, 's', 'u', { onText: () => {} })).toBe('{"a":1}')
  expect(f).toHaveBeenCalledTimes(2)
  await vi.waitFor(() => expect(stopped).toBe(true))
  const twice = JSON.stringify({ summary: '压降敞口。', topics: [1, 2].map(() => ({ title: '敞口', summary: '压降敞口', evidence: ['L1'], points: [] })) })
  expect(parse(twice, [0], 0)!.topics).toHaveLength(1)
})
