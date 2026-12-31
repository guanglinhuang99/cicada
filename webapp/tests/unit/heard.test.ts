import { expect, test } from 'vitest'
import { docx, html } from '../../src/core/document.ts'
import { markdown, txt } from '../../src/core/export.ts'
import { heardWords, hits } from '../../src/core/heard.ts'
import type { Line, NoteItem, Session } from '../../src/core/models.ts'
import { carry, isDone, tickText } from '../../src/core/todos.ts'

const line = (id: string, src: string): Line => ({ id, t: 0, speaker: 'them', src, srcLang: 'zh-CN', dstLang: 'en' })
const todo = (text: string): NoteItem => ({ text, support: 1 })
const session = (todos: string[]): Session => ({ id: 'a', title: '周会', renamed: true, startedAt: '2026-12-30T06:00:00Z', lines: [], hasAudio: false, web: { seconds: 9 }, notes: { summary: '摘要', topics: [], conclusions: [], todos: todos.map(todo), terms: [], covered: 0, final: true } })

test('听到的热词按先后列出，长词优先，英文只认整词', () => {
  const words = ['敞口', '风险敞口', 'OCI', 'FVOCI', 'REITs', '城投', '债']
  expect(heardWords([line('1', '先看风险敞口，再看 reits。'), line('2', '这笔放在 FVOCI，敞口不大'), line('3', '债和 association 不算')], words)).toEqual(['风险敞口', 'REITs', 'FVOCI', '敞口'])
  expect(hits('REITs和OCI', words).map(h => [h.start, h.end])).toEqual([[0, 5], [6, 9]])
})

test('改过的字按改后的算', () => {
  expect(heardWords([{ ...line('1', '厂口很大'), fixes: [{ from: '厂口', to: '敞口' }] }], ['敞口'])).toEqual(['敞口'])
})

test('待办打勾、取消，其他内容不变', () => {
  const s = tickText(session(['核对名单', '发材料']), '核对名单', true)
  expect(s.notes!.todos.map((_, i) => isDone(s, i))).toEqual([true, false])
  expect(s.web!.seconds).toBe(9)
  expect(tickText(s, '核对名单', false).web).toEqual({ seconds: 9, done: undefined })
})

test('待办里的说话人改了名字，勾还在', () => {
  const s = tickText(session(['说话人1 核对名单']), '说话人1 核对名单', true)
  s.lines = [{ ...line('1', '好'), voice: 0 }]
  expect(markdown({ ...s, voiceNames: { 0: '张敏' } })).toContain('- [x] ')
})

test('重新写纪要后，换了说法的同一件事仍算做完，别的事不算', () => {
  expect(carry(['核对 REITs 和 CMBS 数据'], [todo('核对 REITs、CMBS 的数据'), todo('更新系统里的限额')])).toEqual(['核对 REITs、CMBS 的数据'])
  expect(carry(['更新限额'], [todo('准备上会材料')])).toBeUndefined()
  expect(carry(['发送周报', '发送月报'], [todo('发送月报'), todo('发送周报')])).toEqual(['发送周报', '发送月报'])
  expect(carry(undefined, [todo('发材料')])).toBeUndefined()
})

test('导出时带上打勾', () => {
  const s = tickText(session(['核对名单', '发材料']), '核对名单', true)
  expect(markdown(s)).toContain('- [x] 核对名单\n- [ ] 发材料\n')
  expect(txt(s)).toContain('☑ 核对名单\n□ 发材料\n')
  expect(html(s)).toContain('<ul class="todo">\n<li class="done">核对名单</li>\n<li class="todo">发材料</li>\n</ul>')
  expect(new TextDecoder().decode(docx(s))).toContain('☑')
})
