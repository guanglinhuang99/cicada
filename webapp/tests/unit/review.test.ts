import { expect, test } from 'vitest'
import { aside, Level, Near, ownLevel, said, speechLevel, volumes } from '../../src/audio/level.ts'
import { shown } from '../../src/core/correction.ts'
import { Fixes } from '../../src/core/fixes.ts'
import { emptyNotes, readSession, writeSession, type Line, type Session } from '../../src/core/models.ts'
import { agreed, doubts, reading, reviewCount, reviewed, reviewNotes, slower, worth } from '../../src/core/review.ts'
import { Vocabulary } from '../../src/core/vocabulary.ts'

const line = (src: string, more: Partial<Line> = {}): Line => ({ id: 'a', t: 0, src, speaker: 'them', srcLang: 'zh-CN', dstLang: 'en', ...more })
const review = (l: Line, other: string, again: string, words: string[] = []): Line => reviewed(l, agreed(worth(l, other, words), l.src, again))
const session = (l: Line): Session => ({ id: 's', title: '会议', startedAt: '2026-12-31T01:00:00Z', hasAudio: true, lines: [l] })

test('同一个数写成汉字还是阿拉伯数字都算一样', () => {
  expect(reading('44%')).toBe('百分之四十四')
  expect(reading('12345')).toBe('一万二千三百四十五')
  expect(reading('100000')).toBe('十万')
  expect(reading('1005')).toBe('一千零五')
  expect(reading('300.58')).toBe('三百点五八')
  expect(doubts('下降44%至124亿', '下降百分之四十四，至一百二十四亿。', false)).toEqual([])
})

test('两个模型都听成另一个字才改，语气词和标点不算', () => {
  const l = line('呃，这分级还是看手续费的，对吧？')
  expect(shown(review(l, '这分期还是看手续费的对吧', '这分期还是看手续费的。'))).toBe('呃，这分期还是看手续费的，对吧？')
  expect(shown(review(l, '这分期还是看手续费的对吧', '这分级还是看手续费的。'))).toBe(l.src)
  expect(shown(review(l, '这分期还是看手续费的对吧', '这分机还是看手续费的。'))).toBe(l.src)
})

test('同一个字在一句里出现几次时，只改听错的那一处', () => {
  expect(shown(review(line('先画这个，再画那个，最后化这个。'), '先画这个再画那个最后画这个', '先画这个再画那个最后画这个'))).toBe('先画这个，再画那个，最后画这个。')
})

test('热词和用户改过的字不动，多字漏字不动', () => {
  expect(worth(line('先看一下敞口有多大'), '先看一下长口有多大', ['敞口'])).toEqual([])
  expect(worth(line('先看一下长口', { fixes: [{ from: '长口', to: '敞口', user: true }] }), '先看一下场口', [])).toEqual([])
  expect(worth(line('然后就开始吧这个项目'), '然后就先开始这项目', [])).toEqual([])
})

test('涉及数字只问，回答后只改这一句，不记进词库', () => {
  const vocabulary = new Vocabulary([])
  const fixes = new Fixes(vocabulary, () => [])
  const l = review(line('这个月压到三点八亿以内。'), '这个月压到三点六亿以内', '这个月压到三点六亿以内')
  expect(shown(l)).toBe('这个月压到三点八亿以内。')
  const s = readSession(JSON.parse(writeSession(session(l))))
  const [ask] = fixes.pending(s)
  const { lines } = fixes.answer(s, ask.fix, true)
  expect(shown(lines[0])).toBe('这个月压到三点六亿以内。')
  expect(vocabulary.terms).toEqual([])
  expect(shown(fixes.answer(s, ask.fix, false).lines[0])).toBe('这个月压到三点八亿以内。')
})

test('翻译时顺手改字，不会把复查改过的字改回去', () => {
  const l = review(line('这分级还是看手续费的'), '这分期还是看手续费的', '这分期还是看手续费的')
  expect(shown(new Fixes(new Vocabulary([]), () => []).heard(l, [{ from: '手续费', to: '手续废', confidence: 0.9 }]))).toContain('分期')
})

test('纪要里照抄的错字跟着改', () => {
  const l = review(line('这分级还是看手续费的'), '这分期还是看手续费的', '这分期还是看手续费的')
  const n = { ...emptyNotes(), summary: '讨论了分级方案。' }
  expect(reviewCount([l])).toBe(1)
  expect(reviewNotes(n, [l]).summary).toBe('讨论了分期方案。')
  expect(reviewNotes(n, [l, line('产品分级另外再说')]).summary).toBe('讨论了分级方案。')
})

const voice = (seconds: number, loud: number, floor: number): Float32Array => Float32Array.from({ length: seconds * 16000 }, (_, i) => Math.sin(i / 7) * (Math.floor(i / 8000) % 2 ? floor : loud) * Math.SQRT2)
const loudness = (x: Float32Array): number => speechLevel(volumes(x)) ?? 0

test('声音小时放大，正常音量原样不动，只有底噪时不放大', () => {
  const run = (x: Float32Array, size: number) => { const l = new Level(); const out = new Float32Array(x.length); for (let i = 0; i < x.length; i += size) out.set(l.push(x.slice(i, i + size)), i); return out }
  for (const size of [1280, 80000]) {
    const out = run(voice(10, 0.0005, 0.00003), size)
    expect(loudness(out.slice(32000))).toBeGreaterThan(0.04)
    expect(out.every(v => Math.abs(v) <= 1)).toBe(true)
  }
  const normal = voice(10, 0.1, 0.001)
  expect(run(normal, 1280)).toEqual(normal)
  const hum = voice(10, 0.0004, 0.0004)
  expect(run(hum, 1280)).toEqual(hum)
})

test('小声之后突然有人大声说话，不会爆音', () => {
  const x = new Float32Array(160000)
  x.set(voice(5, 0.0005, 0.00003)); x.set(voice(5, 0.3, 0.001), 80000)
  const l = new Level()
  let top = 0
  for (let i = 0; i < x.length; i += 1280) top = Math.max(top, ...l.push(x.slice(i, i + 1280)))
  expect(top).toBeLessThanOrEqual(0.96)
})

test('放慢后长度对得上', () => { expect(slower(new Float32Array(9500)).length).toBe(10000) })

test('线上会议的麦克风：你说过话以后，旁边小声的人不再被放大，也不算你的话', () => {
  const me = voice(3, 0.03, 0.0003)
  const other = voice(20, 0.003, 3e-05)
  const heard = (x: Float32Array) => said(x, Array.from({ length: x.length / 16000 }, (_, n) => ({ start: n, end: n + 1 })))
  const near = new Near()
  const x = new Float32Array(16000 * 26)
  x.set(other.subarray(0, 48000)); x.set(me, 48000); x.set(other, 96000)
  const out = new Float32Array(x.length)
  for (let i = 0; i < x.length; i += 2560) out.set(near.push(x.slice(i, i + 2560)), i)
  expect(loudness(out.subarray(0, 40000))).toBeGreaterThan(0.003)
  expect(loudness(out.subarray(64000, 99200))).toBeGreaterThan(0.03)
  expect(out.subarray(16000 * 7, 16000 * 26).every(v => v === 0)).toBe(true)
  const own = ownLevel([heard(other), heard(me)])
  expect(aside(heard(other), own)).toBe(true)
  expect(aside(heard(me), own)).toBe(false)
  expect(aside(heard(voice(1, 0.012, 0.00012)), own)).toBe(false)
  expect(aside(heard(other), ownLevel([heard(other)]))).toBe(false)
  expect(ownLevel([heard(voice(1, 0.5, 0.005)), heard(me), heard(other)])).toBeLessThan(0.1)
  expect(aside(heard(other), undefined)).toBe(false)
})
