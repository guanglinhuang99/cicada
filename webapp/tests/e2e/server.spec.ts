import { readFileSync } from 'node:fs'
import { expect, test, type Page } from '@playwright/test'
import { audio, browser, importAudio, lines, needs, open, profile, said, shot } from './kit.ts'

test.skip(!process.env.SITE_SERVER, '需要带服务器地址构建，并设置 SITE_SERVER')

const settings = async (page: Page, name: string) => { await page.locator('.side-end').getByRole('button', { name: '设置' }).click(); await page.locator('.settings nav').getByRole('button', { name }).click() }
const use = async (page: Page, name: string) => { await settings(page, 'AI 服务'); await page.getByLabel('识别模型').getByText(name).click() }
const remote = (page: Page) => use(page, '识别服务')
const noted = (page: Page) => expect.poll(() => page.evaluate(() => { const a = (globalThis as unknown as { cicada: { sessions: Map<string, { id: string; notes?: { summary?: string } }>; notesState: Map<string, { message?: string }> } }).cicada; const s = [...a.sessions.values()][0]; return a.notesState.get(s.id)?.message ?? (a.notesState.has(s.id) ? '' : s.notes?.summary ?? '') }), { timeout: 1500000, intervals: [3000] }).not.toBe('')

test('AI 接口已经填好，能连上', async () => {
  const { context, page } = await browser()
  await open(page)
  await settings(page, 'AI 服务')
  await expect(page.getByLabel('模型', { exact: true })).toHaveValue(/qwen3\.8-27b/)
  await page.getByRole('button', { name: '测试连接' }).click()
  await expect(page.locator('.tag[role=status]')).toContainText('连接成功', { timeout: 70000 })
  await remote(page)
  await page.getByRole('button', { name: '测试识别' }).click()
  await expect(page.locator('.tag[role=status]').first()).toContainText('连接成功', { timeout: 70000 })
  console.log(await page.locator('.tag[role=status]').allInnerTexts())
  await shot(page, 'server-ai')
  await context.close()
})

test('在服务器上转写导入的录音，分出说话人，写出纪要', async () => {
  needs('0-four-speakers-zh.wav')
  const { context, page } = await browser()
  await open(page)
  await remote(page)
  await shot(page, 'server-settings')
  const t = Date.now()
  await importAudio(page, audio('0-four-speakers-zh.wav'))
  console.log('导入用时', (Date.now() - t) / 1000)
  console.log(await said(page))
  await expect(page.getByText(/识别到 4 个人说话/)).toBeVisible()
  expect(await page.evaluate(async () => { let n = 0; for (const k of await caches.keys()) if (k.includes('model')) n += (await (await caches.open(k)).keys()).length; return n })).toBe(0)
  await noted(page)
  console.log('纪要完成', (Date.now() - t) / 1000)
  await shot(page, 'server-import')
  await context.close()
})

test('开会时在服务器上识别和翻译，断线后补上', async () => {
  needs('meeting-full.wav')
  const { context, page } = await browser({ mic: 'meeting-full.wav' })
  await open(page)
  await remote(page)
  await settings(page, 'AI 服务')
  await page.getByLabel('边听边翻译').click()
  await page.locator('.side').getByRole('button', { name: /新建|新会议/ }).first().click()
  await page.getByText('现场会议').click()
  await page.getByRole('button', { name: '开始听' }).click()
  await expect.poll(async () => (await lines(page)).length, { timeout: 60000 }).toBeGreaterThan(1)
  const before = (await lines(page)).length
  await context.setOffline(true)
  await expect(page.getByText(/连不上识别服务/)).toBeVisible({ timeout: 40000 })
  await shot(page, 'server-away')
  await page.waitForTimeout(5000)
  await context.setOffline(false)
  await expect(page.getByText(/连不上识别服务/)).toHaveCount(0, { timeout: 30000 })
  await expect.poll(async () => (await lines(page)).length, { timeout: 30000 }).toBeGreaterThan(before)
  await page.waitForTimeout(8000)
  await page.getByRole('button', { name: '结束' }).click()
  await expect(page.locator('.job')).toHaveCount(0, { timeout: 120000 })
  await expect.poll(() => page.evaluate(() => { const a = (globalThis as unknown as { cicada: { translatingCount: number } }).cicada; return a.translatingCount }), { timeout: 200000 }).toBe(0)
  const got = await page.evaluate(() => [...(globalThis as unknown as { cicada: { sessions: Map<string, { lines: { t: number; src: string; dst?: string }[] }> } }).cicada.sessions.values()][0].lines.map(l => [l.t, l.src, l.dst]))
  console.log(got.map(x => x.join(' | ')).join('\n'))
  expect(got.length).toBeGreaterThan(3)
  expect(got.filter(x => !x[2]).length).toBe(0)
  await shot(page, 'server-live')
  await context.close()
})

for (const drafts of [true, false]) test(drafts ? '本机出临时文字后，每句只发给识别服务一次' : '本机模型下载不了时，临时文字由识别服务出', async () => {
  needs('meeting-full.wav')
  const { context, page } = await browser({ mic: 'meeting-full.wav' })
  let sent = 0
  let count = 0
  await context.route('**/audio/transcriptions', async r => { count++; sent += (Number((await r.request().allHeaders())['content-length'] ?? r.request().postDataBuffer()?.length ?? 0)) / 32000; await r.continue() })
  if (!drafts) await context.route('**/models/**', r => r.abort())
  await open(page)
  await page.getByText('现场会议').click()
  await page.getByRole('button', { name: '开始听' }).click()
  await expect(page.locator('.live-bar')).toBeVisible({ timeout: 30000 })
  const seen = new Set<string>()
  const t = Date.now()
  let first = 0
  // 本机的临时文字要先加载模型，加载好之前由识别服务代出，加载好以后才是每句只发一次
  let from: { at: number; sent: number } | undefined
  const now = () => page.evaluate(() => { const l = (globalThis as unknown as { cicada: { live: { time: number; drafter?: object } } }).cicada.live; return { at: l.time, own: !!l.drafter } })
  while (Date.now() - t < (from ? 60000 : 100000)) {
    if (!from) { const n = await now(); if (n.own || !drafts) from = { at: n.at, sent } }
    const p = await page.locator('.line-view.partial .text').allTextContents()
    for (const x of p) { if (x && !first) first = Date.now() - t; seen.add(x) }
    await page.waitForTimeout(100)
  }
  const spoken = await page.evaluate(() => (globalThis as unknown as { cicada: { live: { time: number } } }).cicada.live.time)
  await shot(page, `server-draft-${drafts}`)
  await page.getByRole('button', { name: '结束' }).click()
  await expect(page.locator('.job')).toHaveCount(0, { timeout: 120000 })
  const text = await said(page)
  console.log(JSON.stringify({ drafts, 录了秒: spoken, 发了几次: count, 发了秒: sent, 临时文字变化: seen.size, 本机接手: from, 第一次出字毫秒: first }), '\n' + text)
  console.log([...seen].slice(0, 40).join('\n'))
  for (const w of ['珠海华发', '覆盖率']) expect(text).toContain(w)
  expect(new Set(text.split('\n')).size).toBe(text.split('\n').length)
  expect(count).toBeGreaterThan(0)
  expect(seen.size).toBeGreaterThan(5)
  if (drafts) { expect(from, '本机的临时文字一直没有加载好').toBeDefined(); expect(spoken - from!.at).toBeGreaterThan(15); expect(sent - from!.sent).toBeLessThan((spoken - from!.at) * 1.3 + 12) }
  const early = [...seen].slice(0, 12)
  for (const x of early.filter(x => x.includes('信用'))) expect(x).toContain('今天我们讨论')
  await context.close()
})

test('两路同时识别，临时文字和定稿不串、不重复', async () => {
  needs('meeting-full.wav', '0-four-speakers-zh.wav')
  const { context, page } = await browser({ mic: 'meeting-full.wav' })
  await page.addInitScript(b64 => {
    navigator.mediaDevices.getDisplayMedia = async () => {
      const a = new AudioContext()
      const out = a.createMediaStreamDestination()
      const from = a.createBufferSource()
      from.buffer = await a.decodeAudioData(Uint8Array.from(atob(b64), c => c.charCodeAt(0)).buffer)
      from.connect(out)
      from.start()
      const c = document.createElement('canvas')
      c.getContext('2d')
      return new MediaStream([...c.captureStream(1).getTracks(), ...out.stream.getTracks()])
    }
  }, readFileSync(audio('0-four-speakers-zh.wav')).toString('base64'))
  await open(page)
  await page.getByRole('radio', { name: /浏览器标签页/ }).click()
  await page.getByRole('button', { name: '开始听' }).click()
  await expect(page.locator('.live-bar')).toBeVisible()
  const both = await page.evaluate(async () => {
    type Live = { partial(t: string): string; behind: number; session: { lines: { src: string; speaker: string }[] } }
    const live = () => (globalThis as unknown as { cicada: { live: Live } }).cicada.live
    let mic = 0
    let remote = 0
    let behind = 0
    for (let i = 0; i < 500; i++) { const l = live(); if (l.partial('mic')) mic++; if (l.partial('remote')) remote++; if (i > 100) behind = Math.max(behind, l.behind); await new Promise(ok => setTimeout(ok, 100)) }
    return { mic, remote, behind, lines: live().session.lines.map(l => `${l.speaker} ${l.src}`) }
  })
  console.log(JSON.stringify(both, null, 1))
  await shot(page, 'server-both')
  expect(both.mic).toBeGreaterThan(50)
  expect(both.remote).toBeGreaterThan(50)
  expect(new Set(both.lines).size).toBe(both.lines.length)
  expect(both.lines.some(l => l.startsWith('me') && l.includes('珠海华发'))).toBe(true)
  expect(both.lines.some(l => l.startsWith('them'))).toBe(true)
  await page.getByRole('button', { name: '结束' }).click()
  await expect(page.locator('.job')).toHaveCount(0, { timeout: 200000 })
  await context.close()
})

test('开会中途随时换识别模型，前后的话都在', async () => {
  needs('meeting-full.wav')
  const { context, page } = await browser({ mic: 'meeting-full.wav' })
  await open(page)
  await page.getByText('现场会议').click()
  await page.getByRole('button', { name: '开始听' }).click()
  await expect.poll(async () => (await lines(page)).length, { timeout: 60000 }).toBeGreaterThan(0)
  await use(page, '识别服务')
  await page.waitForTimeout(15000)
  await use(page, '本机 X-ASR')
  await page.waitForTimeout(30000)
  await page.locator('.record.live').click()
  await page.getByRole('button', { name: '结束' }).click()
  await expect(page.locator('.job')).toHaveCount(0, { timeout: 60000 })
  const got = await page.evaluate(() => [...(globalThis as unknown as { cicada: { sessions: Map<string, { lines: { t: number; src: string }[] }> } }).cicada.sessions.values()][0].lines.map(l => `${l.t} ${l.src}`))
  console.log(got.join('\n'))
  const text = got.join('')
  for (const w of ['张敏', '珠海华发', '李强', '覆盖率', '投资监督', '限额更新', '关联交易']) expect(text).toContain(w)
  await context.close()
})

test('开会时用浏览器自带的翻译，会后翻译全文由 AI 重译（REAL=1）', async () => {
  test.skip(!process.env.REAL, '需要 Windows 或 Mac 上的 Chrome，设 REAL=1')
  needs('meeting-full.wav')
  const { context, page } = await browser({ mic: 'meeting-full.wav', components: true })
  let asked = 0
  page.on('request', r => { if (r.url().endsWith('/chat/completions')) asked++ })
  type Row = { src: string; dst?: string; rough?: boolean }
  const rows = () => page.evaluate(() => ([...(globalThis as unknown as { cicada: { sessions: Map<string, { lines: Row[] }> } }).cicada.sessions.values()][0]?.lines ?? []).map(l => ({ src: l.src, dst: l.dst, rough: l.rough })))
  await open(page)
  await settings(page, 'AI 服务')
  await page.getByLabel('自动写纪要').getByText('不自动写').click()
  await page.getByRole('switch', { name: '边听边翻译' }).click()
  await expect(page.getByRole('switch', { name: '边听边翻译' })).toBeChecked()
  await page.getByRole('switch', { name: '边听边翻译' }).scrollIntoViewIfNeeded()
  await shot(page, 'translate-setting')
  await settings(page, '词库')
  await page.getByLabel('新词').fill('珠海华发 | Huafa Zhuhai Group')
  await page.getByRole('button', { name: '添加', exact: true }).click()
  // 新资料夹第一次要下载几分钟，下载好之前由 AI 翻译
  await expect.poll(() => page.evaluate(() => (globalThis as unknown as { Translator: { availability(o: object): Promise<string> } }).Translator.availability({ sourceLanguage: 'zh', targetLanguage: 'en' })), { timeout: 600000, intervals: [2000] }).toBe('available')
  await page.waitForTimeout(3000)
  await remote(page)
  await page.locator('.side').getByRole('button', { name: /新建|新会议/ }).first().click()
  await page.getByText('现场会议').click()
  await page.getByRole('button', { name: '开始听' }).click()
  await expect.poll(async () => (await rows()).filter(l => l.dst).length, { timeout: 60000 }).toBeGreaterThan(3)
  await shot(page, 'translate-live')
  expect(asked).toBe(0)
  await page.getByRole('button', { name: '结束' }).click()
  await page.waitForFunction(() => { const a = (globalThis as unknown as { cicada: { live?: object; jobs: Map<string, object> } }).cicada; return !a.live && !a.jobs.size }, undefined, { timeout: 120000 })
  await page.waitForTimeout(3000)
  await expect.poll(async () => (await rows()).every(l => l.dst && l.rough)).toBe(true)
  expect(asked).toBe(0)
  const before = await rows()
  await page.getByRole('button', { name: '字幕和显示' }).click()
  await page.getByRole('button', { name: '翻译全文' }).click()
  await expect(page.getByText(/正在翻译全文，还剩 \d+ 句/)).toBeVisible()
  await shot(page, 'translate-again')
  await expect.poll(async () => (await rows()).every(l => l.dst && !l.rough), { timeout: 200000 }).toBe(true)
  await expect(page.getByText(/正在翻译全文/)).toHaveCount(0)
  const after = await rows()
  const at = after.findIndex(l => l.src.includes('珠海华发'))
  for (const l of [before[at], after[at]]) expect(l.dst, '自己填的英文要用进翻译').toContain('Huafa Zhuhai Group')
  console.log(after.map((l, i) => `${l.src}\n  开会时：${before[i].dst}\n  重译后：${l.dst}`).join('\n'))
  await context.close()
})

test('翻译组件还没下载时开线上会议，共享窗口照样弹得出来（REAL=1）', async () => {
  test.skip(!process.env.REAL, '需要 Windows 或 Mac 上的 Chrome，设 REAL=1')
  const { context, page } = await browser({ components: true, dir: profile() })
  await open(page)
  await settings(page, 'AI 服务')
  await page.getByRole('switch', { name: '边听边翻译' }).click()
  await page.addInitScript(() => {
    navigator.mediaDevices.getDisplayMedia = async () => { (globalThis as unknown as { allowed: boolean }).allowed = navigator.userActivation.isActive; throw new DOMException('', 'NotAllowedError') }
  })
  await page.waitForTimeout(1000)
  await page.goto('/')
  await expect(page.locator('.shell')).toBeVisible()
  await page.getByText('线上会议').click()
  await page.waitForTimeout(1500)
  await page.getByRole('button', { name: '开始听' }).click()
  await expect(page.getByText(/没有选择要采集的声音/)).toBeVisible()
  expect(await page.evaluate(() => (globalThis as unknown as { allowed: boolean }).allowed)).toBe(true)
  await context.close()
})
