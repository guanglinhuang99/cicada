import { expect, test } from 'vitest'
import { diarize, normalized, windows } from '../../src/voice/cluster.ts'
import { applyVoices } from '../../src/voice/refine.ts'
import { blend, create, match } from '../../src/core/profiles.ts'
import { LineBuilder, splitByVoice } from '../../src/core/lines.ts'
import { isEcho } from '../../src/core/echo.ts'
import type { Session } from '../../src/core/models.ts'

const axis = (k: number, noise = 0): Float32Array => normalized(Array.from({ length: 256 }, (_, i) => (i === k ? 1 : noise * Math.sin(i * 7 + k))))
const word = (text: string, start: number) => ({ text, start, end: start + 0.3 })

test('按声音分人，并按词拆开一段话', () => {
  const wins = [0, 0.8, 1.6, 2.4, 6, 6.8, 7.6, 8.4].map((start, i) => ({ start, end: start + 1.6, v: axis(i < 4 ? 0 : 1, 0.02 * (i % 3)) }))
  const d = diarize(wins)
  expect(d.centroids.length).toBe(2)
  const words = Array.from({ length: 12 }, (_, i) => word('字', i < 6 ? i * 0.6 : 6 + (i - 6) * 0.6))
  expect(splitByVoice({ text: '', start: 0, end: 10, words }, d.at).map(p => p.words.length)).toEqual([6, 6])
  expect(diarize(wins, 1).centroids.length).toBe(1)
})

test('会后重分保留手动改过的名字、合并和单段归属', () => {
  const l = (id: string, t: number, voice?: number) => ({ id, t, voice, speaker: 'them' as const, src: '这是一句话。', srcLang: 'zh-CN', dstLang: 'en' })
  const s: Session = { id: 's', title: '', startedAt: '', hasAudio: true, lines: [l('a', 0, 5), l('b', 3, 5), l('c', 6, 7), l('d', 9, 7)], voiceNames: { 5: '张三' }, web: { locks: { d: 5 } } }
  const words = Object.fromEntries(s.lines.map(x => [x.id, [word('这是', x.t), word('一句话。', x.t + 0.4)]]))
  const r = applyVoices(s, words, { centroids: [axis(0), axis(1)], seconds: [5, 5], at: t => (t < 5 ? 0 : 1) })
  const by = Object.fromEntries(r.lines.map(x => [x.id, x.voice]))
  expect(by.a).toBe(by.b)
  expect(by.d).toBe(5)
  expect(by.c).not.toBe(by.a)
})

test('声纹匹配：接近才认，两个人差不多像时只提示，不像就不认', () => {
  const a = create('张三', axis(0))
  const b = create('李四', axis(1))
  expect(match(axis(0, 0.01), [a, b])).toMatchObject({ kind: 'auto', profile: { name: '张三' } })
  expect(match(normalized(Array.from(axis(0)).map((x, i) => x + axis(1)[i] * 0.97)), [a, b])?.kind).toBe('suggested')
  expect(match(axis(9), [a, b])).toBeUndefined()
  expect(blend(a, axis(1)).sampleCount).toBe(2)
})

test('断句和重复声音', () => {
  const b = new LineBuilder()
  const out = [...b.push([word('今天', 0), word('开会。', 0.4), word('下一', 1), word('句', 1.4), word('隔很久', 5)]), ...b.flush()]
  expect(out.map(p => p.text)).toEqual(['今天开会。', '下一句', '隔很久'])
  expect(isEcho({ text: '我们先看一下信用风险', start: 1, end: 3 }, [{ text: '好，我们先看一下信用风险的情况', start: 0.5, end: 3 }])).toBe(true)
  expect(isEcho({ text: '我不同意这个看法', start: 1, end: 3 }, [{ text: '我们先看一下信用风险的情况', start: 0.5, end: 3 }])).toBe(false)
  expect(windows([{ start: 0, end: 10 }]).at(-1)![1]).toBeCloseTo(10)
})
