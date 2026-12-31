import { expect, test, vi } from 'vitest'
import { Hotwords, readTokens } from '../../src/asr/hotwords.ts'
import { LIVE, MODELS, ORIGINS } from '../../src/asr/catalog.ts'
import { PASSAGE, SENTENCE, Vad, type Cut } from '../../src/asr/vad.ts'
import { Search, type Ort, type Parts } from '../../src/asr/xasr.ts'

class Tensor { data: unknown; constructor(_: string, data: unknown) { this.data = data } }
const ort = { Tensor } as unknown as Ort

async function pieces(cut: Cut, plan: [on: boolean, seconds: number][]): Promise<number[]> {
  const model = { run: async (i: { input: { data: Float32Array } }) => ({ output: { data: [i.input.data.at(-1)! > 0 ? 0.9 : 0] }, stateN: { data: new Float32Array(256) } }) }
  const vad = new Vad(ort, model as never, cut)
  const out = []
  for (const [on, seconds] of plan) out.push(...await vad.push(new Float32Array(seconds * 16000).fill(on ? 0.5 : 0)))
  return [...out, ...vad.finish()].map(s => Math.round(s.pcm.length / 16000))
}

test('开会时停一下就断句；整段转写时连着上下文一起听，太长才在停顿处断开', async () => {
  const talk: [boolean, number][] = [[true, 4], [false, 1], [true, 4], [false, 1], [true, 4], [false, 5]]
  expect(await pieces(SENTENCE, talk)).toEqual([5, 5, 5])
  expect(await pieces(PASSAGE, talk)).toHaveLength(1)
  expect(await pieces(PASSAGE, [[true, 21], [false, 0.5], [true, 4], [false, 5]])).toHaveLength(2)
  expect(Math.max(...await pieces(PASSAGE, [[true, 70]]))).toBeLessThanOrEqual(32)
})

test('有没有字拿不准时宁可写出来，明显没有字时不多写', async () => {
  const tokens = readTokens('<blk> 0\n▁好 1')
  const heard = async (blank: number, word: number) => {
    const parts = { decoder: { inputMetadata: [{ isTensor: true, type: 'int64' }], run: async () => ({ decoder_out: { data: new Float32Array(512) } }) }, joiner: { run: async (i: { encoder_out: { data: Float32Array } }) => ({ logit: { data: Float32Array.from(Array.from({ length: i.encoder_out.data.length / 512 }, () => [blank, word]).flat()) }  }) }, tokens } as unknown as Parts
    const s = new Search(ort, parts, new Hotwords([], 0, tokens))
    await s.frame(new Float32Array(512), 0)
    return s.best().length
  }
  expect(await heard(1, 0.7)).toBe(1)
  expect(await heard(1, 0)).toBe(0)
})

test('换了识别模型，下载过旧模型的浏览器先下好新的再清掉旧的；没换过的不下载', async () => {
  const kept = new Map(['xasr-live.bin', ...MODELS.map(m => m.file)].map(f => [`https://x.test/cicada-model/${f}`, 1]))
  const cache = { keys: async () => [...kept.keys()].map(url => ({ url })), delete: async (r: { url: string }) => kept.delete(r.url) }
  vi.stubGlobal('caches', { open: async () => cache, delete: async () => true })
  const { renew } = await import('../../src/asr/modelstore.ts')
  await expect(renew(async () => { throw new Error('断网') })).rejects.toThrow('断网')
  expect(kept.size).toBe(MODELS.length + 1)
  let fetched = 0
  await renew(async () => { fetched++ })
  await renew(async () => { fetched++ })
  expect(fetched).toBe(1)
  expect([...kept.keys()].map(k => k.split('/').at(-1))).toEqual(MODELS.map(m => m.file))
  expect(ORIGINS[LIVE].archive).toContain('960ms')
  vi.unstubAllGlobals()
})

test('部署方可以换成自己的识别模型：文件名、大小和校验值都换，名称不变；没设时用公开的', async () => {
  const { own } = await import('../../src/asr/catalog.ts')
  const base = MODELS[0]!
  expect(own(base)).toBe(base)
  expect(own(base, '{"file":"x.bin","bytes":1,"download":2,"sha256":"ab"}')).toEqual({ file: 'x.bin', name: base.name, bytes: 1, download: 2, sha256: 'ab' })
})
