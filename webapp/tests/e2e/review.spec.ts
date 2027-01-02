import { readFileSync } from 'node:fs'
import { expect, test, type BrowserContext, type Page } from '@playwright/test'
import { audio, browser, needs, open, shot } from './kit.ts'

test.skip(!process.env.SITE_SERVER, '需要带服务器地址构建，并设置 SITE_SERVER')

interface Seen { step?: string; after?: number; fixes: { from: string; to: string; ask?: boolean; review?: boolean; also?: string }[]; text: string[]; job?: string }
const look = (page: Page): Promise<Seen> => page.evaluate(() => {
  const a = (globalThis as unknown as { cicada: { sessions: Map<string, { id: string; lines: { src: string; fixes?: Seen['fixes'] }[]; web?: { pending?: { step: string; after?: number } } }>; jobs: Map<string, { kind: string }> } }).cicada
  const s = [...a.sessions.values()].at(-1)!
  return { step: s.web?.pending?.step, after: s.web?.pending?.after, fixes: s.lines.flatMap(l => l.fixes ?? []), text: s.lines.map(l => l.src), job: a.jobs.get(s.id)?.kind }
})
const settled = (f: Seen['fixes'][number]) => !!f.review && f.also === undefined && ['火', '四'].includes(f.to)
const noNotes = (page: Page) => page.evaluate(() => (globalThis as unknown as { cicada: { set(x: unknown): void } }).cicada.set({ ai: { baseUrl: '', key: '', model: '' } }))

async function mishear(context: BrowserContext, wrong: [RegExp, string][]): Promise<{ on: boolean; sent: number }> {
  const state = { on: true, sent: 0 }
  await context.route('**/audio/transcriptions', async r => {
    state.sent++
    const swap = state.on
    const reply = await r.fetch()
    const body = await reply.text()
    await r.fulfill({ response: reply, body: swap ? wrong.reduce((t, [a, b]) => t.replace(a, b), body) : body })
  })
  return state
}
const reviewing = async (page: Page, state: { on: boolean }) => { await expect.poll(async () => (await look(page)).job, { timeout: 300000, intervals: [100] }).toBe('review'); state.on = false }

const WRONG: [RegExp, string][] = [[/灯火/g, '灯伙'], [/第四次/g, '第十次']]
const begin = async (page: Page, context: BrowserContext) => {
  const state = await mishear(context, WRONG)
  await open(page)
  await noNotes(page)
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.locator('.side-end').getByRole('button', { name: '导入' }).click()])
  await chooser.setFiles(audio('0-four-speakers-zh.wav'))
  await reviewing(page, state)
  return state
}
const over = (page: Page) => expect.poll(async () => { const s = await look(page); return s.step ?? s.job }, { timeout: 540000 }).toBeUndefined()

test('会后对照录音复查：听错的字改回来，数字只问不改', async () => {
  needs('0-four-speakers-zh.wav')
  const { context, page } = await browser()
  await begin(page, context)
  expect((await look(page)).text.join()).toContain('灯伙')
  await expect(page.locator('.line[role=status]')).toContainText('正在对照录音复查文字')
  await expect(page.getByText(/识别到 4 个人说话/)).toBeVisible()
  await shot(page, 'review-running')
  const t = Date.now()
  await over(page)
  console.log('复查用时', (Date.now() - t) / 1000)
  await expect(page.locator('.toast')).toContainText(/改了 \d 处听错的字/)
  const line = page.locator('.line-view', { hasText: '阳台' })
  await expect(line).toContainText('灯火')
  await expect(page.locator('.line-view', { hasText: '年度演讲' })).toContainText('第十次')
  await shot(page, 'review-done')
  await page.locator('.asking').getByRole('button', { name: '听录音核对' }).click()
  const check = page.getByRole('dialog')
  while (!(await check.locator('.heard-line').textContent())?.includes('年度演讲')) await check.getByRole('button', { name: '跳过' }).click()
  await expect.poll(() => page.evaluate(() => [...document.querySelectorAll('audio')].some(a => !a.paused) || !!document.querySelector('[aria-label="暂停"]'))).toBe(true)
  await shot(page, 'review-check')
  await check.getByRole('button', { name: /改成这个/ }).first().click()
  await expect(page.locator('.line-view', { hasText: '年度演讲' })).toContainText('第四次')
  await check.getByRole('button', { name: '关闭' }).click()
  await line.locator('.fixed').click()
  await page.getByRole('button', { name: '改回来' }).click()
  await expect(line).toContainText('灯伙')
  await context.close()
})

test('复查中途关掉再打开会接着查，取消后不再查', async () => {
  needs('0-four-speakers-zh.wav')
  const { context, page, dir } = await browser()
  await begin(page, context)
  await expect.poll(async () => (await look(page)).after ?? -1, { timeout: 60000, intervals: [50] }).toBeGreaterThan(-1)
  await context.unrouteAll({ behavior: 'ignoreErrors' })
  await context.close()
  const again = await browser({ dir })
  await open(again.page)
  await over(again.page)
  const end = await look(again.page)
  expect(end.fixes.filter(settled).length).toBe(2)
  await again.context.close()
  const other = await browser()
  await begin(other.page, other.context)
  await other.page.locator('.line[role=status]').getByRole('button', { name: '取消' }).click()
  await over(other.page)
  await other.context.unrouteAll({ behavior: 'ignoreErrors' })
  await other.page.reload()
  await expect(other.page.locator('.shell')).toBeVisible()
  await other.page.waitForTimeout(4000)
  expect((await look(other.page)).job).toBeUndefined()
  await other.context.close()
})

test('复查时开始新会议会让路，会议结束后接着查完', async () => {
  needs('0-four-speakers-zh.wav', 'sample.wav')
  const { context, page } = await browser({ mic: 'sample.wav' })
  await begin(page, context)
  const id = await page.evaluate(() => [...(globalThis as unknown as { cicada: { jobs: Map<string, unknown> } }).cicada.jobs.keys()][0])
  const old = () => page.evaluate(k => { const a = (globalThis as unknown as { cicada: { jobs: Map<string, unknown>; sessions: Map<string, { web?: { pending?: { step: string } }; lines: { fixes?: { to: string; review?: boolean; also?: string }[] }[] }> } }).cicada; const s = a.sessions.get(k)!; return { job: a.jobs.has(k), step: s.web?.pending?.step, fixes: s.lines.flatMap(l => l.fixes ?? []).filter(f => f.review && ['火', '四'].includes(f.to)).length } }, id)
  await page.locator('.side').getByRole('button', { name: /新建|新会议/ }).first().click()
  await page.getByText('现场会议').click()
  await page.getByRole('button', { name: '开始听' }).click()
  await expect(page.locator('.live-bar')).toBeVisible({ timeout: 30000 })
  await expect.poll(async () => (await old()).job, { timeout: 20000 }).toBe(false)
  expect((await old()).step).toBe('review')
  await page.waitForTimeout(6000)
  expect((await old()).job).toBe(false)
  await page.getByRole('button', { name: '结束' }).click()
  await expect.poll(async () => (await old()).step, { timeout: 150000 }).toBeUndefined()
  expect((await old()).fixes).toBe(2)
  await context.close()
})

for (const engine of ['server', 'local']) test(`声音特别小的录音也能转写、分清说话人、听得见：${engine}`, async () => {
  needs('0-four-speakers-zh.wav')
  const { context, page } = await browser()
  await open(page)
  await noNotes(page)
  await page.evaluate(e => (globalThis as unknown as { cicada: { set(x: unknown): void } }).cicada.set({ engine: e }), engine)
  const quiet = Buffer.from(readFileSync(audio('0-four-speakers-zh.wav')))
  for (let i = 44; i + 1 < quiet.length; i += 2) quiet.writeInt16LE(Math.round(quiet.readInt16LE(i) / 200), i)
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.locator('.side-end').getByRole('button', { name: '导入' }).click()])
  await chooser.setFiles({ name: 'quiet.wav', mimeType: 'audio/wav', buffer: quiet })
  await expect.poll(async () => (await look(page)).text.length, { timeout: 200000 }).toBeGreaterThan(5)
  await expect(page.getByText(/识别到 4 个人说话/)).toBeVisible({ timeout: 100000 })
  const end = await look(page)
  console.log(end.text.join('\n'))
  expect(end.text.join()).toContain('站在阳台上')
  const peaks = await page.evaluate(async () => {
    const a = (globalThis as unknown as { cicada: { sessions: Map<string, unknown>; audioUrl(id: string): Promise<string>; audioFile(id: string): Promise<Blob> } }).cicada
    const id = [...a.sessions.keys()].at(-1)!
    const top = async (b: ArrayBuffer) => new Int16Array(b.slice(44, 44 + (b.byteLength - 44 & ~1))).reduce((m, v) => Math.max(m, Math.abs(v)), 0)
    return [await top(await (await fetch(await a.audioUrl(id))).arrayBuffer()), await top(await (await a.audioFile(id)).arrayBuffer())]
  })
  console.log('播放和导出的最大音量', peaks)
  expect(peaks[0]).toBeGreaterThan(6000)
  expect(peaks[1]).toBeLessThan(400)
  await context.close()
})
