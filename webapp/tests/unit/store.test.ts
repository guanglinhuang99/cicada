import 'fake-indexeddb/auto'
import { expect, test } from 'vitest'
import { CHUNK, Db } from '../../src/store/db.ts'
import { AudioReader, Recorder, wav } from '../../src/audio/record.ts'
import { Resampler } from '../../src/audio/resample.ts'

test('录音分段保存、跳过静音段、两轨混合', async () => {
  const db = await Db.open('t1')
  const mic = new Recorder(db, 's', 'mic', e => { throw e })
  const remote = new Recorder(db, 's', 'remote', e => { throw e })
  const half = new Float32Array(CHUNK).fill(0.25)
  mic.push(new Float32Array(CHUNK)); mic.push(half); mic.push(half.slice(0, 1000))
  remote.push(half)
  await mic.finish(); await remote.finish()
  expect(await db.audio('s', 'mic', 0)).toBeUndefined()
  expect(await db.chunks('s', 'mic')).toBe(3)
  const r = new AudioReader(db, 's')
  const x = await r.slice('mic', 4.9, 5.1)
  expect(x[0]).toBe(0)
  expect(x.at(-1)).toBeCloseTo(0.25, 3)
  const b = await wav(db, 's', ['mic', 'remote'])
  expect(b!.size).toBe(44 + (CHUNK * 2 + 1000) * 2)
  await db.remove('s')
  expect(await db.chunks('s', 'mic')).toBe(0)
})

test('降采样分块结果和整段一样，不丢低频、滤掉高频', () => {
  const tone = (f: number) => Float32Array.from({ length: 48000 }, (_, i) => Math.sin((2 * Math.PI * f * i) / 48000))
  const run = (x: Float32Array, step: number) => { const r = new Resampler(48000); const out: number[] = []; for (let i = 0; i < x.length; i += step) out.push(...r.push(x.slice(i, i + step))); return out }
  const rms = (x: number[]) => Math.sqrt(x.slice(500, -500).reduce((a, b) => a + b * b, 0) / (x.length - 1000))
  expect(run(tone(1000), 128)).toEqual(run(tone(1000), 48000))
  expect(Math.abs(run(tone(1000), 128).length - 16000)).toBeLessThan(30)
  expect(rms(run(tone(1000), 128))).toBeCloseTo(0.707, 2)
  expect(rms(run(tone(10000), 128))).toBeLessThan(0.01)
})
