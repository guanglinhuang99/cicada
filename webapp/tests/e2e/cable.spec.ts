import { execFileSync, spawn } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { expect, test, type Page } from '@playwright/test'
import { audio, browser, open, shot } from './kit.ts'

// 录音是中文“我们这边的预算是三千万元，由张敏负责。那合同下周五之前能给到我们吗？”，用 Linux 的虚拟声卡装成 VB-CABLE，另开一个浏览器充当会议软件
const SAID = 'cable-zh.wav'
test.skip(!process.env.SITE_SERVER || process.platform !== 'linux' || !existsSync(audio(SAID)), '需要 Linux、PulseAudio、带服务器地址和朗读的构建、SITE_SERVER、录音 cable-zh.wav')

const pactl = (...a: string[]) => execFileSync('pactl', a, { encoding: 'utf8' }).trim()
const made: string[] = []
const load = (...a: string[]) => made.push(pactl('load-module', ...a))
const unload = () => { for (const m of made.splice(0).reverse()) pactl('unload-module', m) }
test.beforeEach(() => {
  load('module-null-sink', 'sink_name=spk', 'sink_properties=device.description=Speakers')
  load('module-null-sink', 'sink_name=room', 'sink_properties=device.description=Room')
  load('module-remap-source', 'master=room.monitor', 'source_name=mic', 'source_properties=device.description=Mic')
  pactl('set-default-sink', 'spk'); pactl('set-default-source', 'mic')
})
test.afterEach(unload)
const cable = () => {
  load('module-null-sink', 'sink_name=cable', "sink_properties='device.description=\"CABLE Input\"'")
  load('module-remap-source', 'master=cable.monitor', 'source_name=cable_mic', "source_properties='device.description=\"CABLE Output\"'")
}

async function software(): Promise<Page> {
  const { context, page } = await browser({ args: ['--use-fake-ui-for-media-stream'] })
  await context.route('http://localhost/meeting', r => r.fulfill({ contentType: 'text/html; charset=utf-8', body: '<title>会议软件</title>' }))
  await page.goto('http://localhost/meeting')
  await page.evaluate(async () => {
    const d = (await navigator.mediaDevices.enumerateDevices()).find(x => x.kind === 'audioinput' && x.label === 'CABLE Output')!
    const s = await navigator.mediaDevices.getUserMedia({ audio: { deviceId: { exact: d.deviceId }, echoCancellation: false } })
    const ctx = new AudioContext({ sampleRate: 16000 })
    const node = ctx.createScriptProcessor(4096, 1, 1)
    const g = globalThis as unknown as { got: number[] }
    g.got = []
    node.onaudioprocess = e => { for (const v of e.inputBuffer.getChannelData(0)) g.got.push(v) }
    ctx.createMediaStreamSource(s).connect(node).connect(ctx.destination)
  })
  return page
}
async function hears(page: Page, name: string, seconds: number): Promise<string> {
  await page.evaluate(() => { (globalThis as unknown as { got: number[] }).got = [] })
  const say = spawn('paplay', ['--device=room', audio(SAID)])
  await page.waitForTimeout(seconds * 1000)
  say.kill()
  const pcm = Int16Array.from(await page.evaluate(() => (globalThis as unknown as { got: number[] }).got.map(x => Math.round(x * 1e4) / 1e4)), x => x * 32767)
  const h = Buffer.from(readFileSync(audio(SAID)).subarray(0, 44))
  h.write('fmt ', 12); h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22); h.writeUInt32LE(16000, 24); h.writeUInt32LE(32000, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34); h.write('data', 36); h.writeUInt32LE(36 + pcm.byteLength, 4); h.writeUInt32LE(pcm.byteLength, 40)
  const form = new FormData()
  form.set('file', new Blob([new Uint8Array(Buffer.concat([h, Buffer.from(pcm.buffer)]))], { type: 'audio/wav' }), 'a.wav')
  form.set('model', process.env.ASR_MODEL ?? 'local-asr/qwen3-asr-1.7b')
  const text = (await (await fetch(`${process.env.SITE_SERVER}/v1/audio/transcriptions`, { method: 'POST', body: form })).json() as { text: string }).text
  console.log(name, '：', text)
  return text
}
// 新浏览器头一次开会要先下载识别用的基础文件，离服务器远时要十几秒，下完再说话，免得把下载时间算成没声音
async function first(page: Page): Promise<void> {
  const ready = page.waitForEvent('requestfinished', { predicate: r => r.url().endsWith('.wasm'), timeout: 60000 })
  await start(page)
  await ready
}
async function start(page: Page): Promise<void> {
  await open(page)
  await page.locator('.start').getByText('不采集').click()
  await page.getByRole('button', { name: '开始听' }).click()
  await expect(page.locator('.live-bar')).toBeVisible({ timeout: 30000 })
}
const HAN = /\p{Script=Han}{3}/u
const ways = (page: Page) => page.getByLabel('我说中文，对方听英文').first()

test('会议软件的麦克风选虚拟声卡：开着只听到英文，关掉是自己的声音，结束时提醒换回来', async () => {
  cable()
  const { context, page } = await browser({ args: ['--use-fake-ui-for-media-stream'] })
  await first(page)
  const pages = context.pages().length
  await ways(page).click()
  await expect(page.getByText('在会议软件里把麦克风选成“CABLE Output”，别静音，否则对方听不到英文')).toBeVisible()
  await expect(page.getByText('请戴耳机')).toHaveCount(0)
  await shot(page, 'cable')
  expect(context.pages().length, '有虚拟声卡时不弹声音页').toBe(pages)
  const meet = await software()
  const english = await hears(meet, '同声传译时', 26)
  expect(english).toMatch(/(30|thirty) million/i)
  expect(english).toMatch(/Friday/i)
  expect(english).not.toMatch(HAN)
  await ways(page).click()
  expect(await hears(meet, '关掉后', 10)).toMatch(/三千万|3000 ?万/)
  await page.getByRole('button', { name: '结束', exact: true }).click()
  await expect(page.getByText('把会议软件的麦克风从“CABLE Output”换回平时的')).toBeVisible()
  await shot(page, 'cable-end')

  await page.getByRole('button', { name: '新建会议' }).click()
  await start(page)
  expect(await hears(meet, '下一场会没开同声传译', 10), '用过一次后，每场会都先传自己的声音').toMatch(/三千万|3000 ?万/)
  await meet.context().close()
  await context.close()
})

test('开会中途装好虚拟声卡，不用重开会', async () => {
  const { context, page } = await browser({ args: ['--use-fake-ui-for-media-stream'] })
  await first(page)
  const [voice] = await Promise.all([context.waitForEvent('page'), ways(page).click()])
  await page.bringToFront()
  await page.getByText('不想共享声音？让对方从麦克风听英文').click()
  await shot(page, 'cable-install')
  cable()
  await page.evaluate(() => navigator.mediaDevices.dispatchEvent(new Event('devicechange'))) // Linux 上没有 udev 时浏览器不发
  await expect(page.getByText('虚拟声卡装好了，还差一步')).toBeVisible()
  await page.getByRole('button', { name: '知道了' }).click()
  await voice.close()
  await expect(page.getByText('在会议软件里把麦克风选成“CABLE Output”，别静音，否则对方听不到英文')).toBeVisible()
  const meet = await software()
  await expect.poll(() => page.evaluate(() => (globalThis as unknown as { cicada: { live: { model: string } } }).cicada.live.model), { timeout: 60000 }).toBe('ready')
  expect(await hears(meet, '中途装好', 34)).toMatch(/Friday/i)
  await meet.context().close()
  await context.close()
})
