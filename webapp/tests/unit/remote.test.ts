import { describe, expect, it } from 'vitest'
import { asrConfig, restore } from '../../src/app/settings.ts'
import { Hotwords } from '../../src/asr/hotwords.ts'
import { place, RemoteFile, RemoteLive, ServerError, type Hear } from '../../src/asr/remote.ts'
import type { AsrEvent } from '../../src/asr/types.ts'
import type { Speech, Vad } from '../../src/asr/vad.ts'
import { polish } from '../../src/asr/words.ts'
import { wordsText } from '../../src/core/lines.ts'

const none = new Hotwords([], 0, [])
const speech = (at: number, seconds = 1): Speech => ({ at, pcm: new Float32Array(seconds * 16000) })
function vad(found: Speech[][], last: Speech[] = []): Vad { return { push: async () => found.shift() ?? [], finish: () => last, current: undefined } as unknown as Vad }
const texts = (es: AsrEvent[]) => es.flatMap(e => (e.type === 'commit' ? [wordsText(e.words)] : []))

describe('在服务器上识别', () => {
  it('字的时间落在有声音的地方，跳过停顿，不倒退', () => {
    const pcm = new Float32Array(16000 * 4)
    for (const [a, b] of [[0.5, 1.5], [2.5, 3.5]]) pcm.fill(0.3, a * 16000, b * 16000)
    const ws = place('先看，再说。', pcm)
    expect(ws.map(w => w.text)).toEqual(['先', '看，', '再', '说。'])
    expect(ws.map(w => Math.round(w.start * 10) / 10)).toEqual([0.5, 1, 2.5, 3])
    expect(ws[1].end).toBeLessThan(1.6)
    expect(place('静音', new Float32Array(16000)).every(w => Number.isFinite(w.start) && w.end > w.start)).toBe(true)
  })
  it('拆开的字母合回热词，中文数字写成阿拉伯数字', () => {
    const ws = place('下周 I A M C那边占百分之十五。', new Float32Array(64000).fill(0.1))
    expect(wordsText(polish(ws, new Hotwords(['IAMC'], 0, [])))).toBe('下周IAMC 那边占15%。')
  })
  it('断线时不丢话，连上后按顺序补上', async () => {
    let fails = 3
    let n = 0
    const hear: Hear = async () => { if (fails-- > 0) throw new ServerError('x'); return `第${'甲乙丙'[n++]}句。` }
    const got: AsrEvent[] = []
    const away: boolean[] = []
    const s = new RemoteLive(hear, vad([[speech(0)], [speech(2)]], [speech(4)]), none, [], 10, e => got.push(...e), a => away.push(a), 1)
    await s.push(new Float32Array(32000))
    expect(s.heard).toBe(11)
    await s.push(new Float32Array(32000))
    await new Promise(ok => setTimeout(ok, 30))
    expect(texts(got)).toEqual(['第甲句。', '第乙句。'])
    expect(s.heard).toBe(14)
    await s.finish()
    expect(texts(got)).toEqual(['第甲句。', '第乙句。', '第丙句。'])
    expect(away).toEqual([true, false])
    expect(got.flatMap(e => (e.type === 'commit' ? [Math.round(e.words[0].start)] : []))).toEqual([10, 12, 14])
  })
  it('结束时一直连不上就报出来，不会一直等', async () => {
    const down: Hear = async () => { throw new ServerError('连不上') }
    await expect(new RemoteLive(down, vad([], [speech(0)]), none, [], 0, () => {}, () => {}, 1).finish()).rejects.toThrow('连不上')
    await expect(new RemoteFile(down, vad([[speech(0)]]), none, [], 1).push(new Float32Array(1))).rejects.toThrow('连不上')
  })
})

describe('网站预先填好的服务', () => {
  const site = { asr: { baseUrl: 'https://a/v1', key: '', model: 'r' }, ai: { baseUrl: 'https://a/v1', key: '', model: 'm' }, industry: '' }
  it('没填过的人直接用上，填过一半也不动', () => {
    expect(restore({ ai: { baseUrl: '', key: '', model: '' } }, site)).toMatchObject({ ai: site.ai, asrApi: site.asr, engine: 'server' })
    expect(restore({ ai: { baseUrl: 'https://b/v1', key: '', model: '' } }, site).ai).toEqual({ baseUrl: 'https://b/v1', key: '', model: '' })
  })
  it('地址相同才共用 Key，不会把 Key 发给别的服务', () => {
    const s = { ...restore(undefined, site), engine: 'server' as const, ai: { ...site.ai, key: 'k' } }
    expect(asrConfig(s)?.key).toBe('k')
    expect(asrConfig({ ...s, asrApi: { ...site.asr, baseUrl: 'https://b/v1' } })?.key).toBe('')
    expect(asrConfig({ ...s, engine: 'local' })).toBeUndefined()
  })
})
