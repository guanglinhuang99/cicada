import { expect, test } from 'vitest'
import type { Line, LineFix, MeetingContext, Session } from '../../src/core/models.ts'
import { keysOf, lost, suggest } from '../../src/core/suggest.ts'
import { parseText } from '../../src/core/vocabulary.ts'

const line = (src: string, ...fixes: LineFix[]): Line => ({ id: src, t: 0, src, speaker: 'them', srcLang: 'zh-CN', dstLang: 'en', fixes: fixes.length ? fixes : undefined })
const meeting = (id: string, lines: Line[], context: Partial<MeetingContext> = {}): Session => ({ id, title: '周会', startedAt: '2026-12-31T01:00:00Z', hasAudio: false, lines, web: { context: { attendees: '', agenda: '', background: '', words: [], ...context } } })
const words = (sessions: Session[], terms = parseText(''), skipped: string[] = []) => suggest(sessions, terms, skipped).map(x => [x.word, ...x.heard])
const mend = { from: '场口', to: '敞口', user: true }

test('几场会里都改过的同一个错字才提议，只改过一场的不提', () => {
  const a = meeting('1', [line('场口有多大', mend)])
  const b = meeting('2', [line('市场的场口', { ...mend, user: undefined, review: true })])
  expect(words([a])).toEqual([])
  expect(words([a, b])).toEqual([['敞口', '场口']])
  expect(suggest([a, b], [], [])[0].meetings.sort()).toEqual(['1', '2'])
  expect(words([a, b], parseText('敞口 = 场口'))).toEqual([])
  expect(words([a, b], parseText('敞口'))).toEqual([['敞口', '场口']])
  expect(words([a, b], [], suggest([a, b], [], [])[0].keys)).toEqual([])
})

test('自动改的、只提问的、改回去的都不算数', () => {
  for (const f of [{ from: '场口', to: '敞口' }, { ...mend, ask: true }, { ...mend, off: true }]) expect(words([meeting('1', [line('场口有多大', f)]), meeting('2', [line('市场的场口', f)])])).toEqual([])
})

test('原来的写法本身也常说，就不提议自动改', () => {
  const f = { from: '预算', to: '运算', user: true }
  const list = [meeting('1', [line('这个预算太慢', f)]), meeting('2', [line('预算的速度', f)])]
  expect(words(list)).toEqual([['运算', '预算']])
  expect(words([...list, meeting('3', [line('明年的预算'), line('预算要压缩'), line('预算还没批')])])).toEqual([])
})

test('数字、改写句子、互相打架的改法不提', () => {
  const twice = (src: string, f: LineFix) => [meeting('1', [line(src, f)]), meeting('2', [line(src, f)])]
  expect(words(twice('利率三点五', { from: '三点五', to: '三点二', user: true }))).toEqual([])
  expect(words(twice('这个月压降', { from: '压降', to: '减少', user: true }))).toEqual([])
  expect(words([...twice('场口有多大', mend), ...twice('场口有多大', { ...mend, to: '厂口' }).map(s => ({ ...s, id: `x${s.id}` }))])).toEqual([])
})

test('多场会都有的参会人和本场热词，会上提到过才提议', () => {
  const said = [line('请张敏先说')]
  const a = meeting('1', said, { attendees: '张敏经理、王建国', words: ['大横琴'] })
  const b = meeting('2', [line('大恒勤项目')], { attendees: '张敏，王建国', words: ['大横琴'] })
  expect(words([a])).toEqual([])
  expect(words([a, b]).sort()).toEqual([['大横琴'], ['张敏']])
  expect(words([a, b], parseText('张敏'))).toEqual([['大横琴']])
  expect(words([{ ...a, voiceNames: { 0: '说话人 1' } }, { ...b, voiceNames: { 0: '说话人 1' } }]).some(([w]) => w.startsWith('说话人'))).toBe(false)
})

test('从词库里删掉的词记下来，不再提议；换行业词不算删', () => {
  const [mine] = parseText('敞口 = 场口')
  expect(lost([mine], [])).toEqual(keysOf(mine))
  expect(lost([mine], [{ ...mine, heard: [] }])).toEqual(['场口=敞口'])
  expect(lost([{ ...mine, source: 'pack' }], [])).toEqual([])
})
