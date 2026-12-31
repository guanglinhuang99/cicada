import { expect, test } from 'vitest'
import { answer, cited, grams, isNone, read, score } from '../../src/core/ask.ts'
import { emptyNotes, type Line, type Session } from '../../src/core/models.ts'

const line = (t: number, src: string, voice = 0): Line => ({ id: `l${t}`, t, speaker: 'them', src, srcLang: 'zh-CN', dstLang: 'en', voice })
const meeting = (id: string, day: number, lines: Line[], more: Partial<Session> = {}): Session => ({ id, title: `风险周会${id}`, renamed: true, startedAt: `2026-12-${String(day).padStart(2, '0')}T02:00:00Z`, endedAt: `2026-12-${String(day).padStart(2, '0')}T03:00:00Z`, lines, hasAudio: false, voiceNames: { 0: '张敏' }, ...more })
const short = meeting('a', 10, [line(5, '敞口上限定在三千万。'), line(12, '我下周五前给方案。')])

test('中文按两个字切，英文和数字按词切', () => {
  expect(grams('敞口上限 3.25% REITs')).toEqual(['敞口', '口上', '上限', '3.25%', 'reits'])
  const [a, b] = score([{ who: '张敏', text: '敞口上限三千万' }, { who: '李强', text: '今天天气不错' }], ['敞口上限是多少'])
  expect([a > 0, b]).toEqual([true, 0])
})

test('一场会放得下就整场发，只问一次，带上说话人和行号', async () => {
  const asked: string[] = []
  const r = await answer(async (_, user) => { asked.push(user); return '上限是三千万。[1]' }, [short], '上限多少')
  expect(asked).toHaveLength(1)
  expect(asked[0]).toContain('[1] 00:05 张敏: 敞口上限定在三千万。')
  expect(read(r.text, r.refs)).toEqual([{ point: false, bits: [{ text: '上限是三千万。' }, { ref: { sid: 'a', t: 5 } }] }])
})

test('放不下时先找会议和说法，只发相关的几段，不超过上限', async () => {
  const filler = (n: number) => Array.from({ length: 400 }, (_, i) => line(i * 6, `这一段在聊别的安排，第${n}组第${i}句，没有什么特别的内容。`))
  const all = [1, 2, 3, 4, 5].map(n => meeting(String(n), n, n === 3 ? [...filler(n), line(5000, '额度最多不能超过三千万。'), line(5010, '大家没有意见。')] : filler(n), { notes: { ...emptyNotes(), summary: `第${n}次` } }))
  const asked: [string, string][] = []
  const r = await answer(async (system, user) => { asked.push([system, user]); return asked.length === 1 ? '{"meetings":["M3"],"words":["额度","不能超过"]}' : '最多三千万。[2]' }, all, '敞口上限是多少')
  expect(asked[0][1]).toContain('M3: 2026-12-03')
  expect(asked[1][1]).toContain('额度最多不能超过三千万')
  expect(asked[1][1].length).toBeLessThan(12500)
  expect(r.refs.every(x => all.some(s => s.id === x.sid && s.lines.some(l => l.t === x.t)))).toBe(true)
})

test('一句都对不上，也没有挑出会议，就直接说没有', async () => {
  const long = meeting('a', 1, Array.from({ length: 900 }, (_, i) => line(i, '今天天气不错我们先随便聊聊')))
  expect(isNone((await answer(async () => '{"meetings":[],"words":[]}', [long], 'XYZ'))!.text)).toBe(true)
})

test('接着问时带上前面的问答，去掉行号', async () => {
  let user = ''
  await answer(async (_, u) => { user = u; return 'NONE' }, [short], '那他什么时候给', { past: [{ q: '谁给方案', answer: '张敏。[2]' }] })
  expect(user).toContain('Earlier answer: 张敏。\n')
})

test('读回答：多个行号、重复行号、不存在的行号、没写完的行号', () => {
  const refs = [1, 2, 3].map(t => ({ sid: 'a', t }))
  const b = read('**三千万**，张敏说的[1, 2][2]。[9]\n- 下周五前给方案【L3】\n- 还有 [1', refs)
  expect(b[0].bits.filter(x => 'ref' in x)).toEqual([{ ref: refs[0] }, { ref: refs[1] }])
  expect(b[0].bits[0]).toEqual({ text: '三千万', bold: true })
  expect(b[1]).toEqual({ point: true, bits: [{ text: '下周五前给方案' }, { ref: refs[2] }] })
  expect(b[2].bits).toEqual([{ text: '还有' }])
  expect(cited(read('只有话 3.25% [9]', refs))).toBe(false)
  expect(read('3.25% 是利率', refs)[0]).toEqual({ point: false, bits: [{ text: '3.25% 是利率' }] })
})
