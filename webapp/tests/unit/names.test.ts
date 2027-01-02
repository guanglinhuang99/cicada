import { expect, test } from 'vitest'
import type { Session } from '../../src/core/models.ts'
import { shownNotes, TEMPLATES, writeNotes } from '../../src/core/notes.ts'
import { keepVoices, labels, quotes, renamedIn, retag } from '../../src/core/speakers.ts'
import { replacedAll } from '../../src/core/spread.ts'

const line = (id: string, t: number, voice: number, src: string) => ({ id, t, speaker: 'them' as const, src, srcLang: 'zh-CN', dstLang: 'zh-CN', voice })
const session = (): Session => ({
  id: 's', title: '会议', startedAt: '2027-01-02T01:00:00Z', endedAt: '2027-01-02T01:30:00Z', hasAudio: true,
  lines: [line('a', 1, 0, '这个项目的风险我来说明一下'), line('b', 9, 1, '我觉得额度还可以再讨论'), line('c', 20, 2, '下周我把材料补齐发给大家'), line('d', 30, 3, '会后我来联系对方确认')],
  voiceGuesses: { 0: { name: '张三', evidence: '00:01 “这个项目”' } },
})
const reply = JSON.stringify({ title: '风险', summary: '说话人1说明风险，张三丰没有到会。', topics: [{ start: 1, title: '风险', summary: '', points: [{ text: '说话人1认为风险可控', evidence: ['L1'] }], evidence: ['L1'] }], conclusions: [], todos: [{ text: '联系对方', owner: '说话人4', evidence: ['L4'] }], terms: [] })
const noted = async (s: Session): Promise<[Session, string]> => {
  let asked = ''
  const notes = await writeNotes(async p => { asked = p; return reply }, s, { template: TEMPLATES[0], language: 'Simplified Chinese' }, 'final')
  return [{ ...s, notes }, asked]
}

test('发给 AI 的文字只写说话人几，猜的名字另外说明，纪要里不写死名字', async () => {
  const [s, asked] = await noted(session())
  expect(asked).toMatch(/\[L1 \S+ 说话人1\]/)
  expect(asked).toContain('说话人1 = 张三')
  expect(shownNotes(s)!.topics[0].points[0]).toBe('张三认为风险可控')
  expect(shownNotes({ ...s, voiceNames: { 0: '李四' } })!.topics[0].points[0]).toBe('李四认为风险可控')
})

test('合并说话人以后编号变了，纪要里的人不变', async () => {
  const [s] = await noted(session())
  const merged = keepVoices(s, { ...s, lines: s.lines.map(l => (l.voice === 2 ? { ...l, voice: 1 } : l)) })
  expect(labels(merged).name(merged.lines[3])).toBe('说话人 3')
  expect(shownNotes(merged)!.todos[0].owner).toBe('说话人3')
  expect(shownNotes({ ...merged, voiceNames: { 3: '王五' } })!.todos[0].owner).toBe('王五')
})

test('重新区分说话人后声音换了号，纪要里的名字跟着原来那几句话走', async () => {
  const [s] = await noted(session())
  const again = keepVoices(s, { ...s, lines: s.lines.map(l => ({ ...l, voice: 9 - l.voice! })), voiceNames: { 9: '李四', 6: '王五' } })
  expect(shownNotes(again)!.topics[0].points[0]).toBe('李四认为风险可控')
  expect(shownNotes(again)!.todos[0].owner).toBe('王五')
})

test('开会时更新纪要，先把旧编号换成现在的编号再发给 AI', async () => {
  const [s] = await noted(session())
  const merged = keepVoices(s, { ...s, lines: [...s.lines.map(l => (l.voice === 2 ? { ...l, voice: 1 } : l)), line('e', 40, 3, '我下午就去联系')] })
  let asked = ''
  await writeNotes(async p => { asked = p; return reply }, { ...merged, endedAt: undefined, lines: merged.lines.flatMap(l => [l, { ...l, id: l.id + '2' }]), notes: { ...merged.notes!, covered: 4 } }, { template: TEMPLATES[0], language: 'Simplified Chinese' }, 'live')
  expect(asked).toContain('"联系对方"')
  expect(shownNotes(merged)!.todos[0].owner).toBe('说话人3')
})

test('以前的纪要里写死了名字：两个人对调也不会改串', () => {
  const before = { ...session(), voiceGuesses: { 0: { name: '张三', evidence: '' }, 1: { name: '李四', evidence: '' } } }
  const pairs = renamedIn(before, { ...before, voiceNames: { 0: '李四', 1: '张三' } })
  expect(replacedAll('张三问，李四答', pairs)).toBe('李四问，张三答')
})

test('改纪要时，没动过的人名仍跟着说话人走', () => {
  expect(retag('说话人1认为可行', '张三认为基本可行', new Map([[1, '张三']]))).toBe('说话人1认为基本可行')
  expect(retag('说话人0同意', '我同意，我们都同意', new Map([[0, '我']]))).toBe('我同意，我们都同意')
})

test('认人用的原话：先挑自我介绍和说明职责的，不挑寒暄', () => {
  const s: Session = { ...session(), lines: [line('1', 1, 0, '大家好，能听到吗'), line('2', 5, 0, '今天天气不错大家都挺早到'), line('3', 9, 0, '我们风控部这边主要负责限额管理'), line('4', 15, 0, '我认为这个方案还要再看一看'), line('5', 20, 1, '好的好的好的')] }
  expect(quotes(s, 0).map(q => q.id)).toEqual(['3', '4'])
  expect(quotes(s, 1)).toHaveLength(1)
})
