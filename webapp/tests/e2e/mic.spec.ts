import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test, type BrowserContext, type Page } from '@playwright/test'
import { browser, open, shot } from './kit.ts'

const ZIP = 'dist/miuji-mic.zip'
test.skip(!process.env.SITE_SERVER || process.platform !== 'darwin' || !existsSync(ZIP) || process.env.PW_CHANNEL !== 'chromium', '需要带服务器地址、朗读和 VITE_MIC_SITE 构建，设置 SITE_SERVER 和 PW_CHANNEL=chromium（Chrome 正式版不让自动测试加载插件）')

const dir = mkdtempSync(join(tmpdir(), 'cicada-mic-'))

// 和使用者装的是同一个 zip，只把喵记的网址换成测试用的
function plugin(): string {
  execFileSync('unzip', ['-oq', ZIP, '-d', join(dir, 'plugin')])
  const f = join(dir, 'plugin', 'manifest.json')
  const m = JSON.parse(readFileSync(f, 'utf8')) as { host_permissions: string[]; content_scripts: { js: string[]; matches: string[] }[] }
  const site = new URL(process.env.SITE ?? 'http://localhost:4173')
  const mine = `${site.protocol}//${site.hostname}/*`
  m.host_permissions[0] = mine
  m.content_scripts.find(c => c.js[0] === 'site.js')!.matches = [mine]
  writeFileSync(f, JSON.stringify(m))
  return join(dir, 'plugin')
}

function mic(): string {
  const out = join(dir, 'mic.wav')
  execFileSync('say', ['-v', 'Tingting', '-o', out, '--data-format=LEI16@16000', '[[slnc 1500]]我们这边的预算是三千万元，由张敏负责。[[slnc 2500]]那合同下周五之前能给到我们吗？[[slnc 3000]]'])
  return out
}

const HOST = 'https://meet.google.com/abc-defg-hij'
// 充当网页会议：用选中的麦克风通话，录下对方那一端听到的声音
async function meeting(context: BrowserContext): Promise<Page> {
  await context.grantPermissions(['microphone'], { origin: 'https://meet.google.com' })
  const page = await context.newPage()
  await page.route(HOST, r => r.fulfill({ contentType: 'text/html; charset=utf-8', headers: { 'content-type': 'text/html; charset=utf-8', 'content-security-policy': "default-src 'self'; script-src 'none'" }, body: '<title>会议</title><button>加入</button>' }))
  await page.goto(HOST)
  await page.getByText('加入').click()
  return page
}
interface Call { got: number[]; track: MediaStreamTrack }
const inputs = (page: Page) => page.evaluate(async () => (await navigator.mediaDevices.enumerateDevices()).filter(d => d.kind === 'audioinput').map(d => d.label))
async function call(page: Page): Promise<void> {
  await page.evaluate(async () => {
    (await navigator.mediaDevices.getUserMedia({ audio: true })).getTracks().forEach(t => t.stop())
    const id = (await navigator.mediaDevices.enumerateDevices()).find(d => d.label === '喵记麦克风')!.deviceId
    const s = await navigator.mediaDevices.getUserMedia({ audio: { deviceId: { exact: id }, echoCancellation: true } })
    const [track] = s.getAudioTracks()
    if (track.label !== '喵记麦克风' || track.getSettings().deviceId !== id) throw new Error('选中的麦克风对不上')
    const [a, b] = [new RTCPeerConnection(), new RTCPeerConnection()]
    a.onicecandidate = e => void b.addIceCandidate(e.candidate ?? undefined)
    b.onicecandidate = e => void a.addIceCandidate(e.candidate ?? undefined)
    const call: Call = { got: [], track }
    b.ontrack = e => {
      const out = new Audio(); out.srcObject = e.streams[0]; out.muted = true; void out.play()
      const ctx = new AudioContext({ sampleRate: 16000 })
      const node = ctx.createScriptProcessor(4096, 1, 1)
      node.onaudioprocess = x => { for (const v of x.inputBuffer.getChannelData(0)) call.got.push(v) }
      ctx.createMediaStreamSource(e.streams[0]).connect(node).connect(ctx.destination)
    }
    a.addTrack(track, s)
    await a.setLocalDescription(await a.createOffer()); await b.setRemoteDescription(a.localDescription!)
    await b.setLocalDescription(await b.createAnswer()); await a.setRemoteDescription(b.localDescription!)
    ;(globalThis as unknown as { call: Call }).call = call
  })
}
async function hears(page: Page, name: string, seconds: number): Promise<string> {
  await page.evaluate(() => { (globalThis as unknown as { call: Call }).call.got = [] })
  await page.waitForTimeout(seconds * 1000)
  const pcm = Int16Array.from(await page.evaluate(() => (globalThis as unknown as { call: Call }).call.got.map(x => Math.round(x * 1e4) / 1e4)), x => x * 32767)
  const h = Buffer.alloc(44)
  h.write('RIFF', 0); h.writeUInt32LE(36 + pcm.byteLength, 4); h.write('WAVEfmt ', 8); h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22); h.writeUInt32LE(16000, 24); h.writeUInt32LE(32000, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34); h.write('data', 36); h.writeUInt32LE(pcm.byteLength, 40)
  const wav = Buffer.concat([h, Buffer.from(pcm.buffer)])
  writeFileSync(`test-results/mic-${name}.wav`, wav)
  const form = new FormData()
  form.set('file', new Blob([new Uint8Array(wav)], { type: 'audio/wav' }), 'a.wav')
  form.set('model', process.env.ASR_MODEL ?? 'local-asr/qwen3-asr-1.7b')
  const text = (await (await fetch(`${process.env.SITE_SERVER}/v1/audio/transcriptions`, { method: 'POST', body: form })).json() as { text: string }).text
  console.log(name, '：', text)
  return text
}
const HAN = /\p{Script=Han}{3}/u

test('会议网页选喵记麦克风：平时是自己的声音，同声传译时对方只听到英文，关掉就换回来', async () => {
  const at = plugin()
  const { context, page } = await browser({ args: [`--load-extension=${at}`, `--disable-extensions-except=${at}`, '--use-fake-device-for-media-stream', `--use-file-for-fake-audio-capture=${mic()}`] })
  const meet = await meeting(context)
  expect((await inputs(meet)).filter(l => l === '喵记麦克风')).toHaveLength(1)
  await call(meet)
  expect(await hears(meet, '没开时', 12)).toMatch(/三千万|3000 ?万/)

  await page.bringToFront()
  await open(page)
  await page.locator('.start').getByText('不采集').click()
  await page.getByRole('button', { name: '开始听' }).click()
  await expect(page.locator('.live-bar')).toBeVisible({ timeout: 30000 })
  const pages = context.pages().length
  await page.getByLabel('我说中文，对方听英文').first().click()
  await expect(page.getByText('会议正在用喵记麦克风')).toBeVisible()
  await shot(page, 'mic-using')
  expect(context.pages().length, '用插件时不弹声音页').toBe(pages)
  await expect.poll(() => page.evaluate(() => (globalThis as unknown as { cicada: { live: { interpreter: { lag: { out?: number } } } } }).cicada.live.interpreter.lag.out), { timeout: 60000 }).toBeGreaterThan(0)
  const english = await hears(meet, '同声传译时', 24)
  expect(english).toMatch(/(30|thirty) million/i)
  expect(english).toMatch(/Friday/i)
  expect(english).not.toMatch(HAN)
  expect(english, '同一段不能送两遍').not.toMatch(/\b(\w{2,}) \1\b/i)
  await shot(page, 'mic-english')

  await page.getByLabel('我说中文，对方听英文').first().click()
  expect(await hears(meet, '关掉后', 12)).toMatch(HAN)
  await page.getByLabel('我说中文，对方听英文').first().click()
  await expect(page.getByText('会议正在用喵记麦克风').or(page.getByText('秒后念出')).first()).toBeVisible()
  await page.close()
  expect(await hears(meet, '喵记的网页关掉后', 12), '忘了关开关也不能没声音').toMatch(HAN)
  await meet.evaluate(() => (globalThis as unknown as { call: Call }).call.track.stop())
  await context.close()
})

test('先开着网页再装插件、再更新插件，都不用刷新，英文只送一遍；会议退出后提示重新选', async () => {
  const at = plugin()
  const user = join(dir, 'user')
  mkdirSync(join(user, 'Default'), { recursive: true })
  writeFileSync(join(user, 'Default', 'Preferences'), JSON.stringify({ extensions: { ui: { developer_mode: true } } }))
  const { context, page } = await browser({ dir: user, args: [`--disable-extensions-except=${at}`, '--enable-unsafe-extension-debugging', '--use-fake-device-for-media-stream', `--use-file-for-fake-audio-capture=${mic()}`] })
  const meet = await meeting(context)
  await open(page)
  await page.locator('.start').getByText('不采集').click()
  await page.getByRole('button', { name: '开始听' }).click()
  await expect(page.locator('.live-bar')).toBeVisible({ timeout: 30000 })
  const cdp = await context.browser()!.newBrowserCDPSession()
  const install = async () => { await cdp.send('Extensions.loadUnpacked' as never, { path: at } as never); await page.waitForTimeout(2000) }
  await install()
  await page.getByLabel('我说中文，对方听英文').first().click()
  await expect(page.getByText('到会议网页的麦克风设置里，选“喵记麦克风”')).toBeVisible()
  await shot(page, 'mic-idle')
  await call(meet)
  const state = () => page.evaluate(() => (globalThis as unknown as { cicada: { live: { interpreter: { plugin: { mic: string } } } } }).cicada.live.interpreter.plugin.mic)
  await expect.poll(state).toBe('using')
  const times = async () => {
    await meet.evaluate(() => { const g = globalThis as unknown as { n?: number }; const had = g.n !== undefined; g.n = 0; if (!had) addEventListener('message', e => { if (e.data?.pcm === 'AQAB') g.n!++ }) })
    await page.evaluate(() => postMessage({ to: 'cicada-mic', type: 'pcm', pcm: new Uint8Array([1, 0, 1]), rate: 24000 }))
    await meet.waitForTimeout(2000)
    return meet.evaluate(() => (globalThis as unknown as { n: number }).n)
  }
  expect(await times()).toBe(1)
  await install()
  await expect.poll(state).toBe('using')
  expect(await times(), '更新插件后不能送两遍').toBe(1)
  await meet.close()
  await expect(page.getByText('到会议网页的麦克风设置里，选“喵记麦克风”')).toBeVisible()
  await context.close()
})
