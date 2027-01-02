import { readFileSync, writeFileSync } from 'node:fs'
import { createServer, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test, type Page } from '@playwright/test'
import { browser, importAudio, lines, open, shot } from './kit.ts'

const NOTES = {
  title: '敞口讨论', summary: '会议讨论了三个主体的敞口，决定先压降两家。', topics: [{ start: 0, title: '主体敞口', summary: '三个主体需要关注。', points: [{ text: '拨备覆盖率降到150%', evidence: ['L1'] }], evidence: ['L1'] }],
  conclusions: [{ text: '先压降两家', evidence: ['L1'] }], todos: [{ text: '更新限额', owner: '你', due: '下周三', evidence: ['L1'] }], terms: [],
}
const SESSION = {
  id: '20261230-140000', title: '三季度评审', renamed: true, startedAt: '2026-12-30T06:00:00Z', endedAt: '2026-12-30T06:20:00Z', hasAudio: false, voiceNames: { 0: '李强' }, web: { tracks: ['remote'], confirmed: true, done: ['更新限额'] },
  lines: ['先看敞口，三个主体要关注。', '限额下周三之前更新完。'].map((src, i) => ({ id: `l${i}`, t: 5 + i * 60, speaker: 'them', voice: 0, src, srcLang: 'zh-CN', dstLang: 'en' })),
  notes: { title: '评审', summary: '说话人1 汇报了敞口。', final: true, covered: 2, topics: [{ start: 5, title: '敞口', summary: '三个主体要关注。', points: ['拨备降到150%'], pointTimes: [5] }], conclusions: [{ text: '先压降两家', support: 1, t: 5 }], todos: [{ text: '更新限额', owner: '说话人1', due: '下周三', support: 1, t: 65 }], terms: [] },
}

interface Cicada { set(x: unknown): void; current: { notes?: unknown; web?: unknown }; settings: { templates: unknown[]; ai: { key: string } } }
const put = (page: Page, x: unknown) => page.evaluate(x => (globalThis as unknown as { cicada: Cicada }).cicada.set(x), x)
const local = (ai: string) => ({ engine: 'local', ai: { baseUrl: ai, key: 'sk-secret-abcdef', model: 'm' }, asrApi: { baseUrl: '', key: '', model: '' } })

async function model(answer: (send: (text: string) => void, end: () => void, r: ServerResponse) => void, port = 0) {
  const server = createServer(async (q, r) => {
    const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' }
    if (q.method === 'OPTIONS') { r.writeHead(204, cors).end(); return }
    const parts: Buffer[] = []
    for await (const c of q) parts.push(c as Buffer)
    r.writeHead(200, { ...cors, 'content-type': 'text/event-stream' })
    if (Buffer.concat(parts).includes('Who are the people labelled')) { r.end('data: {"choices":[{"delta":{"content":"{\\"speakers\\":[]}"}}]}\n\ndata: [DONE]\n\n'); return }
    answer(content => r.write(`data: ${JSON.stringify({ choices: [{ delta: { content } }] })}\n\n`), () => r.end('data: [DONE]\n\n'), r)
  })
  await new Promise<void>(ok => server.listen(port, '127.0.0.1', () => ok()))
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`, stop: () => { server.closeAllConnections(); server.close() } }
}

async function load(page: Page): Promise<void> {
  const file = join(tmpdir(), `miuji-safe-${process.pid}.json`)
  writeFileSync(file, JSON.stringify(SESSION))
  const [c] = await Promise.all([page.waitForEvent('filechooser'), page.locator('.side-end').getByRole('button', { name: '导入' }).click()])
  await c.setFiles(file)
  await page.locator('.records .record', { hasText: '三季度评审' }).click()
  await expect(page.locator('.line-view')).toHaveCount(2)
}
const settings = async (page: Page, name: string) => { await page.locator('.side-end').getByRole('button', { name: '设置' }).click(); await page.locator('.settings nav').getByRole('button', { name }).click() }

test('转写到一半、写纪要到一半关掉网页，再打开都会接着做完', async () => {
  let ready = false
  let asked = 0
  const ai = await model((send, end) => { asked++; send(JSON.stringify(NOTES).slice(0, 60)); if (ready) { send(JSON.stringify(NOTES).slice(60)); end() } })
  const one = await browser()
  await open(one.page)
  await put(one.page, local(ai.url))
  const [c] = await Promise.all([one.page.waitForEvent('filechooser'), one.page.locator('.side-end').getByRole('button', { name: '导入' }).click()])
  await c.setFiles('../site/audio/meeting-zh.m4a')
  await expect(one.page.locator('.job')).toContainText(/转写|识别模型/, { timeout: 60000 })
  await one.context.close()
  expect(asked).toBe(0)

  const two = await browser({ dir: one.dir })
  await open(two.page)
  await two.page.locator('.records .record').first().click()
  await expect.poll(() => asked, { timeout: 200000 }).toBeGreaterThan(0)
  const said = await lines(two.page)
  expect(said.length).toBeGreaterThan(0)
  await expect(two.page.locator('.notes-side .summary')).toContainText('会议讨论', { timeout: 30000 })
  await two.context.close()

  ready = true
  const three = await browser({ dir: one.dir })
  await open(three.page)
  await expect(three.page.locator('.toast')).toContainText('接着整理')
  await three.page.locator('.records .record').first().click()
  await expect(three.page.locator('.notes-side')).toContainText('更新限额', { timeout: 60000 })
  await expect(three.page.locator('.notes-side .busy')).toHaveCount(0)
  expect(await lines(three.page)).toEqual(said)
  const before = asked
  await three.page.reload()
  await expect(three.page.locator('.shell')).toBeVisible()
  await three.page.waitForTimeout(3000)
  expect(asked).toBe(before)
  await three.context.close()
  ai.stop()
})

test('重新转写失败或取消，原来的文字和纪要都不动；成功后才整体换掉', async () => {
  const ai = await model((send, end) => { send(JSON.stringify(NOTES)); end() })
  const { context, page } = await browser()
  await open(page)
  await put(page, local(ai.url))
  await importAudio(page, '../site/audio/meeting-zh.m4a')
  await expect(page.locator('.notes-side')).toContainText('更新限额', { timeout: 60000 })
  const said = await lines(page)
  await context.route('**/audio/transcriptions', r => r.abort())
  const again = async () => { await page.getByRole('button', { name: '更多' }).click(); await page.getByRole('button', { name: '重新转写' }).click(); await page.getByRole('button', { name: '开始', exact: true }).click(); await expect(page.locator('.job')).toBeVisible() }
  await put(page, { engine: 'server', asrApi: { baseUrl: 'https://asr.test/v1', key: '', model: 'm' } })
  await again()
  await expect(page.locator('.toast')).toContainText('原来的文字没有改动', { timeout: 60000 })
  expect(await lines(page)).toEqual(said)
  await context.unroute('**/audio/transcriptions')
  await context.route('**/audio/transcriptions', () => {})
  await again()
  await page.locator('.job').getByRole('button', { name: '取消' }).click()
  await expect(page.locator('.job')).toHaveCount(0)
  // 识别还没开始就点取消，也马上停
  await page.evaluate(() => {
    const a = (globalThis as unknown as { cicada: { list: { id: string }[]; cancel: (id: string) => void; retranscribe: (id: string) => void; tracksOf: (id: string) => Promise<string[]> } }).cicada
    const real = a.tracksOf.bind(a)
    a.tracksOf = async id => { a.tracksOf = real; a.cancel(id); return real(id) }
    a.retranscribe(a.list[0].id)
  })
  await expect.poll(() => page.evaluate(() => (globalThis as unknown as { cicada: { jobs: Map<string, unknown> } }).cicada.jobs.size)).toBe(0)
  await page.reload()
  await page.locator('.records .record').first().click()
  await expect(page.locator('.line-view')).toHaveCount(said.length)
  expect(await lines(page)).toEqual(said)
  await expect(page.locator('.notes-side')).toContainText('更新限额')
  await put(page, { engine: 'local' })
  await again()
  await expect(page.locator('.job')).toHaveCount(0, { timeout: 200000 })
  expect((await lines(page)).join('').length).toBeGreaterThan(said.join('').length / 2)
  await expect(page.locator('.notes-side')).toContainText('更新限额', { timeout: 60000 })
  await context.close()
  ai.stop()
})

test('备份后在全新的浏览器里恢复，会议、录音、词库、模板都在', async () => {
  const one = await browser()
  await one.context.addInitScript(() => { delete (globalThis as { showSaveFilePicker?: unknown }).showSaveFilePicker })
  await open(one.page)
  await put(one.page, { ...local(''), notesWhen: 'off', theme: 'dark', templates: [{ id: 't1', custom: true, name: '授信例会', sections: ['涉及主体'], rules: '' }] })
  await importAudio(one.page, '../site/audio/meeting-zh.m4a')
  const said = await lines(one.page)
  await load(one.page)
  await settings(one.page, '词库')
  await one.page.getByLabel('新词').fill('西山地产')
  await one.page.getByRole('button', { name: '添加', exact: true }).click()
  await settings(one.page, '模型和数据')
  await one.page.waitForTimeout(500)
  await one.page.getByRole('heading', { name: '备份和恢复' }).scrollIntoViewIfNeeded()
  await shot(one.page, 'backup')
  const [d] = await Promise.all([one.page.waitForEvent('download'), one.page.getByRole('button', { name: '备份', exact: true }).click()])
  expect(d.suggestedFilename()).toMatch(/^喵记备份 \d{4}-\d\d-\d\d\.miuji$/)
  const file = join(tmpdir(), `miuji-${process.pid}.miuji`)
  await d.saveAs(file)
  await expect(one.page.locator('.toast')).toContainText('已备份 2 场会议')
  expect(readFileSync(file).includes('sk-secret')).toBe(false)
  await one.context.close()

  const two = await browser()
  await open(two.page)
  await settings(two.page, '模型和数据')
  const [c] = await Promise.all([two.page.waitForEvent('filechooser'), two.page.getByRole('button', { name: '选择备份文件', exact: true }).click()])
  await c.setFiles(file)
  await expect(two.page.locator('.toast')).toContainText('恢复了 2 场会议')
  await two.page.reload()
  await expect(two.page.locator('.records .record')).toHaveCount(2)
  expect(await two.page.evaluate(() => (globalThis as unknown as { cicada: Cicada }).cicada.settings.templates.length)).toBe(1)
  await expect(two.page.locator('html')).toHaveAttribute('data-theme', 'dark')
  await two.page.locator('.records .record', { hasText: 'meeting-zh' }).click()
  await expect(two.page.locator('.line-view')).toHaveCount(said.length)
  expect(await lines(two.page)).toEqual(said)
  await two.page.getByRole('button', { name: '播放录音' }).click()
  await expect(two.page.locator('.play-bar').getByRole('button', { name: '暂停' })).toBeVisible()
  await settings(two.page, '词库')
  await expect(two.page.getByText('西山地产').first()).toBeVisible()
  const [again] = await Promise.all([two.page.waitForEvent('filechooser'), two.page.locator('.side-end').getByRole('button', { name: '导入' }).click()])
  await again.setFiles(file)
  await expect(two.page.locator('.toast')).toContainText('这里都有了')
  await expect(two.page.locator('.records .record')).toHaveCount(2)
  await two.context.close()
})

test('直接改纪要：自动保存、撤销、勾还在，重新生成前会问', async () => {
  const ai = await model((send, end) => { send(JSON.stringify(NOTES)); end() })
  const { context, page } = await browser()
  await open(page)
  await put(page, local(ai.url))
  await load(page)
  const side = page.locator('.notes-side')
  await side.getByRole('button', { name: '改纪要' }).click()
  await expect(side.getByLabel('摘要')).toHaveValue('李强 汇报了敞口。')
  await side.getByLabel('待办第 1 条', { exact: true }).fill('更新系统里的限额')
  await side.getByLabel('待办第 1 条', { exact: true }).press('Enter')
  await page.keyboard.type('补充评估报告')
  await side.getByLabel('结论第 1 条', { exact: true }).fill('先压降西山和北湖')
  await side.getByRole('button', { name: '加要点' }).click()
  await page.keyboard.type('集中度不能再高')
  await shot(page, 'edit-notes')
  await page.locator('.records .record').first().click()
  await side.getByRole('button', { name: '完成' }).click()
  await expect(side).toContainText('先压降西山和北湖')
  await expect(side.getByRole('checkbox', { name: /更新系统里的限额/ })).toBeChecked()
  await expect(side.getByRole('checkbox', { name: /补充评估报告/ })).not.toBeChecked()
  await page.waitForTimeout(1500)
  await page.reload()
  await page.locator('.records .record').first().click()
  await expect(side).toContainText('集中度不能再高')
  await expect(side).toContainText('李强 汇报了敞口')

  await side.getByRole('button', { name: '改纪要' }).click()
  await side.getByLabel('摘要').fill('写错了')
  await side.getByRole('button', { name: '撤销全部改动' }).click()
  await expect(side.locator('.summary')).toHaveText('李强 汇报了敞口。')
  await side.getByRole('button', { name: '重新生成纪要' }).click()
  await expect(page.getByRole('dialog')).toContainText('你改过的内容会被新写的纪要替换')
  await page.getByRole('dialog').getByRole('button', { name: '取消' }).click()
  await expect(side).toContainText('先压降西山和北湖')
  await page.setViewportSize({ width: 390, height: 844 })
  await page.getByRole('tab', { name: '纪要' }).click()
  const inline = page.locator('.notes-inline')
  await inline.getByRole('button', { name: '改纪要' }).click()
  await page.waitForTimeout(400)
  expect(await inline.evaluate(d => [...d.querySelectorAll('*')].filter(e => e.getBoundingClientRect().right > innerWidth).length)).toBe(0)
  await shot(page, 'edit-notes-phone')
  await page.emulateMedia({ colorScheme: 'dark' })
  await shot(page, 'edit-notes-phone-dark')
  await inline.getByRole('button', { name: '完成' }).click()
  await page.setViewportSize({ width: 1360, height: 860 })
  await side.getByRole('button', { name: '重新生成纪要' }).click()
  await page.getByRole('dialog').getByRole('button', { name: '重新生成' }).click()
  await expect(side.locator('.summary')).toContainText('决定先压降两家')
  await context.close()
  ai.stop()
})

test('纪要边写边显示，中途断开时保留原来的', async () => {
  let more: (() => void) | undefined
  let cut = false
  const text = JSON.stringify(NOTES)
  const ai = await model((send, end, r) => { send(text.slice(0, text.indexOf('两家') + 1)); more = () => { if (cut) { r.destroy(); return } send(text.slice(text.indexOf('两家') + 1, text.indexOf('"conclusions"'))); more = () => { send(text.slice(text.indexOf('"conclusions"'))); end() } } })
  const { context, page } = await browser()
  await open(page)
  await put(page, local(ai.url))
  await load(page)
  const side = page.locator('.notes-side')
  await side.getByRole('button', { name: '重新生成纪要' }).click()
  await expect(side.locator('.summary')).toHaveText('会议讨论了三个主体的敞口，决定先压降两')
  await expect(side.locator('.busy')).toHaveText('正在写纪要')
  await expect(side.getByRole('button', { name: '改纪要' })).toBeDisabled()
  more!()
  await expect(side.locator('.topics')).toContainText('拨备覆盖率降到150%')
  await expect(side).not.toContainText('没找到原话')
  await expect(side.getByRole('heading', { name: '待办' })).toHaveCount(0)
  await shot(page, 'notes-writing')
  more!()
  await expect(side.getByRole('heading', { name: '待办' })).toBeVisible()
  await expect(side.locator('.busy')).toHaveCount(0)
  await expect(side.getByRole('checkbox', { name: /更新限额/ })).toBeChecked()
  cut = true
  await side.getByRole('button', { name: '重新生成纪要' }).click()
  await expect(side.locator('.busy')).toBeVisible()
  await page.waitForTimeout(500)
  const retrying = setInterval(() => more!(), 500)
  await expect(side.locator('.alert')).toContainText('中途断开', { timeout: 40000 })
  clearInterval(retrying)
  await expect(side.getByRole('heading', { name: '待办' })).toBeVisible()
  await context.close()
  ai.stop()
})

test('写纪要的服务断开时提前说明，恢复后自动接着写', async () => {
  test.setTimeout(180000)
  const ai = await model((send, end) => { send(JSON.stringify(NOTES)); end() })
  const port = Number(new URL(ai.url).port)
  ai.stop()
  const { context, page } = await browser()
  await open(page)
  await put(page, { ...local('/mini2/v1'), engine: 'server', asrApi: { baseUrl: '/mini2/v1', key: '', model: 'm' } })
  await context.setOffline(true)
  await page.locator('.side-end').getByRole('button', { name: '设置' }).click()
  await page.getByRole('button', { name: '新建会议' }).click()
  const down = page.locator('.start .down')
  await expect(down).toContainText('识别和写纪要的服务现在连不上')
  await page.waitForTimeout(700)
  await shot(page, 'service-down')
  await context.setOffline(false)
  await expect(down).toHaveCount(0, { timeout: 30000 })
  await put(page, local(ai.url))
  await load(page)
  const side = page.locator('.notes-side')
  await page.evaluate(() => { const c = (globalThis as unknown as { cicada: { selected: string; mutate(id: string, f: (s: object) => object): void; makeNotes(id: string, mode: string): void } }).cicada; c.mutate(c.selected, s => ({ ...s, notes: undefined })); c.makeNotes(c.selected, 'final') })
  await expect(side).toContainText('恢复后会自动接着写', { timeout: 60000 })
  const again = await model((send, end) => { send(JSON.stringify(NOTES)); end() }, port)
  await expect(side).toContainText('决定先压降两家', { timeout: 90000 })
  again.stop()
  await context.close()
})
