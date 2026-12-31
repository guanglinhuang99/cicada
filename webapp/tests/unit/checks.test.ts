import { describe, expect, test } from 'vitest'
import { clip, confirmed, doubtful, figures, mostDoubtful, unchecked } from '../../src/core/checks.ts'
import { shown } from '../../src/core/correction.ts'
import { Fixes } from '../../src/core/fixes.ts'
import { emptyNotes, type Line, type Session } from '../../src/core/models.ts'
import { agreed, reviewed, unsure, worth } from '../../src/core/review.ts'
import { Vocabulary } from '../../src/core/vocabulary.ts'

const line = (src: string, o: Partial<Line> = {}): Line => ({ id: 'a', t: 3, speaker: 'them', src, srcLang: 'zh-CN', dstLang: 'en', ...o })
const meeting = (lines: Line[], o: Partial<Session> = {}): Session => ({ id: 's', title: '', startedAt: '2026-12-30T00:00:00Z', lines, hasAudio: true, ...o })
const picked = (t: string) => figures(t).map(([a, b]) => t.slice(a, b))
const hear = (src: string, other: string, again: string): Line => { const l = line(src); const d = worth(l, other, []); return reviewed(l, [...agreed(d, src, again), ...unsure(d, src, again)]) }

describe('要核对的数字和日期', () => {
  test('金额、比例、日期、评级都挑出来', () => {
    expect(picked('规模5000万元，利率3.25%，久期四点五年')).toEqual(['5000万元', '3.25%', '四点五年'])
    expect(picked('12月31日前下降二十个基点，评级AA+')).toEqual(['12月31日', '二十个基点', 'AA+'])
    expect(picked('百分之三点五，三千五百万，第十次')).toEqual(['百分之三点五', '三千五百万', '第十次'])
  })
  test('随口说的一个两个和英文代号不算', () => expect(picked('一个问题，两天，Q3 的 IFRS9，第一名，十分重要')).toEqual([]))
  test('确认过的、改过的不再列', () => {
    const l = line('规模5000万，利率3.25%')
    const s = meeting([l])
    const [a, b] = unchecked(s)
    expect([a.now, b.now]).toEqual(['5000万', '3.25%'])
    expect(unchecked(meeting([confirmed(l, a)])).map(c => c.now)).toEqual(['3.25%'])
    expect(unchecked(meeting([{ ...l, fixes: [{ from: '3.25%', to: '3.52%', user: true }] }])).map(c => c.now)).toEqual(['5000万'])
  })
})

describe('听不准的地方', () => {
  test('三次听得都不一样才列，两种别的听法都给出来，文字先不改', () => {
    const l = hear('先看场口有多大', '先看敞口有多大', '先看厂口有多大')
    expect(shown(l)).toBe('先看场口有多大')
    expect(doubtful(meeting([l])).map(c => [c.now, ...c.other])).toEqual([['场', '厂', '敞']])
  })
  test('重听和原来一样的不列，两次都听成别的直接改', () => {
    expect(hear('先看场口有多大', '先看敞口有多大', '先看场口有多大').fixes).toBeUndefined()
    expect(shown(hear('先看场口有多大', '先看敞口有多大', '先看敞口有多大'))).toBe('先看敞口有多大')
  })
  test('只差语气和虚词的不列', () => expect(hear('我们就看这个', '我们还看这个', '我们也看这个').fixes).toBeUndefined())
  test('最多列 30 处，数字对不上的优先，按时间排', () => {
    const lines = Array.from({ length: 40 }, (_, i) => line('先看场口', { id: String(i), t: i, fixes: [{ from: '场', to: '敞', ask: true, review: true, also: '' }] }))
    lines.push(line('第十次', { id: 'x', t: 99, fixes: [{ from: '十', to: '四', ask: true, review: true }] }))
    const list = mostDoubtful(meeting(lines))
    expect(list).toHaveLength(30)
    expect(list.at(-1)!.line).toBe('x')
    expect(list.map(c => c.t)).toEqual([...list.map(c => c.t)].sort((a, b) => a - b))
  })
  test('选了别的听法会改文字和纪要，可以撤销；选没错就不再问', () => {
    const l = line('规模一共十亿', { fixes: [{ from: '十', to: '四', ask: true, review: true }] })
    const s = meeting([l], { notes: { ...emptyNotes(), summary: '规模十亿' } })
    const f = new Fixes(new Vocabulary([]), () => [])
    const yes = f.settleCheck(s, l.fixes![0], '四')
    expect(shown(yes.lines[0])).toBe('规模一共四亿')
    expect(yes.notes!.summary).toBe('规模四亿')
    expect(f.undo('s')[0].notes![0].summary).toBe('规模十亿')
    const no = f.settleCheck(s, l.fixes![0])
    expect(shown(no.lines[0])).toBe('规模一共十亿')
    expect(doubtful({ ...s, lines: no.lines })).toEqual([])
  })
  test('只播放那几秒', () => {
    const words = [...'一二三四五六七八九十'].map((text, i) => ({ text, start: 10 + i, end: 11 + i }))
    const [a, b] = clip(line('一二三四五六七八九十', { t: 10 }), words, { key: '', line: 'a', t: 10, start: 5, end: 6, now: '六', other: [] }, '一二三四五六七八九十')
    expect(a).toBeCloseTo(13.5)
    expect(b).toBeCloseTo(17.5)
  })
})
