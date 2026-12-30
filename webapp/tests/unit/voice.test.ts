import { expect, test } from 'vitest'
import { assign, clean, group, normalized, windows, type Win } from '../../src/voice/cluster.ts'
import { fbank } from '../../src/voice/fbank.ts'
import { LiveVoices } from '../../src/voice/live.ts'
import { STEP, Turns, decode } from '../../src/voice/turns.ts'
import { applyVoices } from '../../src/voice/refine.ts'
import { blend, create, match } from '../../src/core/profiles.ts'
import { LineBuilder, splitByVoice } from '../../src/core/lines.ts'
import { isEcho } from '../../src/core/echo.ts'
import type { Session } from '../../src/core/models.ts'

const axis = (k: number, noise = 0): Float32Array => normalized(Array.from({ length: 256 }, (_, i) => (i === k ? 1 : noise * Math.sin(i * 7 + k))))
const diarize = (wins: Win[], count?: number, turns = new Turns()) => assign(wins, group(clean(wins, turns), count), turns)
const talk = (who: (t: number) => number[], seconds: number, noise = 0.35): Win[] => windows([{ start: 0, end: seconds }]).map(([start, end], i) => {
  const v = new Float32Array(256)
  for (let t = start; t < end; t += 0.1) for (const k of who(t)) v[k] += 1
  const n = normalized(v)
  return { start, end, v: normalized(n.map((x, j) => x + (noise * Math.sin(i * 12.9898 + j * 78.233)) / 8)) }
})
const turned = (who: (t: number) => number[], seconds: number): Turns => {
  const out = new Turns()
  for (let s = 0; s < seconds; s += STEP) {
    const scores = new Float32Array(589 * 7)
    const seen: number[] = []
    for (let f = 0; f < 589; f++) {
      const on = who(s + (495 + f * 270) / 16000).map(k => { if (!seen.includes(k)) seen.push(k); return seen.indexOf(k) }).filter(k => k < 3).sort((a, b) => a - b)
      scores[f * 7 + (on.length === 2 ? on[0] + on[1] + 3 : on.length ? on[0] + 1 : 0)] = 1
    }
    out.add(s, decode(scores))
  }
  return out
}
const word = (text: string, start: number) => ({ text, start, end: start + 0.3 })

test('按声音分人，并按词拆开一段话', () => {
  const wins = [0, 0.8, 1.6, 2.4, 6, 6.8, 7.6, 8.4].map((start, i) => ({ start, end: start + 1.6, v: axis(i < 4 ? 0 : 1, 0.02 * (i % 3)) }))
  const d = diarize(wins)
  expect(d.centroids.length).toBe(2)
  const words = Array.from({ length: 12 }, (_, i) => word('字', i < 6 ? i * 0.6 : 6 + (i - 6) * 0.6))
  expect(splitByVoice({ text: '', start: 0, end: 10, words }, d.at).map(p => p.words.length)).toEqual([6, 6])
  expect(diarize(wins, 1).centroids.length).toBe(1)
})

test('人数填对了不会反而分乱，填多了也不会少分', () => {
  const who = (t: number) => [Math.floor(t / 7) % 3]
  const wins = talk(who, 120)
  for (const count of [undefined, 3, 4]) {
    const d = diarize(wins, count)
    expect(d.centroids.length).toBeGreaterThanOrEqual(3)
    const names = [3.5, 10.5, 17.5].map(d.at)
    expect(new Set(names).size).toBe(3)
    for (let t = 3.5; t < 120; t += 7) expect(d.at(t)).toBe(names[Math.floor(t / 7) % 3])
  }
})

test('有换话模型时，换人的位置落在真正换人的地方', () => {
  const who = (t: number) => [Math.floor(t / 4.3) % 2]
  const wins = talk(who, 90)
  const wrong = (turns: Turns) => { const d = diarize(wins, undefined, turns); const same = d.at(2) === 0 ? 0 : 1; let n = 0; for (let t = 1; t < 89; t += 0.1) if ((d.at(t) === 0 ? 0 : 1) !== (who(t)[0] === 0 ? same : 1 - same)) n++; return n }
  expect(wrong(turned(who, 90))).toBeLessThanOrEqual(wrong(new Turns()))
  expect(turned(t => (t < 20 ? [0] : [0, 1]), 40).mixed(25, 30)).toBeCloseTo(1)
  expect(turned(t => (t < 20 ? [0] : [0, 1]), 40).mixed(5, 10)).toBe(0)
})

test('开会时边听边分人：人数不会越分越多，之前分错的会改过来，合并过的人不再分开', () => {
  const who = (t: number) => [Math.floor(t / 6) % 4]
  const all = talk(who, 240)
  const turns = turned(who, 240)
  const live = new LiveVoices(turns)
  let s: Session = { id: 's', title: '', startedAt: '', hasAudio: true, lines: [], web: {} }
  let words = {}
  for (let t = 0; t < 240; t += 6) {
    live.add(all.filter(w => w.start >= t && w.start < t + 6))
    const id = String(t).padStart(3, '0')
    s = { ...s, lines: [...s.lines, { id, t, speaker: 'them', src: '话', srcLang: 'zh-CN', dstLang: 'en', voice: live.at(t)(t + 3) }] }
    words = { ...words, [id]: [0.5, 1.5, 2.5, 3.5, 4.5].map(x => word('话', t + x)) }
    if (!live.due) continue
    live.begin()
    const d = assign(live.wins, group(clean(live.wins, live.turns)), live.turns)
    const r = applyVoices(s, words, d)
    s = { ...s, lines: r.lines }
    words = r.words
    live.settle(d, r.voices)
  }
  const by = (k: number) => new Set(s.lines.filter(l => who(l.t + 1)[0] === k).map(l => l.voice))
  expect([0, 1, 2, 3].map(k => by(k).size)).toEqual([1, 1, 1, 1])
  expect(new Set(s.lines.map(l => l.voice)).size).toBe(4)
  const [a, b] = [[...by(0)][0]!, [...by(1)][0]!]
  live.merge(b, a)
  expect(live.at(200)(6 * 33 + 3)).toBe(a)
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

test('把一句话改给别人，不会把原来那个人的其他话也带过去', () => {
  const l = (id: string, t: number, voice: number) => ({ id, t, voice, speaker: 'them' as const, src: '这是一句话。', srcLang: 'zh-CN', dstLang: 'en' })
  const s: Session = { id: 's', title: '', startedAt: '', hasAudio: true, lines: [l('a', 0, 0), l('b', 3, 0), l('c', 6, 0), l('d', 9, 1)], web: { locks: { c: 0 }, merged: [0] } }
  const words = Object.fromEntries(s.lines.map(x => [x.id, [word('这是', x.t), word('一句话。', x.t + 0.4)]]))
  const r = applyVoices(s, words, { centroids: [axis(0), axis(1)], seconds: [5, 5], at: t => (t < 5 ? 0 : 1) })
  expect(r.lines.map(x => x.voice)).toEqual([0, 0, 0, 1])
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

test('算声纹时跳过完全没有声音的片段，静音不会被当成另一个人', () => {
  const tone = Float32Array.from({ length: 16000 }, (_, i) => Math.sin(i / 9) * 0.2 + Math.sin(i / 3.1) * 0.05)
  const gap = new Float32Array(24000)
  gap.set(tone.subarray(0, 8000)); gap.set(tone.subarray(8000), 16000)
  expect(fbank(gap)).toEqual(fbank(tone))
  expect(fbank(new Float32Array(32000))).toBeNull()
})
