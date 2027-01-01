import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test, type Page } from '@playwright/test'
import { browser, lines, open, shot } from './kit.ts'

test.skip(!process.env.SITE_SERVER || process.platform !== 'darwin', '需要带服务器地址（含朗读）构建，并设置 SITE_SERVER；录音用 macOS 自带的朗读生成')

const dir = mkdtempSync(join(tmpdir(), 'cicada-interpret-'))
function speech(name: string, voice: string, said: string[], lead = 3): string {
  const silence = (s: number) => Buffer.alloc(Math.round(32000 * s))
  const parts = [silence(lead)]
  said.forEach((text, i) => {
    const f = join(dir, `${name}-${i}.wav`)
    execFileSync('say', ['-v', voice, '-o', f, '--data-format=LEI16@16000', text])
    const b = readFileSync(f)
    parts.push(b.subarray(b.indexOf('data') + 8), silence(1.2))
  })
  const pcm = Buffer.concat([...parts, silence(25)])
  const out = join(dir, `${name}.wav`)
  writeFileSync(out, Buffer.concat([header(pcm.length, 16000), pcm]))
  return out
}
function header(bytes: number, rate: number): Buffer {
  const h = Buffer.alloc(44)
  h.write('RIFF', 0); h.writeUInt32LE(36 + bytes, 4); h.write('WAVEfmt ', 8); h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22)
  h.writeUInt32LE(rate, 24); h.writeUInt32LE(rate * 2, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34); h.write('data', 36); h.writeUInt32LE(bytes, 40)
  return h
}

// 充当会议软件：共享一个标签页，只录它的声音
async function record(page: Page): Promise<() => Promise<string>> {
  await page.evaluate(async () => {
    const s = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: true })
    const ctx = new AudioContext({ sampleRate: 16000 })
    const node = ctx.createScriptProcessor(4096, 1, 1)
    const got: number[][] = []
    node.onaudioprocess = e => { got.push([...e.inputBuffer.getChannelData(0)]) }
    ctx.createMediaStreamSource(new MediaStream(s.getAudioTracks())).connect(node).connect(ctx.destination)
    ;(globalThis as Record<string, unknown>).got = got
  })
  return async () => {
    const pcm = Int16Array.from((await page.evaluate(() => (globalThis as unknown as { got: number[][] }).got.flat().map(x => Math.round(x * 1e4) / 1e4))).map(x => x * 32767))
    const wav = Buffer.concat([header(pcm.length * 2, 16000), Buffer.from(pcm.buffer)])
    writeFileSync(`test-results/heard-${Date.now()}.wav`, wav)
    const form = new FormData()
    form.set('file', new Blob([new Uint8Array(wav)], { type: 'audio/wav' }), 'a.wav')
    form.set('model', process.env.ASR_MODEL ?? 'local-asr/qwen3-asr-1.7b')
    return (await (await fetch(`${process.env.SITE_SERVER}/v1/audio/transcriptions`, { method: 'POST', body: form })).json() as { text: string }).text
  }
}

interface I { lag: { out?: number; in?: number }; page: string; problem: string }
const state = (page: Page) => page.evaluate(() => { const { interpreter: i } = (globalThis as unknown as { cicada: { live: { interpreter: I } } }).cicada.live; return { lag: i.lag, page: i.page, problem: i.problem } })
const rows = (page: Page) => page.evaluate(() => [...(globalThis as unknown as { cicada: { sessions: Map<string, { lines: { speaker: string; src: string; srcLang: string; dst?: string }[] }> } }).cicada.sessions.values()][0].lines)
const lags = (page: Page, way: 'out' | 'in') => page.evaluate(w => { const g = globalThis as unknown as { cicada: { live: { interpreter: I } }; lags: number[] }; g.lags = []; let was: number | undefined; setInterval(() => { const x = g.cicada.live?.interpreter.lag[w]; if (x !== undefined && x !== was) g.lags.push(was = x) }, 50) }, way)

test('我说中文，共享声音页的会议里听到英文，会议记录不会露出去', async () => {
  const mic = speech('zh', 'Tingting', ['好的，我们这边的预算是三千万元，由张敏负责。', '关于久期缺口，我们建议先把长久期国债的比例提高到百分之四十，然后再看利率走势，如果利率继续往下走，我们下个季度再做一次调整。', '那合同下周五之前能给到我们吗？', '另外，风控那边要求每个季度提供一次持仓报告，这一条请写进合同里。', '如果没有问题，我们下周三再开一次会。'], 8)
  const { context, page } = await browser({ args: ['--use-fake-device-for-media-stream', `--use-file-for-fake-audio-capture=${mic}%noloop`, '--auto-select-tab-capture-source-by-title=PLAYING'] })
  await open(page)
  await page.locator('.start').getByText('不采集').click()
  await page.getByRole('button', { name: '开始听' }).click()
  await expect(page.locator('.live-bar')).toBeVisible({ timeout: 30000 })
  const [voice] = await Promise.all([context.waitForEvent('page'), page.getByRole('switch', { name: '我说中文，对方听英文' }).or(page.getByLabel('我说中文，对方听英文')).first().click()])
  await expect(voice.getByText('声音已打开')).toBeVisible({ timeout: 15000 })
  await shot(voice, 'interpret-page')
  await expect(voice).toHaveTitle('喵记 · 英文声音')
  await voice.evaluate(() => { document.title = 'PLAYING' })
  const meeting = await context.newPage()
  await meeting.route('http://localhost/meeting', r => r.fulfill({ contentType: 'text/html', body: '<title>会议软件</title>' }))
  await meeting.goto('http://localhost/meeting')
  const heard = await record(meeting)
  await lags(page, 'out')
  await page.bringToFront()
  await expect.poll(async () => (await lines(page)).join(''), { timeout: 80000 }).toMatch(/下周[三3]/)
  await shot(page, 'interpret-out')
  await expect.poll(() => voice.locator('.sub-lines').innerText(), { timeout: 30000 }).toMatch(/Wednesday/)
  await shot(voice, 'interpret-page-lines')
  await page.waitForTimeout(6000)
  const text = await heard()
  const got = await rows(page)
  console.log('对方听到：', text, '\n每句延迟：', await page.evaluate(() => (globalThis as unknown as { lags: number[] }).lags), '\n' + got.map(l => `${l.speaker} ${l.src}\n   ${l.dst}`).join('\n'))
  expect(text).toMatch(/(30|thirty) million (RMB|renminbi)/i)
  expect(text).toMatch(/40|forty/i)
  expect(text).toMatch(/Friday/i)
  expect(text).toMatch(/quarter/i)
  expect(text).toMatch(/Wednesday/i)
  expect(got.map(l => l.src).join(''), '念英文时说的中文也不能丢').toMatch(/长久期国债的比例提高到.*季度.*下周五.*持仓报告/)
  expect(await voice.locator('body').innerText()).not.toMatch(/\p{Script=Han}/u)
  for (const l of got) expect(l.srcLang, l.src).toBe('zh-CN')
  expect((await state(page)).problem).toBe('')
  await Promise.all([voice.waitForEvent('close'), page.getByRole('button', { name: '结束' }).click()])
  await context.close()
})

test('对方说英文，我这边听到中文', async () => {
  const them = speech('en', 'Samantha', ["Our budget for next year is five million dollars.", 'We would like to sign the contract before the end of March.', 'Who will be responsible on your side?'], 1)
  const { context, page } = await browser({ args: ['--use-fake-device-for-media-stream', '--auto-select-tab-capture-source-by-title=PLAYING'] })
  const tab = await context.newPage()
  await tab.route('http://media.test/', r => r.fulfill({ contentType: 'text/html', body: `<title>PLAYING</title><audio id="a" src="data:audio/wav;base64,${readFileSync(them).toString('base64')}"></audio>` }))
  await tab.goto('http://media.test/')
  await page.bringToFront()
  // 前一句慢时后面几句会合在一起念，所以看念了什么，不数念了几次
  const spoken: string[] = []
  context.on('request', r => { if (r.url().endsWith('/audio/speech')) spoken.push((r.postDataJSON() as { input: string }).input) })
  await open(page)
  await page.locator('.start').getByText('浏览器标签页').click()
  await page.getByRole('button', { name: '开始听' }).click()
  await expect(page.locator('.live-bar')).toBeVisible({ timeout: 30000 })
  await page.getByLabel('对方说英文，我听中文').first().click()
  await lags(page, 'in')
  await tab.evaluate(() => (document.getElementById('a') as HTMLAudioElement).play())
  await expect.poll(() => spoken.join(''), { timeout: 60000 }).toMatch(/(?:500 ?|五百)万.*(?:3 ?|三)月.*负责/)
  await shot(page, 'interpret-in')
  const got = await rows(page)
  console.log('每句延迟：', await page.evaluate(() => (globalThis as unknown as { lags: number[] }).lags), '\n' + got.map(l => `${l.speaker} ${l.src}\n   ${l.dst}`).join('\n'))
  const zh = got.map(l => l.dst ?? '').join('')
  expect(zh).toMatch(/500 ?万|五百万/)
  expect(zh).toMatch(/3 ?月|三月/)
  expect((await state(page)).problem).toBe('')
  await context.close()
})

test('念出去的英文被“整个系统的声音”录回来时，不当成对方说的话', async () => {
  const mic = speech('back', 'Tingting', ['好的，我们这边的预算是三千万元，由张敏负责。', '那合同下周五之前能给到我们吗？'], 10)
  const { context, page } = await browser({ width: 1280, height: 720, dark: true, args: ['--use-fake-device-for-media-stream', `--use-file-for-fake-audio-capture=${mic}%noloop`, '--auto-select-tab-capture-source-by-title=PLAYING'] })
  await open(page)
  await page.locator('.start').getByText('不采集').click()
  await page.getByRole('button', { name: '开始听' }).click()
  await expect(page.locator('.live-bar')).toBeVisible({ timeout: 30000 })
  const [voice] = await Promise.all([context.waitForEvent('page'), page.getByLabel('我说中文，对方听英文').first().click()])
  await expect(voice.getByText('声音已打开')).toBeVisible({ timeout: 15000 })
  await voice.evaluate(() => { document.title = 'PLAYING' })
  await page.bringToFront()
  await page.evaluate(() => (globalThis as unknown as { cicada: { live: { shareAgain(s: string): Promise<void> } } }).cicada.live.shareAgain('tab'))
  await expect.poll(() => voice.locator('.sub-lines').innerText(), { timeout: 60000 }).toMatch(/Friday/)
  const loudest = page.evaluate(() => new Promise<number>(ok => { let top = 0; const l = (globalThis as unknown as { cicada: { live: { lane(t: string): { level: number } } } }).cicada.live; const t = setInterval(() => { top = Math.max(top, l.lane('remote').level) }, 50); setTimeout(() => { clearInterval(t); ok(top) }, 7000) }))
  expect(await loudest, '英文要真的被录回来，这个测试才有意义').toBeGreaterThan(0.01)
  await page.waitForTimeout(3000)
  await shot(page, 'interpret-dark')
  const got = await rows(page)
  console.log(got.map(l => `${l.speaker} ${l.src}`).join('\n'))
  expect(got.filter(l => l.srcLang === 'en')).toEqual([])
  expect(got.filter(l => l.speaker === 'me').length).toBe(2)
  await context.close()
})
