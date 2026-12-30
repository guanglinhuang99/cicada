import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { readFileSync } from 'node:fs'
import { expect, test, type Page } from '@playwright/test'
import { audio, browser, importAudio, lines, needs, open, shot } from './kit.ts'

const { AI_URL, AI_KEY, AI_MODEL } = process.env

async function relayed(): Promise<Server> {
  const relay = createServer(async (q, r) => {
    const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' }
    if (q.method === 'OPTIONS') { r.writeHead(204, cors).end(); return }
    const parts: Buffer[] = []
    for await (const c of q) parts.push(c as Buffer)
    const x = await fetch(AI_URL + q.url!.replace(/^\/v1/, ''), { method: q.method, headers: { 'content-type': 'application/json', authorization: q.headers.authorization ?? '' }, body: Buffer.concat(parts) }).catch(() => undefined)
    r.writeHead(x?.status ?? 502, { ...cors, 'content-type': x?.headers.get('content-type') ?? 'application/json' })
    if (x?.body) for await (const c of x.body) r.write(c)
    r.end()
  })
  await new Promise<void>(ok => relay.listen(0, '127.0.0.1', () => ok()))
  return relay
}

async function configure(page: Page, url: string, key: string, model: string): Promise<void> {
  await page.locator('.side-end').getByRole('button', { name: '设置' }).click()
  await page.locator('.settings nav').getByRole('button', { name: 'AI 服务' }).click()
  await page.getByLabel('接口地址').fill(url)
  await page.getByPlaceholder('接口不要求就不填').fill(key)
  await page.getByLabel('模型', { exact: true }).fill(model)
}
const check = async (page: Page) => { await page.getByRole('button', { name: '测试连接' }).click(); const s = page.locator('.tag[role=status]'); await expect(s).not.toHaveText('正在连接…', { timeout: 60000 }); return s.innerText() }

test('接口出错时说清原因，录音和转写照常', async () => {
  let mode: 'ok' | '401' | 'nocors' | '500' = '401'
  let server: Server | undefined
  const url = await new Promise<string>(ok => {
    server = createServer((q, r) => {
      const cors: Record<string, string> = mode === 'nocors' ? {} : { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' }
      if (q.method === 'OPTIONS') { r.writeHead(204, cors).end(); return }
      if (mode === 'ok') r.writeHead(200, { ...cors, 'content-type': 'application/json' }).end('{"choices":[{"message":{"content":"{\\"ok\\":true}"}}]}')
      else r.writeHead(mode === '401' ? 401 : 500, { ...cors, 'content-type': 'application/json' }).end('{"error":{"message":"rejected sk-test-abcdef123"}}')
    }).listen(0, '127.0.0.1', () => ok(`http://127.0.0.1:${(server!.address() as AddressInfo).port}/v1`))
  })
  const { context, page } = await browser()
  await open(page)
  await configure(page, url, 'sk-test-abcdef123', 'any')
  const bad = await check(page)
  expect(bad).toContain('API Key 无效')
  expect(bad).not.toContain('abcdef')
  mode = 'nocors'
  expect(await check(page)).toContain('跨域')
  mode = 'ok'
  expect(await check(page)).toContain('连接成功')
  mode = '500'
  await importAudio(page, '../site/audio/meeting-zh.m4a')
  expect(await page.locator('.line-view').count()).toBeGreaterThan(0)
  await expect(page.locator('.notes-side .alert')).toContainText('接口返回错误 500', { timeout: 60000 })
  await shot(page, 'ai-failed')
  await new Promise<void>(ok => { server!.close(() => ok()); server!.closeAllConnections() })
  await page.locator('.notes-side').getByRole('button', { name: '重试' }).click()
  await expect(page.locator('.notes-side .alert')).toContainText('连不上', { timeout: 60000 })
  const json = await page.evaluate(() => JSON.stringify([...(globalThis as unknown as { cicada: { sessions: Map<string, unknown> } }).cicada.sessions.values()]))
  expect(json).not.toContain('abcdef')
  await context.close()
})

test('默认开会时不请求接口，三种写纪要的时机都按选的来', async () => {
  test.setTimeout(900000)
  needs('meeting-full.wav')
  let calls = 0
  const server = createServer((q, r) => {
    const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' }
    if (q.method === 'OPTIONS') { r.writeHead(204, cors).end(); return }
    calls++
    r.writeHead(200, { ...cors, 'content-type': 'application/json' }).end(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ title: '测试', summary: '这是会后写的摘要。', topics: [], conclusions: [], todos: [], terms: [] }) } }] }))
  })
  await new Promise<void>(ok => server.listen(0, '127.0.0.1', () => ok()))
  const { context, page } = await browser({ mic: 'meeting-full.wav', args: ['--use-fake-ui-for-media-stream'] })
  await open(page)
  await configure(page, `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`, '', 'any')
  const when = page.getByRole('group', { name: '自动写纪要' })
  await expect(when.getByRole('button', { name: '只在会后写' })).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByRole('switch', { name: '边听边翻译' })).not.toBeChecked()
  await shot(page, 'set-notes')
  const meet = async (): Promise<[number, number]> => {
    calls = 0
    await page.getByRole('button', { name: '新建会议' }).click()
    await page.getByRole('radio', { name: '现场会议' }).or(page.getByRole('button', { name: '现场会议' })).first().click()
    await page.getByRole('button', { name: '开始听' }).click()
    await expect.poll(() => lines(page).then(l => l.length), { timeout: 120000 }).toBeGreaterThan(4)
    await page.waitForTimeout(8000)
    const during = calls
    await page.getByRole('button', { name: '结束' }).click()
    await expect(page.locator('.play-bar')).toBeVisible({ timeout: 90000 })
    await page.waitForTimeout(3000)
    await expect(page.locator('.job, .notes-side .busy')).toHaveCount(0, { timeout: 200000 })
    await page.waitForTimeout(3000)
    return [during, calls - during]
  }
  const choose = async (name: string) => {
    await page.locator('.side-end').getByRole('button', { name: '设置' }).click()
    await page.locator('.settings nav').getByRole('button', { name: 'AI 服务' }).click()
    await when.getByRole('button', { name }).click()
  }
  const after = await meet()
  expect(after[0]).toBe(0)
  expect(after[1]).toBeGreaterThan(0)
  await expect(page.locator('.notes-side .summary')).toContainText('会后写的摘要')
  await choose('不自动写')
  expect(await meet()).toEqual([0, 0])
  await expect(page.locator('.notes-side').getByRole('button', { name: '生成纪要' })).toBeVisible()
  await choose('边开会边写')
  const live = await meet()
  expect(live[0]).toBeGreaterThan(0)
  expect(live[1]).toBeGreaterThan(0)
  console.log('会中、会后请求次数：', after, live)
  await context.close()
  server.closeAllConnections()
  server.close()
})

test('真实接口：纪要、模板、追溯、翻译', async () => {
  test.skip(!AI_URL, '设 AI_URL、AI_KEY、AI_MODEL 才跑')
  needs('a1.wav', 'a2.wav')
  const { context, page } = await browser()
  const relay = await relayed()
  await open(page)
  await configure(page, `http://127.0.0.1:${(relay.address() as AddressInfo).port}/v1`, AI_KEY ?? '', AI_MODEL!)
  console.log(await check(page))
  await page.getByLabel('默认模板').selectOption('risk')
  await page.getByRole('switch', { name: '边听边翻译' }).click()
  await importAudio(page, audio('meeting-full.wav'))
  await expect(page.locator('.notes-side .summary')).toBeVisible({ timeout: 200000 })
  await expect(page.locator('.notes-side .busy')).toHaveCount(0, { timeout: 200000 })
  console.log(await page.locator('.notes-side').innerText())
  await shot(page, 'notes-risk')
  await page.locator('.notes-side .note-text small').first().click()
  await expect(page.locator('.flash')).toHaveCount(1)
  await page.getByRole('button', { name: '字幕和显示' }).click()
  await page.getByRole('button', { name: '翻译全文' }).click()
  expect(await page.locator('.text-pane').innerText()).toContain('150%')
  await expect.poll(() => page.locator('.dst').count(), { timeout: 120000 }).toBeGreaterThan(5)
  console.log(await page.locator('.dst').allInnerTexts())
  await shot(page, 'bilingual')
  for (const id of ['brief', 'investment', 'detailed', 'cicada']) {
    await page.locator('.notes-side').getByLabel('纪要模板').selectOption(id)
    await expect(page.locator('.notes-side .busy')).toBeVisible()
    await expect(page.locator('.notes-side .busy')).toHaveCount(0, { timeout: 200000 })
    await expect(page.locator('.notes-side .alert')).toHaveCount(0)
    console.log(`== ${id}\n${await page.locator('.notes-side').innerText()}`)
  }
  await page.getByRole('button', { name: '导出' }).click()
  const [md] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Markdown' }).click()])
  const body = readFileSync((await md.path())!, 'utf8')
  expect(body).toContain('notes: "final"')
  if (AI_KEY) expect(body).not.toContain(AI_KEY)
  await context.close()
  relay.closeAllConnections()
  relay.close()
})

test('真实接口：边开会边写纪要、边翻译，自定义模板', async () => {
  test.skip(!AI_URL, '设 AI_URL、AI_KEY、AI_MODEL 才跑')
  needs('meeting-full.wav')
  const { context, page } = await browser({ mic: 'meeting-full.wav' })
  const relay = await relayed()
  await open(page)
  await configure(page, `http://127.0.0.1:${(relay.address() as AddressInfo).port}/v1`, AI_KEY ?? '', AI_MODEL!)
  await page.getByRole('switch', { name: '边听边翻译' }).click()
  await page.getByRole('button', { name: '边开会边写' }).click()
  await page.getByRole('button', { name: '新建', exact: true }).click()
  await page.getByLabel('名称').fill('授信例会')
  await page.getByLabel('额外栏目').fill('涉及主体')
  await page.getByLabel('写法要求').fill('涉及主体只列公司名称')
  await page.locator('dialog').getByRole('button', { name: '保存' }).click()
  await page.getByLabel('默认模板').selectOption({ label: '授信例会' })
  await page.getByRole('button', { name: '新建会议' }).click()
  await page.getByRole('radio', { name: /不采集/ }).click()
  await page.getByRole('button', { name: '开始听' }).click()
  await expect(page.locator('.notes-side .summary')).toBeVisible({ timeout: 150000 })
  await expect(page.locator('.live-bar')).toBeVisible()
  await expect(page.locator('.dst').first()).toBeVisible()
  console.log('会中：', await page.locator('.live-bar').innerText(), await page.locator('.notes-side').innerText(), await page.locator('.dst').allTextContents())
  await shot(page, 'live-notes')
  await page.getByRole('button', { name: '结束' }).click()
  await expect(page.locator('.play-bar')).toBeVisible({ timeout: 90000 })
  await expect(page.locator('.job, .notes-side .busy')).toHaveCount(0, { timeout: 200000 })
  await expect(page.locator('.notes-side')).toContainText('涉及主体', { timeout: 100000 })
  console.log('会后：', await page.locator('.notes-side').innerText())
  await context.close()
  relay.closeAllConnections()
  relay.close()
})
