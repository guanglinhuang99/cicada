import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { expect, test, type Page } from '@playwright/test'
import { browser, open, shot } from './kit.ts'

const TEXT = ['智能纪要', '会议讨论了限额和敞口。', '', '文字记录', '发言人1 00:05', '大家好，我是风控部的李强，今天先看限额。', '发言人2 00:31', '我们财务这边已经把拨备的数据准备好了。', '发言人1 01:02', '好，那下周三之前更新系统。', '发言人2 01:20', '没有问题。'].join('\n')
const file = (name: string, text: string): string => { const f = join(tmpdir(), name); writeFileSync(f, text); return f }
const load = async (page: Page, files: string[]) => {
  const [c] = await Promise.all([page.waitForEvent('filechooser'), page.locator('.side-end').getByRole('button', { name: '导入' }).click()])
  await c.setFiles(files)
}
const session = (id: string, title: string, notes?: object) => JSON.stringify({
  id, title, renamed: true, startedAt: '2026-12-30T06:00:00Z', endedAt: '2026-12-30T06:42:00Z', hasAudio: false, voiceNames: { 1: '张三' }, web: { tracks: ['remote'], confirmed: true }, notes,
  lines: ['大家先看限额。', '我来更新系统。', '数据我来核对。'].map((src, i) => ({ id: `${id}-${i}`, t: 10 + i * 30, speaker: 'them', voice: i, src, srcLang: 'zh-CN' })),
})

test('导入文字稿：纪要部分不混进来，列出原话，填好名字后记录里都换成名字', async () => {
  const { context, page } = await browser()
  await open(page)
  await load(page, [file('周会.txt', TEXT)])
  await expect(page.locator('.line-view')).toHaveCount(4)
  await expect(page.locator('.text').first()).toContainText('我是风控部的李强')
  const ask = page.getByRole('form', { name: '确认说话人' })
  await expect(ask.getByRole('heading')).toHaveText('识别到 2 个人说话，请确认是谁')
  await expect(ask.locator('.quotes').first()).toContainText('我是风控部的李强')
  await expect(ask.locator('.quotes').nth(1)).toContainText('我们财务这边')
  await expect(ask.getByRole('button', { name: /^听/ })).toHaveCount(0)
  await shot(page, 'transcript')
  await ask.getByLabel('说话人 1 的姓名').fill('李强')
  await ask.getByRole('button', { name: '确认' }).click()
  await expect(ask).toHaveCount(0)
  await expect(page.locator('.said > .who', { hasText: '李强' }).first()).toBeVisible()
  await expect.poll(() => page.evaluate(async () => (await (globalThis as unknown as { cicada: { db: { sessions(): Promise<{ voiceNames?: Record<string, string> }[]> } } }).cicada.db.sessions())[0].voiceNames?.[0])).toBe('李强')
  await page.reload()
  await page.locator('.records .record').first().click()
  await expect(page.locator('.said > .who', { hasText: '李强' }).first()).toBeVisible()
  await context.close()
})

test('粘贴文字时也认得出文字稿；普通文字文件认不出时说明原因', async () => {
  const { context, page } = await browser()
  await open(page)
  await page.evaluate(t => navigator.clipboard.writeText(t), TEXT)
  await page.getByRole('button', { name: '粘贴文字' }).click()
  await expect(page.locator('.line-view')).toHaveCount(4)
  await load(page, [file('空.srt', '1\n没有内容')])
  await expect(page.locator('.toast')).toContainText('里认不出谁说了什么')
  await context.close()
})

test('改名后，纪要里写过的旧名字跟着改；撤销能改回来', async () => {
  const { context, page } = await browser()
  await open(page)
  await load(page, [file('a.json', session('20261230-140000', '限额会', { summary: '张三负责更新系统。', topics: [], conclusions: [], todos: [{ text: '更新系统里的限额', owner: '张三', support: 1, t: 40 }], terms: [], covered: 3, final: true })), file('b.json', session('20261229-140000', '另一场会'))])
  await expect(page.locator('.records .record')).toHaveCount(2)
  await page.locator('.records .record', { hasText: '限额会' }).click()
  const side = page.locator('.notes-side')
  await expect(side.locator('.summary')).toContainText('张三负责')
  await page.getByRole('button', { name: '修改张三的名字' }).click()
  await page.getByLabel('姓名').fill('李四')
  await page.getByRole('button', { name: '改名' }).click()
  await expect(side.locator('.summary')).toContainText('李四负责')
  await expect(side.locator('.owner')).toContainText('李四')
  await page.locator('.toast').getByRole('button', { name: '撤销' }).click()
  await expect(side.locator('.summary')).toContainText('张三负责')
  await context.close()
})

test('纪要里从原话抄来的名字，改名后也跟着改', async () => {
  const { context, page } = await browser()
  await open(page)
  await load(page, [file('c.json', session('20261230-150000', '限额会', { summary: '风控部张三确认了限额，说话人2负责更新系统。', topics: [], conclusions: [], todos: [], terms: [], covered: 3, final: true, voices: [0, 1, 2] }))])
  const summary = page.locator('.notes-side .summary')
  await expect(summary).toHaveText('风控部张三确认了限额，张三负责更新系统。')
  await page.getByRole('button', { name: '修改张三的名字' }).click()
  await page.getByLabel('姓名').fill('李四')
  await page.getByRole('button', { name: '改名' }).click()
  await expect(summary).toHaveText('风控部李四确认了限额，李四负责更新系统。')
  await context.close()
})

test('小猫按正在做的事换动作；系统要求减少动态效果时不动', async () => {
  const { context, page } = await browser({ mic: '0-four-speakers-zh.wav' })
  await open(page)
  const moods = (at: string) => page.locator(`${at} .cat-svg`).first()
  await expect(moods('.hero')).toHaveAttribute('data-mood', 'wave')
  await expect(moods('.hero')).not.toHaveAttribute('data-mood', 'wave')
  const moving = () => page.evaluate(() => { const all = document.querySelector('.hero')!.getAnimations({ subtree: true }).filter(a => a instanceof CSSAnimation && a.effect?.getTiming().iterations === Infinity); return all.map(a => Number(a.currentTime)).reduce((a, b) => a + b, 0) })
  const before = await moving()
  await expect.poll(moving).toBeGreaterThan(before)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.reload()
  await expect(moods('.hero')).toBeVisible()
  expect(await page.evaluate(() => document.querySelector('.hero .cat-svg')!.getAnimations({ subtree: true }).filter(a => a.playState === 'running').length)).toBe(0)
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.locator('.start').getByText('不采集').click()
  await page.getByRole('button', { name: '开始听' }).click()
  await expect(moods('.now')).toHaveAttribute('data-mood', 'listen')
  await page.getByRole('button', { name: '暂停' }).click()
  await expect(moods('.now')).toHaveAttribute('data-mood', 'rest')
  await context.close()
})
