import { beforeEach, expect, test, vi } from 'vitest'
import { keepingWords } from '../../src/core/translate.ts'

const asked: string[] = []
let state: 'ready' | 'gesture' | 'broken' = 'ready'
let gate = () => true
let answer: () => Promise<string> = async () => '{"translation": "from the AI", "fixes": []}'
vi.stubGlobal('location', { href: 'http://localhost/' })
let download = Promise.resolve()
vi.stubGlobal('Translator', { create: async () => { await download; if (state === 'gesture' || !gate()) throw Object.assign(new Error(), { name: 'NotAllowedError' }); return { translate: async (t: string) => { if (state === 'broken') throw new Error('坏了'); return `Rough ${t.length}` } } } })
vi.mock('../../src/core/llm.ts', async old => ({ ...await old<object>(), chat: async (_: unknown, prompt: string) => { asked.push(prompt.split('Subtitle: ')[1]); return answer() } }))

const start = async (o: { ai?: boolean; live?: boolean; lines?: object[] } = {}) => {
  vi.resetModules()
  const { App } = await import('../../src/app/app.ts')
  const { DEFAULTS } = await import('../../src/app/settings.ts')
  const app = new App()
  app.folder = { note: () => {} } as never
  app.backup = { note: () => {} } as never
  app.db = { set: async () => {}, putSession: async () => {} } as never
  app.settings = { ...DEFAULTS, ai: { ...DEFAULTS.ai, baseUrl: o.ai === false ? '' : 'http://ai.test/v1', key: 'x', model: o.ai === false ? '' : 'm' } }
  const line = (id: string, src: string, more = {}) => ({ id, t: Number(id), speaker: 'them', src, srcLang: 'zh-CN', dstLang: 'en', ...more })
  app.sessions.set('s', { id: 's', title: '', startedAt: '', hasAudio: false, lines: o.lines ?? [line('1', '第一句话'), line('2', '第二句话说完了')] } as never)
  if (o.live !== false) app.live = { id: 's' } as never
  await app.setTranslate(true)
  await vi.waitFor(() => expect(app.settings.translate).toBe(true))
  await new Promise(r => setTimeout(r, 5))
  return { app, line, lines: () => app.get('s')!.lines.map(l => [l.dst, !!l.rough]), idle: () => vi.waitFor(() => expect(app.translatingCount).toBe(0)) }
}

beforeEach(() => { asked.length = 0; state = 'ready'; gate = () => true; download = Promise.resolve(); answer = async () => '{"translation": "from the AI", "fixes": []}' })

test('开会时用浏览器翻译，不请求 AI；会后翻译全文由 AI 重译', async () => {
  const { app, lines, idle } = await start()
  app.translate('s', '1'); app.translate('s', '2')
  await idle()
  expect(asked).toEqual([])
  expect(lines()).toEqual([['Rough 4', true], ['Rough 7', true]])
  app.live = undefined
  let go = (_: string) => {}
  const held = new Promise<string>(r => { go = r })
  answer = () => held
  await app.translateAll('s')
  await vi.waitFor(() => expect(asked).toHaveLength(2))
  expect(lines()[0]).toEqual(['Rough 4', true])
  go('{"translation": "from the AI", "fixes": []}')
  await idle()
  expect(lines()).toEqual([['from the AI', false], ['from the AI', false]])
})

test('重译完去掉标记，再点一次不重复翻译', async () => {
  const { app, lines, idle } = await start({ live: false })
  app.translate('s', '1'); app.translate('s', '2')
  await idle()
  await app.translateAll('s'); await idle()
  expect(lines()).toEqual([['from the AI', false], ['from the AI', false]])
  await app.translateAll('s')
  expect(app.translatingCount).toBe(0)
  expect(asked).toHaveLength(2)
  app.translate('s', '1'); await idle()
  expect(asked).toHaveLength(3)
})

test('一次点击只放行一个方向时，另一个方向先用 AI，下次点击后改用浏览器', async () => {
  let allowed = 1
  gate = () => allowed-- > 0
  answer = async () => '{"translation": "再来一句", "fixes": []}'
  const { app, line, idle } = await start({ lines: [] })
  app.sessions.set('s', { ...app.get('s')!, lines: [line('1', '中文一句'), line('2', 'One more', { srcLang: 'en' })] as never })
  app.translate('s', '1'); app.translate('s', '2')
  await idle()
  expect(app.get('s')!.lines.map(l => !!l.rough)).toEqual([true, false])
  expect(asked).toEqual(['One more'])
  allowed = 1
  await app.setTranslate(true)
  await new Promise(r => setTimeout(r, 5))
  app.updateLine('s', '2', l => ({ ...l, dst: undefined }))
  app.translate('s', '2')
  await idle()
  expect(asked).toHaveLength(1)
})

test('翻译组件下载时先用 AI 并说明一次，下载好后自动改用浏览器', async () => {
  let done = () => {}
  download = new Promise<void>(r => { done = r })
  const { app, lines, idle } = await start()
  const said = vi.spyOn(app, 'say')
  app.translate('s', '1'); await idle()
  expect(lines()[0]).toEqual(['from the AI', false])
  await vi.waitFor(() => expect(said).toHaveBeenCalledTimes(1), { timeout: 4000 })
  expect(said.mock.calls[0][0]).toContain('下载好之前先由 AI 翻译')
  done()
  await new Promise(r => setTimeout(r, 5))
  app.translate('s', '2'); await idle()
  expect(lines()[1]).toEqual(['Rough 7', true])
  expect(asked).toHaveLength(1)
})

test('翻译组件早就下载好时，不提示正在下载', async () => {
  const { app } = await start()
  const said = vi.spyOn(app, 'say')
  await new Promise(r => setTimeout(r, 2200))
  expect(said).not.toHaveBeenCalled()
})

test.each(['gesture', 'broken'] as const)('浏览器翻译用不了时改用 AI：%s', async s => {
  state = s
  const { app, lines, idle } = await start()
  app.translate('s', '1')
  await idle()
  expect(lines()[0]).toEqual(['from the AI', false])
  expect(app.translateProblem).toBeUndefined()
})

test('重译整场时，正在开的会不用排队，取消后停下', async () => {
  const { app, line, idle } = await start({ live: false })
  const many = Array.from({ length: 9 }, (_, i) => line(String(i + 1), `第${i}句话`))
  app.sessions.set('s', { ...app.get('s')!, lines: many as never })
  app.sessions.set('now', { ...app.get('s')!, id: 'now', lines: [line('1', '新的一句')] as never })
  let free = (_: string) => {}
  const held = new Promise<string>(r => { free = r })
  answer = () => held
  await app.translateAll('s')
  expect(app.translatingAll('s')).toBe(6)
  app.live = { id: 'now' } as never
  app.translate('now', '1')
  await vi.waitFor(() => expect(app.get('now')!.lines[0].dst).toBe('Rough 4'))
  app.stopTranslating('s')
  expect(app.translatingAll('s')).toBe(0)
  free('{"translation": "from the AI", "fixes": []}')
  await idle()
  expect(asked).toHaveLength(3)
})

test('没填 AI 接口时，翻译全文也用浏览器', async () => {
  const { app, lines, idle } = await start({ ai: false, live: false })
  await app.translateAll('s'); await idle()
  expect(lines()).toEqual([['Rough 4', true], ['Rough 7', true]])
  expect(asked).toEqual([])
})

test('浏览器翻译也保住英文热词：没丢就不动，大小写改回来，丢了才换写法重译', async () => {
  const words = ['NAV', 'iRisk', 'Carry', 'SAFE', '恒生O32'].map(word => ({ word }))
  const run = async (text: string, replies: string[]) => { const sent: string[] = []; const got = await keepingWords(text, words, /[\u4e00-\u9fff]/.test(text) ? 'en' : 'zh-CN', async t => { sent.push(t); return replies[sent.length - 1] ?? '' }); return { sent, got } }
  expect(await run('看 NAV', ['See the NAV'])).toEqual({ sent: ['看 NAV'], got: 'See the NAV' })
  expect((await run('iRisk 里没有', ['Not in IRISK'])).got).toBe('Not in iRisk')
  expect((await run('iRisk 停了', ['IRISK is down'])).got).toBe('iRisk is down')
  expect(await run('We need the NAV from iRisk.', ['我们需要 IRISK 的导航。', '我们需要 Q71 的 Q70 。'])).toEqual({ sent: ['We need the NAV from iRisk.', 'We need the Q70 from Q71 .'], got: '我们需要 iRisk 的 NAV。' })
  expect((await run('We need the NAV.', ['我们需要导航。', '我们需要。'])).got).toBe('我们需要导航。')
  expect((await run('We carry on, it is safe.', ['我们继续，很安全。'])).sent).toHaveLength(1)
  expect((await run('恒生O32 要升级', ['Hang Seng O32 needs an upgrade'])).got).toBe('Hang Seng O32 needs an upgrade')
})

test('中文术语按词库译成标准英文，反过来也一样', async () => {
  const pairs = [{ word: '永续债', english: 'perpetual bond' }, { word: '久期缺口', english: 'duration gap' }, { word: '敞口', english: 'exposure' }, { word: '票息', english: 'coupon' }, { word: '压降', english: 'reduce' }, { word: '城投', english: 'LGFV' }, { word: '基差', english: 'basis' }, { word: '信评', english: 'credit rating' }, { word: '信用评级', english: 'credit rating' }]
  const run = async (text: string, target: string, replies: string[]) => { const sent: string[] = []; const got = await keepingWords(text, pairs, target, async t => { sent.push(t); return replies[sent.length - 1] ?? '' }); return { sent, got } }
  expect(await run('这只永续债的久期缺口有点大', 'en', ['The duration gap of this perpetual debt is large', 'This Perpetual Bond has a large duration gap'])).toEqual({ sent: ['这只永续债的久期缺口有点大', '这只 perpetual bond 的 duration gap 有点大'], got: 'This perpetual bond has a large duration gap' })
  expect(await run('这只永续债的久期缺口有点大', 'en', ['The duration gap of this perpetual debt is large', 'This bond is large', 'The Q71 of this Q70 is large'])).toEqual({ sent: ['这只永续债的久期缺口有点大', '这只 perpetual bond 的 duration gap 有点大', '这只 Q70 的 Q71 有点大'], got: 'The duration gap of this perpetual bond is large' })
  expect((await run('先看两点，敞口降了，信评没变', 'en', ['Two points.', 'Two points. Exposure fell. The Credit Rating stays'])).got).toBe('Two points. Exposure fell. The credit rating stays')
  expect((await run('敞口不大', 'en', ['The exposure is small'])).sent).toHaveLength(1)
  expect(await run('票息3%', 'en', ['Ticket 3%', 'coupon 3%'])).toEqual({ sent: ['票息3%', 'coupon 3%'], got: 'Coupon 3%' })
  expect((await run('压降敞口', 'en', ['Pressure', 'Cut', 'Q70Q71'])).got).toBe('Reduce exposure')
  expect((await run('The perpetual bonds of LGFV issuers', 'zh-CN', ['永久债券的发行人', 'Q71 发行人的 Q70'])).got).toBe('城投发行人的永续债')
  expect(await run('The perpetual bonds of LGFV issuers', 'zh-CN', ['永久债券的发行人', 'Q71 发行人', '城投发行人的永续债'])).toEqual({ sent: ['The perpetual bonds of LGFV issuers', 'The Q70 of Q71 issuers', 'The 永续债 of 城投 issuers'], got: '城投发行人的永续债' })
  expect((await run('Its credit rating', 'zh-CN', ['它的信贷评分', '它的 Q70'])).got).toBe('它的信用评级')
  expect((await run('On a monthly basis', 'zh-CN', ['每月'])).sent).toHaveLength(1)
})

test('整理 Edge 译文里混进的标点', async () => {
  const run = (reply: string, target: string) => keepingWords('x', [], target, async () => reply)
  expect(await run('Hello everyone， I am Zhang Min ， do we want to reduce our positions ？', 'en')).toBe('Hello everyone, I am Zhang Min, do we want to reduce our positions?')
  expect(await run('six months ⼌ interest rate unchanged. It fell 1,200 at 3:00', 'en')).toBe('Six months, interest rate unchanged. It fell 1,200 at 3:00')
  expect(await run('持续时间差距太大,请减少。可以吗?', 'zh-CN')).toBe('持续时间差距太大，请减少。可以吗？')
  expect(await run('共 1,200 万,3:00 开始', 'zh-CN')).toBe('共 1,200 万,3:00 开始')
})
