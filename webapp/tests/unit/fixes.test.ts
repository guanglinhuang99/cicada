import { expect, test } from 'vitest'
import { related, shown, touchesFacts } from '../../src/core/correction.ts'
import { Fixes } from '../../src/core/fixes.ts'
import { emptyNotes, type Line, type Session } from '../../src/core/models.ts'
import { spotsOf, swapsOf, typed, type Spot } from '../../src/core/spread.ts'
import { parseText, Vocabulary, candidates } from '../../src/core/vocabulary.ts'

const line = (id: string, src: string, t = 0): Line => ({ id, t, src, speaker: 'them', srcLang: 'zh-CN', dstLang: 'en' })
const session = (...src: string[]): Session => ({ id: 's', title: '会议 1', startedAt: '2026-01-01T00:00:00Z', hasAudio: false, lines: src.map((x, i) => line(String(i), x, i)) })

test('词库里的误听写法自动改，保留原始识别', () => {
  const f = new Fixes(new Vocabulary(parseText('敞口 = 长口')), () => ['大横琴'])
  const l = f.settle(line('1', '大恒勤项目的长口有多大'))
  expect(shown(l)).toBe('大横琴项目的敞口有多大')
  expect(l.src).toBe('大恒勤项目的长口有多大')
})

test('AI 改金额、日期、评级、利率、百分比时只提问，不自动改', () => {
  const f = new Fixes(new Vocabulary([]), () => [])
  const pairs: [string, string, string][] = [['利率是百分之三点五', '三点五', '三点二'], ['评级 AA+ 不变', 'AA+', 'AAA'], ['金额 3000 万', '3000', '5000'], ['周三之前给', '周三', '周五'], ['占比 12%', '12%', '20%'], ['下调五十个基点', '五十', '十五'], ['有三个主体', '三个', '四个']]
  for (const [src, from, to] of pairs) {
    expect(touchesFacts(from, to), `${from}→${to}`).toBe(true)
    const l = f.heard(line('1', src), [{ from, to, confidence: 0.99 }])
    expect(shown(l)).toBe(src)
  }
  expect(shown(f.heard(line('1', '这个场口要压降'), [{ from: '场口', to: '敞口', confidence: 0.9 }]))).toBe('这个敞口要压降')
})

const swap = (before: string, after: string, corpus = '') => swapsOf(before, after, { corpus }).map(w => [w.from, w.to, w.slip])
const doing = (f: Fixes, s: Session, id: string, text: string, want: (x: Spot) => boolean, others: Session[] = []) => {
  const swaps = f.swaps(s, id, text)
  const spots = swaps.flatMap(w => spotsOf(s, w, { others, text: l => (l.id === id ? text : shown(l)) }).filter(want).map(x => ({ sid: x.sid, line: x.line, where: x.kind === 'notes' ? 'notes' as const : undefined, from: x.wrong, to: w.to })))
  return f.correct([s, ...others], { edit: { sid: s.id, id, text }, picks: spots, learn: swaps.filter(w => w.learn && w.slip).map(w => [w.heard, w.to]) })
}

test('只改一个字，也按整个词去找别处，不动别的词里的同一个字', () => {
  const v = new Vocabulary([])
  const f = new Fixes(v, () => [])
  const s = session('场口有多大', '市场的场口', '商场和市场')
  const r = doing(f, s, '0', '敞口有多大', x => x.on)
  expect(r.changes.get('s')!.lines.map(shown)).toEqual(['敞口有多大', '市场的敞口', '商场和市场'])
  expect(v.terms).toMatchObject([{ word: '敞口', heard: ['场口'], source: 'user' }])
  expect(shown(f.settle(line('9', '市场上的场口又大了')))).toBe('市场上的敞口又大了')
})

test('改动会扩成完整的词；改写句子不当成听错', () => {
  expect(swap('朱海华发的评级', '珠海华发的评级')).toEqual([['朱海', '珠海', true]])
  expect(swap('看一下大恒勤的场口', '看一下大横琴的敞口', '场口')).toEqual([['恒勤', '横琴', true], ['场口', '敞口', true]])
  expect(swap('IMP 的标准', 'IAMP 的标准')).toEqual([['IMP', 'IAMP', true]])
  expect(swap('这个月压降', '这个月减少').every(w => !w[2])).toBe(true)
  expect(swap('我们看一下', '我们再看一下')).toEqual([])
  expect(swapsOf('利率三点五', '利率三点二').every(w => !w.learn)).toBe(true)
})

test('读音相近的别的写法列出来，不自动勾', () => {
  const s = session('场口有多大', '长口要压降', '厂口集中', '窗户打开')
  const f = new Fixes(new Vocabulary([]), () => [])
  const [w] = f.swaps(s, '0', '敞口有多大')
  const near = spotsOf(s, w).filter(x => x.kind === 'near')
  expect(near.map(x => [x.wrong, x.on])).toEqual([['长口', false], ['厂口', false]])
})

test('一起改纪要和其他会议，撤销时全部还原', () => {
  const v = new Vocabulary([])
  const f = new Fixes(v, () => [])
  const notes = { ...emptyNotes(), summary: '朱海华发的敞口', todos: [{ text: '联系朱海华发', owner: '朱海', support: 1 }] }
  const s: Session = { ...session('朱海华发的评级', '朱海的债'), notes, web: { done: ['联系朱海华发'] } }
  const o: Session = { ...session('朱海项目'), id: 'o', notes }
  const r = doing(f, s, '0', '珠海华发的评级', () => true, [o])
  const a = r.changes.get('s')!
  expect(a.lines.map(shown)).toEqual(['珠海华发的评级', '珠海的债'])
  expect([a.notes!.summary, a.notes!.todos[0].text, a.notes!.todos[0].owner, a.done]).toEqual(['珠海华发的敞口', '联系珠海华发', '珠海', ['联系珠海华发']])
  expect(shown(r.changes.get('o')!.lines[0])).toBe('珠海项目')
  expect(r.changes.get('o')!.notes!.summary).toBe('珠海华发的敞口')
  expect(f.undo('s').map(u => [u.sid, u.fixes.size, !!u.notes])).toEqual([['s', 2, true], ['o', 1, true]])
  expect(v.terms).toEqual([])
  expect(f.undoable('o')).toBe(false)
})

test('同一种误听改了主意，以最近一次为准；改回过的也能重新记住', () => {
  const v = new Vocabulary(parseText('长沙 = 场口\n敞口'))
  v.update('敞口', { enabled: false })
  const f = new Fixes(v, () => [])
  const s = { ...session('场口'), lines: [f.settle(line('0', '场口'))] }
  const back = { ...s, lines: f.revert(s, '0', { from: '场口', to: '长沙' }).lines }
  expect(shown(back.lines[0])).toBe('场口')
  f.learn([['场口', '敞口']])
  expect(v.find('长沙')!.heard).toEqual([])
  expect(shown(f.settle(line('1', '场口')))).toBe('敞口')
})

test('全文替换', () => {
  const f = new Fixes(new Vocabulary([]), () => [])
  const s = session('甲甲公司甲甲', '乙')
  const w = typed('甲甲', '丙丙')
  const r = f.correct([s], { picks: spotsOf(s, w).map(x => ({ sid: x.sid, line: x.line, from: x.wrong, to: w.to })), learn: [] })
  expect(shown(r.changes.get('s')!.lines[0])).toBe('丙丙公司丙丙')
  expect(r.say).toBe('已改 2 处')
})

test('从会议信息里找候选词', () => {
  const c = candidates({ title: '三季度风险评审会', attendees: '张三、李四（风控）', agenda: '1. 审议珠海华发集团授信\n2. Solvency II 进展', background: '涉及「大横琴」项目和 REITs' })
  for (const w of ['张三', '李四', 'Solvency II', '大横琴', 'REITs']) expect(c).toContain(w)
})

test('翻译只带读音沾边的词，不把整张词表发出去', () => {
  const words = ['敞口', '大横琴', '偿付能力', '拨备覆盖率', 'IAMP', 'iRisk']
  expect(related('看一下大恒勤的场口', words).sort()).toEqual(['大横琴', '敞口'].sort())
  expect(related('IMP 的标准', words)).toEqual(['IAMP', 'iRisk'])
  expect(related('那就先这样', words)).toEqual([])
  expect(related('敞口', Array.from({ length: 50 }, (_, i) => `敞口${i}`)).length).toBe(15)
})
