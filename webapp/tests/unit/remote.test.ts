import { describe, expect, it, vi } from 'vitest'
import { asrConfig, restore } from '../../src/app/settings.ts'
import { Draft } from '../../src/asr/draft.ts'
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
    const hear: Hear = async () => { if (fails-- > 0) throw new ServerError('x'); return { text: `第${'甲乙丙'[n++]}句。` } }
    const got: AsrEvent[] = []
    const away: boolean[] = []
    const s = new RemoteLive(hear, vad([[speech(0)], [speech(2)]], [speech(4)]), none, [], 10, e => got.push(...e), a => away.push(a), 1)
    await s.push(new Float32Array(32000))
    expect(s.heard).toBe(11)
    await s.push(new Float32Array(32000))
    await vi.waitFor(() => expect(texts(got)).toEqual(['第甲句。', '第乙句。']))
    expect(s.heard).toBe(14)
    await s.finish()
    expect(texts(got)).toEqual(['第甲句。', '第乙句。', '第丙句。'])
    expect(away).toEqual([true, false])
    expect(got.flatMap(e => (e.type === 'commit' ? [Math.round(e.words[0].start)] : []))).toEqual([10, 12, 14])
  })
  it('结束时一直连不上就报出来，不会一直等', async () => {
    const down: Hear = async () => { throw new ServerError('连不上') }
    await expect(new RemoteLive(down, vad([], [speech(0)]), none, [], 0, () => {}, () => {}, 1).finish()).rejects.toThrow('连不上')
    await expect(new RemoteFile(down, vad([[speech(0)]]), none, [], false, 1).push(new Float32Array(1))).rejects.toThrow('连不上')
  })
})

describe('只发读音相近的热词', () => {
  const list = ['大横琴', '信用风险', 'CMBS']
  const once = () => vad([[speech(0)]])
  const run = async (hear: Hear, guess: string) => { const s = new RemoteLive(hear, once(), none, list, 0, () => {}, () => {}, 1); s.peek = false; s.guess = guess; await s.push(new Float32Array(1)); await s.finish() }
  it('开会时按临时文字挑，只发一次；都不像就发整张表', async () => {
    const sent: string[][] = []
    const hear: Hear = async (_, words) => { sent.push(words); return { text: '好。' } }
    await run(hear, '我们去大很勤看看')
    await run(hear, '今天天气')
    expect(sent).toEqual([['大横琴'], list])
  })
  it('导入时有词听着像却没写对，才带着它重听一遍；会后复查只听一遍', async () => {
    const sent: string[][] = []
    const file = (first: string, single = false) => new RemoteFile(async (_, words) => { sent.push(words); return { text: words.length === 1 ? '去大横琴。' : first } }, once(), none, list, single, 1).push(new Float32Array(1))
    expect(wordsText(await file('去大很勤。'))).toBe('去大横琴。')
    expect(sent).toEqual([list, ['大横琴']])
    sent.length = 0
    expect(wordsText(await file('在大横琴。'))).toBe('在大横琴。')
    expect(wordsText(await file('今天天气。'))).toBe('今天天气。')
    expect(wordsText(await file('去大很勤。', true))).toBe('去大很勤。')
    expect(sent).toEqual([list, list, list])
  })
})

describe('本机出临时文字，识别服务定稿', () => {
  const w = (text: string, start: number) => ({ text, start, end: start + 0.4 })
  const shown = (d: Draft) => d.words.map(x => x.text).join('')
  it('定稿前一直显示，定稿后只去掉已经定稿的部分', () => {
    const d = new Draft(0)
    d.add([{ type: 'commit', words: [w('甲', 1), w('乙', 2)] }, { type: 'partial', words: [w('丙', 4)] }])
    expect(shown(d)).toBe('甲乙丙')
    d.settle(3)
    expect(shown(d)).toBe('丙')
    d.add([{ type: 'commit', words: [w('丙', 4)] }, { type: 'partial', words: [w('丁', 5)] }])
    expect(shown(d)).toBe('丙丁')
  })
  it('本机慢了，迟到的旧话不会再冒出来', () => {
    const d = new Draft(0)
    d.settle(3)
    d.add([{ type: 'commit', words: [w('甲', 1)] }, { type: 'partial', words: [w('乙', 2), w('丙', 4)] }])
    expect(shown(d)).toBe('丙')
  })
  it('断线很久也只留最近的话', () => {
    const d = new Draft(0)
    for (let i = 0; i < 500; i++) d.add([{ type: 'commit', words: [w('字', i)] }])
    expect(d.words.length).toBeLessThan(200)
  })
  it('有本机临时文字时，没说完的话不发给识别服务，说完只发一次', async () => {
    const sent: number[] = []
    const got: AsrEvent[] = []
    let open: Speech | undefined = speech(0, 2)
    const v = { push: async () => (open ? [] : [speech(0, 3)]), finish: () => [], get current() { return open } } as unknown as Vad
    const s = new RemoteLive(async pcm => { sent.push(pcm.length / 16000); return { text: '好。' } }, v, none, [], 10, e => got.push(...e), () => {}, 1)
    const tick = () => new Promise(ok => setTimeout(ok, 5))
    s.peek = false
    await s.push(new Float32Array(1)); await tick()
    expect(sent).toEqual([])
    s.peek = true
    await s.push(new Float32Array(1)); await tick()
    expect(sent).toEqual([2])
    s.peek = false
    open = undefined
    await s.push(new Float32Array(1)); await tick()
    expect(sent).toEqual([2, 3])
    expect(got.flatMap(e => (e.type === 'commit' ? [e.until] : []))).toEqual([13])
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
