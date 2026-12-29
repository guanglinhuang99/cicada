import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { gunzipSync } from 'node:zlib'
import { afterEach, expect, test, vi } from 'vitest'
import { TinyAsr } from '../../src/asr/tinyasr.ts'

const AUDIO = join(process.env.TEST_AUDIO ?? join(process.env.HOME ?? '', 'build/audio'), 'meeting-full.wav')
const MODELS = ['zh.tzf.gz', 'silero_vad.onnx.gz'].map(f => join('public/models', f))
afterEach(() => vi.restoreAllMocks())

test.skipIf(![AUDIO, ...MODELS].every(existsSync))('电脑跟不上时，每次重新识别的录音不会越来越长', { timeout: 300000 }, async () => {
  const [model, vad] = MODELS.map(f => gunzipSync(readFileSync(f)))
  const asr = await TinyAsr.create(await WebAssembly.compile(readFileSync('public/asr/tinyasr.wasm')))
  asr.load(model, vad)
  let now = 0
  vi.spyOn(performance, 'now').mockImplementation(() => (now += 20000))
  const session = asr.session('zh-Hans', [], 1.3, false)
  const raw = readFileSync(AUDIO)
  const pcm = Float32Array.from(new Int16Array(raw.buffer.slice(raw.byteOffset + 44, raw.byteOffset + 44 + ((raw.length - 44) & ~1))), v => v / 32768)
  let longest = 0
  let words = 0
  for (let i = 0; i < pcm.length; i += 2560) for (const e of session.push(pcm.subarray(i, i + 2560))) {
    if (e.type === 'commit') { words += e.words.length; longest = Math.max(longest, e.words.at(-1)!.end - e.words[0].start) }
    if (e.type === 'partial' && e.open.length) longest = Math.max(longest, e.open.at(-1)!.end - e.open[0].start)
  }
  session.free()
  expect(words).toBeGreaterThan(100)
  expect(longest).toBeLessThan(25)
})
