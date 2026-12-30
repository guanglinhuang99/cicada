import { expect, test } from 'vitest'
import { applyEdit, CONCLUSIONS, newItem, startEdit, TODOS } from '../../src/core/edit.ts'
import { markdown } from '../../src/core/export.ts'
import { emptyNotes, readSession, type Session } from '../../src/core/models.ts'
import { parseObject, writeJson } from '../../src/core/json.ts'

const base: Session = {
  id: 's', title: '会议', startedAt: '2026-01-01T00:00:00Z', endedAt: '2026-01-01T00:10:00Z', hasAudio: false, voiceNames: { 0: '李强' }, web: { done: ['说话人1 更新限额', '发通知'] },
  lines: [{ id: 'a', t: 5, speaker: 'them', voice: 0, src: '我来更新限额，下周三之前。', srcLang: 'zh-CN', dstLang: 'en' }],
  notes: {
    ...emptyNotes(), summary: '说话人1 汇报了敞口。', final: true, topics: [{ start: 5, title: '敞口', summary: '', points: ['甲', '乙'], pointTimes: [5, null] }],
    conclusions: [{ text: '先压降', support: 0 }], todos: [{ text: '说话人1 更新限额', owner: '说话人1', support: 1, t: 5 }, { text: '发通知', support: 1 }],
  },
}

test('没改的地方保持原样，人名以后还能跟着改；改过的待办保留勾', () => {
  const d = startEdit(base.notes!)
  d.lists[CONCLUSIONS][0].text = '先压降两家'
  d.lists[TODOS][0].text = '更新系统限额'
  d.lists[TODOS].splice(1, 1)
  d.lists[TODOS].push({ ...newItem(), text: '补材料', due: '周五' }, newItem())
  d.topics[0].points.splice(0, 1)
  const { notes, done } = applyEdit(base, d)
  expect(notes.edited).toBe(true)
  expect(notes.summary).toBe('说话人1 汇报了敞口。')
  expect(notes.conclusions[0]).toMatchObject({ text: '先压降两家', support: 1 })
  expect(notes.todos).toMatchObject([{ text: '更新系统限额', owner: '说话人1', t: 5 }, { text: '补材料', due: '周五' }])
  expect(notes.todos).toHaveLength(2)
  expect(done).toEqual(['更新系统限额'])
  expect(notes.topics[0]).toMatchObject({ points: ['乙'], start: 5 })
  const s = { ...base, notes, web: { done } }
  expect(markdown(s, 'notes')).toContain('李强 汇报了敞口。')
  expect(readSession(parseObject(writeJson(s))!).notes!.edited).toBe(true)
  expect(base.notes!.todos).toHaveLength(2)
})

test('全删空的纪要仍算有纪要，不会自动重写', () => {
  const d = startEdit(base.notes!)
  d.summary = ''
  d.topics = []
  expect(markdown({ ...base, notes: applyEdit(base, d).notes }, 'notes')).toContain('先压降')
})

test('表格里的待办改了事项，勾和文字一起跟着变', () => {
  const s: Session = { ...base, web: { done: ['更新限额'] }, notes: { ...base.notes!, layout: { title: '', head: [], foot: [], number: 'none', parts: [{ title: '安排', style: 'table', columns: ['序号', '事项', '责任人'], guide: '', todo: true }] }, todos: [{ text: '更新限额', cells: ['', '更新限额', '说话人1'], support: 1 }] } }
  const d = startEdit(s.notes!)
  d.lists[TODOS][0].cells![1] = '更新系统限额'
  const r = applyEdit(s, d)
  expect(r.notes.todos[0].text).toBe('更新系统限额')
  expect(r.done).toEqual(['更新系统限额'])
})
