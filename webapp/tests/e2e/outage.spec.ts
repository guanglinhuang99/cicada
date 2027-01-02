import { expect, test, type BrowserContext, type Page } from '@playwright/test'
import { browser, needs, open, shot } from './kit.ts'

// 识别和纪要服务用假的，断线、恢复都由测试控制，不依赖构建时填的地址
function services(context: BrowserContext) {
  const m = { down: false, n: 0 }
  void context.route('**/mock/v1/audio/transcriptions', r => (m.down ? r.abort() : r.fulfill({ json: { text: `这是第${++m.n}段识别出来的文字。`, language: 'zh' } })))
  void context.route('**/mock/v1/chat/completions', r => r.fulfill({ json: { choices: [{ message: { content: JSON.stringify({ title: '测试会', summary: '会上讨论了几件事情，大家达成一致。', topics: [{ start: 0, title: '讨论事项', summary: '讨论了几件事情', points: [{ text: '第一件事', evidence: ['L1'] }], evidence: ['L1'], fishbone: null }], conclusions: [{ text: '同意方案', evidence: ['L1'] }], todos: [], terms: [] }) } }] } }))
  return m
}
interface Cicada { live?: { session: S; time: number; away?: string; model: string; stalled: boolean; capture: { ctx: AudioContext } }; sessions: Map<string, S>; jobs: Map<string, unknown>; settings: Record<string, unknown>; set: (x: object) => void; vocabulary: { add: (x: object[]) => void; find: (w: string) => unknown } }
interface S { lines: { t: number }[]; web?: { gaps?: unknown[]; pending?: { step: string } }; notes?: { summary: string } }
const use = (page: Page) => page.evaluate(() => { const at = { baseUrl: `${location.origin}/mock/v1`, key: 'k', model: 'm' }; (globalThis as unknown as { cicada: Cicada }).cicada.set({ engine: 'server', asrApi: at, ai: at }) })
const state = (page: Page) => page.evaluate(() => {
  const a = (globalThis as unknown as { cicada: Cicada }).cicada
  const s = a.live?.session ?? [...a.sessions.values()][0]
  return { live: !!a.live, time: a.live?.time ?? 0, away: a.live?.away, model: a.live?.model, jobs: a.jobs.size, at: s?.lines.map(l => l.t) ?? [], gaps: s?.web?.gaps?.length ?? 0, step: s?.web?.pending?.step, notes: s?.notes?.summary }
})
async function meeting(down = false) {
  needs('meeting-full.wav')
  const { context, page } = await browser({ mic: 'meeting-full.wav' })
  const m = services(context)
  await open(page)
  await use(page)
  m.down = down
  await page.getByText('现场会议').click()
  await page.getByRole('button', { name: '开始听' }).click()
  await expect(page.locator('.live-bar')).toBeVisible()
  return { context, page, m }
}
const lines = (page: Page, n: number) => expect.poll(async () => (await state(page)).at.length, { timeout: 60000 }).toBeGreaterThanOrEqual(n)
const end = async (page: Page) => { await page.getByRole('button', { name: '结束' }).click(); await expect.poll(async () => (await state(page)).live, { timeout: 30000 }).toBe(false) }
// 录音里最长的停顿不到 20 秒；断线 20 多秒，没补上就会留下更大的空
const widest = (at: number[]) => Math.max(...at.slice(1).map((t, i) => t - at[i]))

test('断线时结束会议，只补断线那段，补完才写纪要', async () => {
  const { context, page, m } = await meeting()
  await lines(page, 2)
  m.down = true
  await page.waitForTimeout(25000)
  await expect(page.getByText(/连不上识别服务/)).toBeVisible()
  const had = (await state(page)).at
  await end(page)
  await expect(page.getByText(/没有转成文字/).first()).toBeVisible({ timeout: 60000 })
  const cut = await state(page)
  expect(cut.step).toBe('text')
  expect(cut.notes).toBeUndefined()
  await shot(page, 'outage-gap')
  m.down = false
  await page.getByRole('button', { name: '现在补上' }).click()
  await expect.poll(async () => (await state(page)).notes, { timeout: 90000 }).toBeTruthy()
  const now = await state(page)
  expect(now.gaps).toBe(0)
  expect(now.at.slice(0, had.length)).toEqual(had)
  expect(now.at.length).toBeGreaterThan(had.length)
  await context.close()
})

test('断线时换识别设置，断线那段会后补上', async () => {
  const { context, page, m } = await meeting()
  await lines(page, 2)
  m.down = true
  await page.waitForTimeout(15000)
  await page.evaluate(() => { const a = (globalThis as unknown as { cicada: Cicada }).cicada; a.set({ asrApi: { ...a.settings.asrApi as object, model: 'm2' } }) })
  await page.waitForTimeout(12000)
  m.down = false
  const n = (await state(page)).at.length
  await lines(page, n + 1)
  await end(page)
  await expect.poll(async () => (await state(page)).notes, { timeout: 90000 }).toBeTruthy()
  const now = await state(page)
  expect(now.gaps).toBe(0)
  expect(widest(now.at)).toBeLessThan(22)
  await context.close()
})

test('开始时服务就连不上，恢复后自己接上，开头的话也有', async () => {
  const { context, page, m } = await meeting(true)
  await expect(page.getByText(/连不上识别服务/)).toBeVisible()
  await page.waitForTimeout(8000)
  m.down = false
  await lines(page, 1)
  await expect(page.getByText(/连不上识别服务/)).toHaveCount(0)
  expect((await state(page)).at[0]).toBeLessThan(5)
  await context.close()
})

test('存储满了也能结束会议，能接着开下一场', async () => {
  const { context, page } = await meeting()
  await lines(page, 1)
  await page.evaluate(() => { IDBObjectStore.prototype.put = () => { throw new DOMException('full', 'QuotaExceededError') } })
  await expect(page.getByText(/存储空间不够，现在的录音/)).toBeVisible({ timeout: 15000 })
  await end(page)
  await expect(page.getByText(/没有完整保存|没有保存成功/)).toBeVisible()
  await context.close()
})

test('录音停住时说出来，自己恢复', async () => {
  const { context, page } = await meeting()
  await lines(page, 1)
  await page.evaluate(() => { const { ctx } = (globalThis as unknown as { cicada: Cicada }).cicada.live!.capture; ctx.onstatechange = null; ctx.resume = () => Promise.resolve(); void ctx.suspend() })
  await expect(page.locator('.live-bar .state')).toContainText('录音停住了', { timeout: 10000 })
  const { time } = await state(page)
  await expect(page.locator('.live-bar .state')).toContainText('正在听', { timeout: 15000 })
  await expect.poll(async () => (await state(page)).time).toBeGreaterThan(time + 2)
  await context.close()
})

test('两个标签页改的设置、模板和词库都留下', async () => {
  const { context, page } = await browser()
  await open(page)
  const two = await context.newPage()
  await open(two)
  const change = (p: Page, set: object, word: string) => p.evaluate(([x, w]) => { const a = (globalThis as unknown as { cicada: Cicada }).cicada; a.set(x as object); a.vocabulary.add([{ word: w, heard: [], source: 'user', fixes: 0 }]) }, [set, word] as const)
  await Promise.all([change(page, { notesExtra: '金额统一写成亿元', templates: [{ id: 't1', name: '我的模板', sections: [], rules: '' }] }, '甲乙丙测试词'), change(two, { theme: 'dark' }, '丁戊己测试词')])
  await expect.poll(() => page.evaluate(() => (globalThis as unknown as { cicada: Cicada }).cicada.settings.theme)).toBe('dark')
  await page.close()
  await two.reload()
  await expect(two.locator('.shell')).toBeVisible()
  expect(await two.evaluate(() => { const a = (globalThis as unknown as { cicada: Cicada }).cicada; return [a.settings.notesExtra, (a.settings.templates as unknown[]).length, a.settings.theme, !!a.vocabulary.find('甲乙丙测试词'), !!a.vocabulary.find('丁戊己测试词')] })).toEqual(['金额统一写成亿元', 1, 'dark', true, true])
  await context.close()
})

test('“开始听”打开就看得见', async () => {
  const { context, page } = await browser()
  await open(page)
  for (const [width, height] of [[1366, 650], [1440, 780], [1920, 950], [390, 750]]) {
    await page.setViewportSize({ width, height })
    await expect(page.getByRole('button', { name: '开始听' })).toBeInViewport({ ratio: 1 })
  }
  await context.close()
})
