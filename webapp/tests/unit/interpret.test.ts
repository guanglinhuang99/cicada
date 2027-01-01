import { expect, test } from 'vitest'
import { Trim, Wavs } from '../../src/audio/speech.ts'
import { aloud } from '../../src/audio/aloud.ts'
import { findCable } from '../../src/app/cable.ts'
import { Faster } from '../../src/audio/faster.ts'
import { interpretPrompt, numbered, Spoken, spokenLines, wayOf } from '../../src/core/interpret.ts'
import { wavHeader } from '../../src/core/export.ts'
import type { Line } from '../../src/core/models.ts'

const line = (speaker: 'me' | 'them', srcLang: string, src: string): Line => ({ id: src, t: 0, speaker, src, srcLang, dstLang: '' })
const both = { out: true, in: true }

test('我说的中文念给对方，对方说的英文念给我，其余不念', () => {
  expect(wayOf(line('me', 'zh-CN', '预算三千万。'), both)).toBe('out')
  expect(wayOf(line('them', 'en', 'Sounds good.'), both)).toBe('in')
  expect(wayOf(line('me', 'en', 'OK, thanks.'), both)).toBeUndefined()
  expect(wayOf(line('them', 'zh-CN', '好的。'), both)).toBeUndefined()
  expect(wayOf(line('me', 'zh-CN', '嗯，啊。'), both)).toBeUndefined()
  expect(wayOf(line('me', 'zh-CN', '好。'), both)).toBe('out')
  expect(wayOf(line('me', 'zh-CN', '预算三千万。'), { out: false, in: true })).toBeUndefined()
})

test('念出去的声音被录回来时认得出，不当成谁说的话', () => {
  const s = new Spoken()
  s.began('1', 'Our budget is thirty million yuan, and Zhang Min is in charge.', 10)
  expect(s.echo({ text: 'Our budget is thirty million yuan and Zhang Min is in charge.', start: 10.2, end: 14 })).toBe(true)
  expect(s.echo({ text: 'Could you send us the contract first?', start: 11, end: 14 })).toBe(false)
  s.ended('1', 14)
  expect(s.echo({ text: 'Our budget is thirty million yuan and Zhang Min is in charge.', start: 40, end: 44 })).toBe(false)
})

test('录回来的人名被听走样也认得出；念完后对方复述、追问的要留下', () => {
  const s = new Spoken()
  s.began('1', 'Our budget on our side is 30 million yuan, and Zhang Min is in charge of it.', 18)
  const garbled = { text: 'And Tang Quin Pin Wan is in charge of it.', start: 21.6, end: 23.8 }
  expect(s.echo(garbled)).toBe(true)
  s.ended('1', 23.6)
  expect(s.echo(garbled)).toBe(true)
  expect(s.echo({ text: 'So Zhang Min is in charge of it?', start: 24.5, end: 26.5 })).toBe(false)
  expect(s.echo({ text: 'Sorry, can we start with the contract first?', start: 20, end: 23 })).toBe(false)
})

test('术语和前文交给模型，念之前去掉排版符号', () => {
  const p = interpretPrompt('out', [{ ...line('me', 'zh-CN', '先看久期。'), dst: 'Duration first.' }], ['久期 = duration'])
  expect(p).toContain('久期 = duration')
  expect(p).toContain('先看久期。 => Duration first.')
  expect(spokenLines('**Thirty million**\n\nyuan. ', 1)).toEqual(['Thirty million yuan.'])
  expect(numbered(['甲', '乙'])).toBe('1. 甲\n2. 乙')
  expect(spokenLines('1. One.\n2. 30 million.', 2)).toEqual(['One.', '30 million.'])
  expect(spokenLines('1. One and two.', 2)).toEqual(['One and two.'])
})

test('一个接一个的 WAV 不管怎么切开都能拼回原样', () => {
  const one = (n: number, from: number) => { const pcm = Int16Array.from({ length: n }, (_, i) => from + i); return [new Uint8Array(wavHeader(n)), new Uint8Array(pcm.buffer)] }
  const parts = [...one(700, 0), ...one(1, 5000), ...one(300, 1000)]
  const all = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
  let at = 0
  for (const p of parts) { all.set(p, at); at += p.length }
  for (const step of [1, 3, 44, 101, all.length]) {
    const w = new Wavs()
    const got: number[] = []
    for (let i = 0; i < all.length; i += step) got.push(...w.push(all.slice(i, i + step)))
    expect(got.map(x => Math.round(x * 32768))).toEqual([...Array.from({ length: 700 }, (_, i) => i), 5000, ...Array.from({ length: 300 }, (_, i) => 1000 + i)])
    expect(w.rate).toBe(16000)
  }
  expect(() => new Wavs().push(new TextEncoder().encode('{"error":"no such model"}'))).toThrow('不是声音')
})

test('念快了长度变短、音调不变，分几次送进去也没有断口', () => {
  const rate = 24000
  const tone = Float32Array.from({ length: rate * 2 }, (_, i) => 0.5 * Math.sin((2 * Math.PI * 200 * i) / rate))
  const f = new Faster(1.3, rate)
  const out: number[] = []
  for (let i = 0; i < tone.length; i += 9600) out.push(...f.push(tone.slice(i, i + 9600)))
  out.push(...f.push(new Float32Array(0), true))
  expect(out.length / rate).toBeGreaterThan(1.5)
  expect(out.length / rate).toBeLessThan(1.6)
  const body = out.slice(1000, -2000)
  let ups = 0
  for (let i = 1; i < body.length; i++) if (body[i - 1] < 0 && body[i] >= 0) ups++
  expect(ups / (body.length / rate)).toBeCloseTo(200, -1)
  for (let i = 1; i < body.length; i++) expect(Math.abs(body[i] - body[i - 1])).toBeLessThan(0.06)
  expect(new Faster(1, rate).push(tone)).toBe(tone)
})

test('只裁首尾的空白，句子中间的停顿留着', () => {
  const t = new Trim()
  const z = (n: number) => new Float32Array(n)
  const v = (n: number) => new Float32Array(n).fill(0.5)
  const got = [z(100), Float32Array.from([...z(20), ...v(30)]), Float32Array.from([...v(10), ...z(5)]), z(40), v(10), Float32Array.from([...v(5), ...z(50)]), z(100)].map(x => t.push(x).length)
  expect(got).toEqual([0, 30, 10, 0, 55, 5, 0])
})

test('英文里的数字写成单词再念，金额、日期、年份、编号各按各的念法', () => {
  const said: [string, string][] = [
    ['Our budget is 30 million yuan.', 'Our budget is thirty million RMB.'],
    ['It costs $5.2 million, or ¥36,500,000.', 'It costs five point two million dollars, or thirty-six million five hundred thousand RMB.'],
    ['RMB 300 million at 2.35%', 'three hundred million RMB at two point three five percent'],
    ['Raise it to 40% by March 15, 2027.', 'Raise it to forty percent by March fifteenth, twenty twenty-seven.'],
    ['in 2005 and 2010, the 21st and 3rd', 'in two thousand five and twenty ten, the twenty-first and third'],
    ['We sold 2000 units for 2050 dollars', 'We sold two thousand units for two thousand fifty dollars'],
    ['3-5 years, 10%-15%, down -0.5', 'three to five years, ten percent to fifteen percent, down minus zero point five'],
    ['Meet at 3:30 or 10:00 on the 20th in Q3', 'Meet at three thirty or ten on the twentieth in Q three'],
    ['Bond 102380012, O32, 1,234 lots', 'Bond one zero two three eight zero zero one two, O thirty-two, one thousand two hundred thirty-four lots'],
    ['March 2027 and May 5.', 'March twenty twenty-seven and May fifth.'],
    ['50000000 yuan', 'fifty million RMB'],
    ['No figures here.', 'No figures here.'],
  ]
  for (const [text, want] of said) expect(aloud(text)).toBe(want)
})

test('认得出虚拟声卡，并说得出会议软件里该选哪个麦克风', () => {
  const d = (kind: MediaDeviceKind, deviceId: string, label: string) => ({ kind, deviceId, label })
  const usual = [d('audioinput', 'default', 'Default - MacBook Air Microphone'), d('audiooutput', 's', 'MacBook Air Speakers'), d('audioinput', 't', 'Microsoft Teams Audio Device (Virtual)'), d('audiooutput', 't', 'Microsoft Teams Audio Device (Virtual)')]
  expect(findCable(usual)).toBeUndefined()
  expect(findCable([...usual, d('audioinput', 'bi', 'BlackHole 2ch (Virtual)'), d('audiooutput', 'bo', 'BlackHole 2ch (Virtual)')])).toEqual({ id: 'bo', mic: 'BlackHole 2ch' })
  expect(findCable([d('audioinput', 'default', 'Default - CABLE Output (VB-Audio Virtual Cable)'), d('audioinput', 'i', 'CABLE Output (VB-Audio Virtual Cable)'), d('audiooutput', 'default', 'Default - CABLE Input (VB-Audio Virtual Cable)'), d('audiooutput', 'o', 'CABLE Input (VB-Audio Virtual Cable)')])).toEqual({ id: 'o', mic: 'CABLE Output' })
  expect(findCable([d('audioinput', 'i', 'CABLE Output (VB-Audio Virtual Cable)')])).toBeUndefined()
})
