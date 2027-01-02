import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { expect, test, type BrowserContext, type Page } from '@playwright/test'
import { audio, browser, needs, open, shot } from './kit.ts'

// 识别和纪要服务是本机起的假服务，断线、恢复都由测试控制。不用 context.route：后台脚本休眠后刚醒时，有的请求会绕过它
const NOTES = { title: '测试会', summary: '会上讨论了几件事情，大家达成一致。', topics: [{ start: 0, title: '讨论事项', summary: '讨论了几件事情', points: [{ text: '第一件事', evidence: ['L1'] }], evidence: ['L1'], fishbone: null }], conclusions: [{ text: '同意方案', evidence: ['L1'] }], todos: [], terms: [] }
async function services(context: BrowserContext) {
  const m = { down: false, n: 0, cutAt: 0, url: '' }
  const server = createServer((q, r) => {
    r.setHeader('access-control-allow-origin', '*')
    r.setHeader('access-control-allow-headers', '*')
    if (q.method === 'OPTIONS') { r.end(); return }
    q.resume().on('end', () => {
      r.setHeader('content-type', 'application/json')
      if (q.url!.endsWith('/chat/completions')) r.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(NOTES) } }] }))
      else if (m.down) q.socket.destroy()
      else { if (++m.n === m.cutAt) m.down = true; r.end(JSON.stringify({ text: `这是第${m.n}段识别出来的文字。`, language: 'zh' })) }
    })
  })
  await new Promise<void>(ok => server.listen(0, '127.0.0.1', ok))
  m.url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`
  context.on('close', () => { server.closeAllConnections(); server.close() })
  return m
}
interface Cicada { live?: { session: S; time: number; away?: string; model: string; stalled: boolean; capture: { ctx: AudioContext } }; sessions: Map<string, S>; jobs: Map<string, unknown>; settings: Record<string, unknown>; set: (x: object) => void; vocabulary: { add: (x: object[]) => void; find: (w: string) => unknown } }
interface S { lines: { t: number }[]; web?: { gaps?: unknown[]; pending?: { step: string } }; notes?: { summary: string } }
const use = (page: Page, url: string) => page.evaluate(baseUrl => { const at = { baseUrl, key: 'k', model: 'm' }; (globalThis as unknown as { cicada: Cicada }).cicada.set({ engine: 'server', asrApi: at, ai: at }) }, url)
const state = (page: Page) => page.evaluate(() => {
  const a = (globalThis as unknown as { cicada: Cicada }).cicada
  const s = a.live?.session ?? [...a.sessions.values()][0]
  return { live: !!a.live, time: a.live?.time ?? 0, away: a.live?.away, model: a.live?.model, jobs: a.jobs.size, at: s?.lines.map(l => l.t) ?? [], gaps: s?.web?.gaps?.length ?? 0, step: s?.web?.pending?.step, notes: s?.notes?.summary }
})
async function meeting(down = false) {
  needs('meeting-full.wav')
  const { context, page } = await browser({ mic: 'meeting-full.wav' })
  const m = await services(context)
  await open(page)
  await use(page, m.url)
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

test('导入到一半断线，恢复后接着转，已转的不重来', async () => {
  needs('meeting-full.wav')
  const { context, page } = await browser()
  const m = await services(context)
  await open(page)
  await use(page, m.url)
  m.cutAt = 6
  const [c] = await Promise.all([page.waitForEvent('filechooser'), page.locator('.side-end').getByRole('button', { name: '导入' }).click()])
  await c.setFiles(audio('meeting-full.wav'))
  await expect.poll(async () => (await state(page)).at.length, { timeout: 60000 }).toBeGreaterThan(0)
  await expect.poll(() => m.down, { timeout: 60000 }).toBe(true)
  const had = (await state(page)).at
  await page.reload()
  await expect(page.locator('.shell')).toBeVisible()
  expect((await state(page)).at).toEqual(had)
  m.down = false
  await expect.poll(async () => (await state(page)).notes, { timeout: 120000 }).toBeTruthy()
  const now = await state(page)
  expect(now.gaps).toBe(0)
  expect(now.at.slice(0, had.length)).toEqual(had)
  expect(now.at.length).toBeGreaterThan(had.length + 2)
  await context.close()
})

test('会议和导入中途刷新，旧页面还没放手也能接上，不留下没处理完的标记', async () => {
  needs('meeting-full.wav')
  const { context, page } = await browser({ mic: 'meeting-full.wav' })
  const m = await services(context)
  await open(page)
  await use(page, m.url)
  // 另开一页替旧页面占着，打开后过半秒才放手
  const other = await context.newPage()
  await other.goto('/licenses.txt')
  const marks = () => page.evaluate(() => [...(globalThis as unknown as { cicada: { sessions: Map<string, { endedAt?: string; importing?: boolean }> } }).cicada.sessions.values()].map(s => [!!s.endedAt, !!s.importing]))
  const reload = async () => {
    const id = await page.evaluate(() => { const a = (globalThis as unknown as { cicada: { live?: { session: { id: string } }; list: { id: string }[] } }).cicada; return a.live?.session.id ?? a.list[0].id })
    await other.evaluate(id => { void navigator.locks.request(`cicada-${id}`, () => new Promise<void>(ok => { (globalThis as unknown as { free: () => void }).free = ok })) }, id)
    page.on('dialog', d => void d.accept())
    const ready = page.waitForEvent('domcontentloaded')
    await page.reload({ waitUntil: 'commit' })
    await ready
    await page.waitForTimeout(500)
    await other.evaluate(() => (globalThis as unknown as { free: () => void }).free())
    await expect(page.locator('.shell')).toBeVisible()
  }
  await page.getByText('现场会议').click()
  await page.getByRole('button', { name: '开始听' }).click()
  await lines(page, 1)
  await reload()
  await expect.poll(async () => (await state(page)).notes, { timeout: 60000 }).toBeTruthy()
  expect(await marks()).toEqual([[true, false]])
  const [c] = await Promise.all([page.waitForEvent('filechooser'), page.locator('.side-end').getByRole('button', { name: '导入' }).click()])
  m.cutAt = m.n + 6
  await c.setFiles(audio('meeting-full.wav'))
  await expect.poll(() => m.down, { timeout: 60000 }).toBe(true)
  await reload()
  m.down = false
  await expect.poll(() => page.evaluate(() => [...(globalThis as unknown as { cicada: Cicada }).cicada.sessions.values()].filter(s => s.notes).length), { timeout: 120000 }).toBe(2)
  expect(await marks()).toEqual([[true, false], [true, false]])
  await context.close()
})

test('自动备份：会后自动存文字和录音，改了会更新，换浏览器能从文件夹恢复', async () => {
  needs('a1.wav')
  const { context, page } = await browser()
  const m = await services(context)
  await page.addInitScript(() => { (globalThis as unknown as { showDirectoryPicker: () => Promise<unknown> }).showDirectoryPicker = async () => (await navigator.storage.getDirectory()).getDirectoryHandle('备份', { create: true }) })
  await open(page)
  await use(page, m.url)
  await page.locator('.side-end').getByRole('button', { name: '设置' }).click()
  await page.locator('.settings nav').getByRole('button', { name: '模型和数据' }).click()
  await page.locator('.settings').getByRole('button', { name: '选择文件夹', exact: true }).click()
  await expect(page.getByText('存到「备份」')).toBeVisible()
  await shot(page, 'auto-backup')
  const files = () => page.evaluate(async () => { const d = await (await navigator.storage.getDirectory()).getDirectoryHandle('备份'); const out: [string, number, number][] = []; for await (const [n, h] of (d as unknown as { entries(): AsyncIterable<[string, FileSystemFileHandle]> }).entries()) { const f = await h.getFile().catch(() => undefined); if (f) out.push([n, f.size, f.lastModified]) } return out.sort() })
  // 会后复查要先下载识别模型，网慢时也不能耽误备份
  await context.route('**/models/**', () => {})
  const [c] = await Promise.all([page.waitForEvent('filechooser'), page.locator('.side-end').getByRole('button', { name: '导入' }).click()])
  await c.setFiles(audio('a1.wav'))
  await expect.poll(async () => (await files()).length, { timeout: 90000 }).toBe(3)
  const sound = (await files()).find(f => f[0].startsWith('录音'))!
  expect(sound[1]).toBeGreaterThan(50000)
  await page.locator('h1 button').click()
  await page.getByLabel('会议标题').fill('改过的名字')
  await page.keyboard.press('Enter')
  await expect.poll(async () => (await files()).map(f => f[0]).join(), { timeout: 40000 }).toMatch(/改过的名字\.miuji/)
  const after = await files()
  expect(after.length).toBe(3)
  expect(after.find(f => f[0].startsWith('录音'))).toEqual(sound)
  const said = await page.evaluate(async () => {
    const a = (globalThis as unknown as { cicada: Cicada & { list: { id: string }[]; remove: (id: string) => Promise<void>; restoreBackup: (f: File[]) => Promise<string>; db: { chunks: (id: string, t: string) => Promise<number> } } }).cicada
    const { id } = a.list[0]
    await a.remove(id)
    const d = await (await navigator.storage.getDirectory()).getDirectoryHandle('备份')
    const all: File[] = []
    for await (const h of (d as unknown as { values(): AsyncIterable<FileSystemFileHandle> }).values()) all.push(await h.getFile())
    return [await a.restoreBackup(all), a.list.length, await a.db.chunks(id, 'remote') > 0]
  })
  expect(said).toEqual([expect.stringContaining('恢复了 1 场会议'), 1, true])
  await context.close()
})

test('自动备份停了、服务连不上、开始失败，打开喵记就看得见，不会被“开始听”挡住', async () => {
  const { context, page } = await browser()
  await page.addInitScript(() => { navigator.mediaDevices.getUserMedia = () => Promise.reject(new DOMException('', 'NotAllowedError')) })
  await open(page)
  await page.getByText('现场会议').click()
  await page.getByRole('button', { name: '开始听' }).click()
  await expect(page.locator('.alert')).toBeVisible()
  await page.evaluate(() => { const a = (globalThis as unknown as { cicada: { backup: { state: string }; down: string[]; changed: () => void } }).cicada; a.backup.state = 'ask'; a.down = ['notes']; a.changed() })
  await expect(page.getByRole('button', { name: '允许', exact: true })).toBeVisible()
  for (const [width, height] of [[1366, 650], [1440, 780], [390, 750]]) {
    await page.setViewportSize({ width, height })
    await page.evaluate(() => { for (const e of document.querySelectorAll('*')) e.scrollTop = 0 })
    await page.waitForTimeout(800)
    for (const t of [page.getByText('自动备份停了'), page.getByText('现在连不上'), page.locator('.alert p')]) {
      await expect(t).toBeInViewport({ ratio: 1 })
      expect(await t.evaluate(e => { const r = e.getBoundingClientRect(); return e.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)) })).toBe(true)
    }
    await shot(page, `notices-${width}`)
  }
  await context.close()
})
