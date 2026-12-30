import { expect, test } from 'vitest'
import { related, shown, touchesFacts } from '../../src/core/correction.ts'
import { Fixes } from '../../src/core/fixes.ts'
import type { Line, Session } from '../../src/core/models.ts'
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

test('改一处全文都改，记进词库，可以撤销', () => {
  const v = new Vocabulary([])
  const f = new Fixes(v, () => [])
  const s = session('朱海华发的评级', '朱海华发的债')
  const p = f.preview(s, '0', '珠海华发的评级')!
  expect(p.count).toBe(2)
  const r = f.edit(s, '0', '珠海华发的评级', true, true)
  expect(r.lines.map(shown)).toEqual(['珠海华发的评级', '珠海华发的债'])
  expect(v.terms[0]).toMatchObject({ source: 'user' })
  const u = f.undo('s')!
  expect(u.fixes.size).toBe(2)
  expect(v.terms).toEqual([])
})

test('全文替换', () => {
  const f = new Fixes(new Vocabulary([]), () => [])
  const r = f.replaceAll(session('甲甲公司甲甲', '乙'), '甲甲', '丙丙')
  expect(r.count).toBe(2)
  expect(shown(r.lines[0])).toBe('丙丙公司丙丙')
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
