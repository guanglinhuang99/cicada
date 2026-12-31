import { expect, test } from 'vitest'
import { emptyNotes, type Line, type NoteItem, type Notes, type Session } from '../../src/core/models.ts'
import { applyEdit, newFollowed, startEdit, TODOS } from '../../src/core/edit.ts'
import { markdown, txt } from '../../src/core/export.ts'
import { blocks } from '../../src/core/document.ts'
import { followed, leftOf, marked, moved, previous, prior, seriesKey } from '../../src/core/series.ts'

const item = (text: string, more: Partial<NoteItem> = {}): NoteItem => ({ text, support: 1, ...more })
const line = (t: number, src: string): Line => ({ id: `l${t}`, t, speaker: 'them', src, srcLang: 'zh-CN', dstLang: 'en', voice: 0 })
const notes = (todos: NoteItem[], open: NoteItem[] = []): Notes => ({ ...emptyNotes(), summary: '摘要', final: true, todos, sections: [{ title: '遗留问题', items: open }] })
const meeting = (id: string, day: string, title: string, more: Partial<Session> = {}): Session => ({ id, title, renamed: true, startedAt: `2026-12-${day}T02:00:00Z`, endedAt: `2026-12-${day}T03:00:00Z`, lines: [line(5, '先过一下上次的事')], hasAudio: false, notes: notes([]), ...more })

test('去掉日期、期次和季度后，同名的会算一个系列', () => {
  for (const t of ['风险周会', '风险周会 12月3日', '第12次风险周会', '2026年第三次风险周会', '风险周会（20261203）', '本周风险周会']) expect(seriesKey(t), t).toBe('风险周会')
  expect(seriesKey('三季度风险评审会')).toBe(seriesKey('四季度风险评审会'))
  expect(seriesKey('周一例会')).toBe('')
  expect(seriesKey('会议 12月3日 10:00')).toBe('')
  expect(seriesKey('项目A评审会')).not.toBe(seriesKey('项目B评审会'))
})

test('自动接着最近一场同系列的会，可以改，可以不接着', () => {
  const list = [meeting('a', '03', '风险周会'), meeting('b', '10', '风险周会 12月10日'), meeting('c', '12', '投资例会'), meeting('d', '17', '风险周会')]
  expect(previous(list, '风险周会')?.id).toBe('d')
  expect(prior(list, list[3])?.id).toBe('b')
  const after = (x: string) => ({ ...list[3], web: { context: { attendees: '', agenda: '', background: '', words: [], after: x } } })
  expect(prior(list, after('c'))?.id).toBe('c')
  expect(prior(list, after(''))).toBeUndefined()
  expect(prior(list, after('gone'))?.id).toBe('b')
  expect(previous([{ ...list[0], notes: undefined }], '风险周会')).toBeUndefined()
})

const A = meeting('a', '03', '风险周会', { notes: notes([item('发敞口表', { owner: '张敏' }), item('改限额'), item('约托管行', { owner: '说话人3' })], [item('口径按哪天算')]), web: { done: ['改限额'] } })
const B = meeting('b', '10', '风险周会', { notes: notes([item('周五前发敞口表')]), lines: [line(5, '敞口表还没好，周五前发。'), line(20, '托管行约好了。')] })
const chat = async () => JSON.stringify({ items: [{ id: 'P1', state: 'open', note: '周五前发', evidence: ['L1'], same: 'N1' }, { id: 'P2', state: 'done', note: '已经约好', evidence: ['L2'] }, { id: 'P3', state: 'done', note: '没依据', evidence: [] }, { id: 'P9', state: 'done', note: 'x', evidence: ['L1'] }] })

test('留下的事是没打勾的待办和没定的问题，别的会里的“说话人3”不带过来', () => {
  expect(leftOf(A).map(i => [i.show, i.owner, i.question])).toEqual([['发敞口表', '张敏', undefined], ['约托管行', undefined, undefined], ['口径按哪天算', undefined, true]])
})

test('会后核对：没有原话依据的不算，换了说法的同一件事接到新待办上', async () => {
  const f = await followed(chat, B, A, 'Simplified Chinese')
  expect(f.items.map(i => [i.show, i.state, i.t, i.same])).toEqual([['发敞口表', 'open', 5, '周五前发敞口表'], ['约托管行', 'done', 20, undefined], ['口径按哪天算', 'silent', undefined, undefined]])
  const b: Session = { ...B, web: { follow: f } }
  expect([...moved([A, b])]).toEqual(['a|发敞口表'])
  expect(leftOf(b).map(i => `${i.sid}|${i.text}`)).toEqual(['b|周五前发敞口表', 'a|口径按哪天算'])

  const all = new Map([A, b].map(s => [s.id, s]))
  const mark = (sid: string, text: string, on: boolean) => { for (const s of marked([...all.values()], sid, text, on)) all.set(s.id, s) }
  mark('a', '约托管行', true)
  expect(all.get('a')!.web!.done).toEqual(['改限额', '约托管行'])
  mark('b', '周五前发敞口表', true)
  expect(all.get('a')!.web!.done).toContain('发敞口表')
  expect(all.get('b')!.web!.done).toEqual(['周五前发敞口表'])
  expect(all.get('b')!.web!.follow!.items[0].state).toBe('done')
  mark('a', '发敞口表', false)
  expect(all.get('b')!.web!.done).toBeUndefined()
  expect(all.get('b')!.web!.follow!.items[0].state).toBe('open')
  mark('a', '口径按哪天算', true)
  expect(leftOf(all.get('b')!).map(i => i.text)).toEqual(['周五前发敞口表'])

  mark('a', '发敞口表', true)
  const again = await followed(async () => '{"items":[]}', all.get('b')!, all.get('a')!, 'Simplified Chinese')
  expect(again.items.map(i => [i.show, i.state])).toEqual([['发敞口表', 'done'], ['约托管行', 'done'], ['口径按哪天算', 'done']])
})

test('导出和复制时写明做完了没有', async () => {
  const s = { ...B, web: { follow: await followed(chat, B, A, 'Simplified Chinese') } }
  expect(markdown(s, 'notes')).toContain('### 上次留下的事\n\n- [ ] 发敞口表（张敏）：没完成，周五前发\n- [x] 约托管行：已完成，已经约好\n- [ ] 口径按哪天算：没提到\n')
  expect(txt(s, 'notes')).toContain('☑ 约托管行：已完成')
  expect(blocks(s, 'notes').filter(b => b.text.startsWith('约托管行')).map(b => b.kind)).toEqual(['done'])
  expect(markdown(s, 'transcript')).not.toContain('上次留下的事')
})

test('上次留下的事能改文字、增删，改完打勾和下一场仍然接得上', async () => {
  const s: Session = { ...B, web: { follow: await followed(chat, B, A, 'Simplified Chinese') } }
  const d = startEdit(s.notes!, s.web!.follow)
  d.follow[0].show = '发敞口明细表'
  d.follow[0].note = '周五下班前发'
  d.follow[2].note = '会后问过，下周定'
  d.follow.splice(1, 1)
  d.follow.push({ ...newFollowed(), show: '补一份说明', owner: '李强' }, newFollowed())
  d.lists[TODOS][0].text = '周五发敞口明细表'
  const r = applyEdit(s, d)
  const next: Session = { ...s, notes: r.notes, web: { done: r.done, follow: r.follow } }
  expect(r.follow!.items.map(i => [i.text, i.show, i.state, i.note, i.same])).toEqual([['发敞口表', '发敞口明细表', 'open', '周五下班前发', '周五发敞口明细表'], ['口径按哪天算', '口径按哪天算', 'open', '会后问过，下周定', undefined], ['补一份说明', '补一份说明', 'open', undefined, undefined]])
  expect(markdown(next, 'notes')).toContain('- [ ] 发敞口明细表（张敏）：没完成，周五下班前发\n')
  expect(markdown(next, 'notes')).not.toContain('约托管行')
  expect(leftOf(next).map(i => i.show)).toEqual(['周五发敞口明细表', '口径按哪天算', '补一份说明'])
  const [a, b] = marked([A, next], 'b', '周五发敞口明细表', true)
  expect([a.web!.done, b.web!.follow!.items[0].state]).toEqual([['改限额', '发敞口表'], 'done'])
  expect(applyEdit(B, startEdit(B.notes!)).follow).toBeUndefined()
})
