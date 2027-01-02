import { createReadStream, existsSync, readFileSync, statSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { extname, join } from 'node:path'
import { chromium, expect, test } from '@playwright/test'
import { audio, browser, importAudio, needs, open, profile, said, shot } from './kit.ts'

const DIST = process.env.DIST ?? 'dist'
const TYPES: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.wasm': 'application/wasm', '.svg': 'image/svg+xml' }

test('放在子目录、服务器不加响应头也能用；拦掉离线程序时退回单线程', async () => {
  needs('a1.wav')
  const server = createServer((q, r) => {
    const path = decodeURIComponent(q.url!.split('?')[0])
    const file = join(DIST, path.replace(/^\/tools\/cicada\//, '').replace(/^$/, 'index.html'))
    if (!path.startsWith('/tools/cicada/') || !existsSync(file) || !statSync(file).isFile()) { r.writeHead(404).end(); return }
    r.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' })
    createReadStream(file).pipe(r)
  })
  await new Promise<void>(ok => server.listen(0, '127.0.0.1', () => ok()))
  const baseURL = `http://localhost:${(server.address() as AddressInfo).port}/tools/cicada/`
  for (const serviceWorkers of ['allow', 'block'] as const) {
    const context = await chromium.launchPersistentContext(profile(), { channel: process.env.PW_CHANNEL ?? 'chrome', baseURL, serviceWorkers, locale: 'zh-CN' })
    const page = await context.newPage()
    await page.goto('./')
    if (serviceWorkers === 'allow') await page.waitForFunction(() => self.crossOriginIsolated, undefined, { timeout: 60000 })
    await expect(page.locator('.shell')).toBeVisible()
    await page.evaluate(() => (globalThis as unknown as { cicada: { set(c: { engine: string }): void } }).cicada.set({ engine: 'local' }))
    await importAudio(page, audio('a1.wav'))
    const text = await said(page)
    console.log(serviceWorkers, await page.evaluate(() => self.crossOriginIsolated), text)
    expect(text).toContain('张敏')
    await context.close()
  }
  server.closeAllConnections()
  server.close()
})

test('网站更新后，再打开就是新版本', async () => {
  let version = 'old'
  const server = createServer((q, r) => {
    const path = decodeURIComponent(q.url!.split('?')[0].slice(1)) || 'index.html'
    const file = join(DIST, path)
    if (!existsSync(file) || !statSync(file).isFile()) { r.writeHead(404).end(); return }
    r.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' })
    if (path === 'index.html') r.end(readFileSync(file, 'utf8').replace('</head>', `<meta name="edition" content="${version}"></head>`))
    else if (path === 'sw.js') r.end(readFileSync(file, 'utf8').replace(/cicada-app-/, `cicada-app-${version}-`))
    else createReadStream(file).pipe(r)
  })
  await new Promise<void>(ok => server.listen(0, '127.0.0.1', () => ok()))
  const context = await chromium.launchPersistentContext(profile(), { channel: process.env.PW_CHANNEL ?? 'chrome', baseURL: `http://localhost:${(server.address() as AddressInfo).port}/`, locale: 'zh-CN' })
  const edition = async () => {
    const page = await context.newPage()
    await page.goto('./')
    await page.waitForFunction(() => self.crossOriginIsolated, undefined, { timeout: 60000 })
    await expect(page.locator('.shell')).toBeVisible()
    await expect.poll(() => page.evaluate(async () => { const r = await navigator.serviceWorker.getRegistration(); return !!r?.active && !r.installing })).toBe(true)
    await page.waitForTimeout(3000)
    const v = await page.locator('meta[name=edition]').getAttribute('content')
    await page.close()
    return v
  }
  expect(await edition()).toBe('old')
  version = 'new'
  await edition()
  expect(await edition()).toBe('new')
  await context.close()
  server.closeAllConnections()
  server.close()
})

test('全屏字幕、字幕小窗、自动存到文件夹', async () => {
  needs('a1.wav')
  const { context, page } = await browser()
  await page.addInitScript(() => { (globalThis as unknown as { showDirectoryPicker: () => Promise<unknown> }).showDirectoryPicker = async () => (await navigator.storage.getDirectory()).getDirectoryHandle('会议', { create: true }) })
  await open(page)
  await page.evaluate(() => (globalThis as unknown as { cicada: { set(c: { notesWhen: string }): void } }).cicada.set({ notesWhen: 'off' }))
  await page.locator('.side-end').getByRole('button', { name: '设置' }).click()
  await page.getByRole('button', { name: '选择文件夹' }).click()
  await expect(page.getByText('会议有改动时会自动更新文件')).toBeVisible()
  await page.getByRole('button', { name: '新建会议' }).click()
  await importAudio(page, audio('a1.wav'))
  const files = () => page.evaluate(async () => { const d = await (await navigator.storage.getDirectory()).getDirectoryHandle('会议'); const out: Record<string, string> = {}; for await (const [n, h] of (d as unknown as { entries(): AsyncIterable<[string, FileSystemFileHandle]> }).entries()) { const s = await h.getFile().then(f => f.text()).catch(() => undefined); if (s !== undefined) out[n] = s } return out })
  await expect.poll(async () => Object.keys(await files()).length, { timeout: 15000 }).toBe(1)
  const [[name, body]] = Object.entries(await files())
  expect(name).toMatch(/^\d{4}-\d{2}-\d{2}.*\.md$/)
  expect(body).toMatch(/^---\n[\s\S]+张敏/)
  await page.locator('h1 button').click()
  await page.getByLabel('会议标题').fill('改过的名字')
  await page.keyboard.press('Enter')
  await expect.poll(async () => Object.keys(await files()).join(), { timeout: 15000 }).toMatch(/^[^,]*改过的名字\.md$/)

  await page.getByRole('button', { name: '字幕和显示' }).click()
  await page.getByRole('button', { name: '全屏字幕' }).click()
  await expect(page.locator('.subs-full')).toContainText('张敏')
  const size = () => page.locator('.subs-full .sub-lines').evaluate(e => getComputedStyle(e).fontSize)
  const before = await size()
  await page.locator('.subs-full').getByLabel('字大一点').click()
  expect(await size()).not.toBe(before)
  await shot(page, 'subs-full')
  await page.keyboard.press('Escape')
  await expect(page.locator('.subs-full')).toHaveCount(0)
  await page.getByRole('button', { name: '字幕和显示' }).click()
  const [win] = await Promise.all([context.waitForEvent('page'), page.getByRole('button', { name: '字幕小窗' }).click()])
  await expect(win.locator('.subs-pip')).toContainText('张敏')
  await win.screenshot({ path: 'test-results/subs-pip.png' })
  await context.close()
})
