import { writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test, type Page } from '@playwright/test'
import { browser, open, shot } from './kit.ts'

const meeting = (n: number) => ({
  id: `2026122${n}-140000`, title: `第 ${n} 次周会`, renamed: true, startedAt: `2026-12-2${n}T06:00:00Z`, endedAt: `2026-12-2${n}T06:20:00Z`, hasAudio: false,
  web: { tracks: ['remote'], confirmed: true, context: { attendees: '张敏，李强', agenda: '', background: '', words: [] } },
  lines: [
    { id: 'a', t: 5, speaker: 'them', src: '先看场口有多大。', srcLang: 'zh-CN', dstLang: 'en', fixes: [{ from: '场口', to: '敞口', user: true }] },
    { id: 'b', t: 9, speaker: 'them', src: '请张敏先说。', srcLang: 'zh-CN', dstLang: 'en' },
  ],
})

async function load(page: Page, n: number, phone = false): Promise<void> {
  const path = join(tmpdir(), `miuji-suggest-${process.pid}-${n}.json`)
  writeFileSync(path, JSON.stringify(meeting(n)))
  if (phone) await page.getByRole('button', { name: '会议列表' }).click()
  const [c] = await Promise.all([page.waitForEvent('filechooser'), page.locator('.side-end').getByRole('button', { name: '导入' }).click()])
  await c.setFiles(path)
  await expect(page.locator('.toast')).toContainText('导入了 1 场会议')
  await page.locator('.toast').getByRole('button', { name: '关闭' }).click()
}
const words = (page: Page) => page.evaluate(() => { const a = (globalThis as unknown as { cicada: { vocabulary: { terms: { word: string; heard: string[]; source: string }[] } } }).cicada; return a.vocabulary.terms.filter(t => t.source !== 'pack').map(t => [t.word, ...t.heard].join('=')) })
const plain = (page: Page) => page.evaluate(() => { const a = (globalThis as unknown as { cicada: { set(x: unknown): void; vocabulary: { terms: unknown[] } } }).cicada; a.set({ engine: 'local', ai: { baseUrl: '', key: '', model: '' } }); a.vocabulary.terms = [] })

test('几场会里反复出现的词会提议加进词库，点了才加，不用就不再问', async () => {
  const { context, page } = await browser()
  await open(page)
  await page.waitForTimeout(1500)
  await plain(page)
  await load(page, 1)
  await page.locator('.records .record', { hasText: '第 1 次周会' }).click()
  await page.waitForTimeout(2500)
  await expect(page.locator('.asking')).toHaveCount(0)
  await load(page, 2)
  await page.locator('.records .record', { hasText: '第 2 次周会' }).click()
  const ask = page.locator('.transcript .asking')
  await expect(ask).toHaveCount(1)
  await expect(ask).toContainText('「场口」以后都自动改成「敞口」？')
  await expect(ask).toContainText('2 场会改过')
  await shot(page, 'suggest-meeting')
  expect(await words(page)).toEqual([])
  await ask.getByRole('button', { name: '以后都改' }).click()
  await expect(page.locator('.toast')).toContainText('已把「敞口」加进词库')
  expect(await words(page)).toEqual(['敞口=场口'])
  await expect(ask).toContainText('把「张敏」加进词库？')
  await page.locator('.toast').getByRole('button', { name: '撤销' }).click()
  await expect(ask).toContainText('场口')
  expect(await words(page)).toEqual([])
  await page.locator('.side-end').getByRole('button', { name: '设置' }).click()
  await page.locator('.settings nav').getByRole('button', { name: '词库' }).click()
  const list = page.locator('.settings .asking')
  await expect(list).toHaveCount(2)
  await page.waitForTimeout(600)
  await shot(page, 'suggest-words')
  await list.filter({ hasText: '张敏' }).getByRole('button', { name: '不用' }).click()
  await expect(list).toHaveCount(1)
  await list.getByRole('button', { name: '以后都改' }).click()
  await expect(list).toHaveCount(0)
  await page.locator('.chips.words .chip', { hasText: '敞口' }).click()
  await page.getByRole('dialog').getByRole('button', { name: '删除' }).click()
  await page.waitForTimeout(500)
  await page.reload()
  await expect(page.locator('.shell')).toBeVisible()
  await page.waitForTimeout(3000)
  expect(await page.evaluate(() => (globalThis as unknown as { cicada: { suggestions: unknown[] } }).cicada.suggestions)).toEqual([])
  await context.close()
})

test('手机深色下，提议放得下', async () => {
  const { context, page } = await browser({ width: 390, height: 780, dark: true })
  await open(page)
  await page.waitForTimeout(1500)
  await plain(page)
  await load(page, 1, true)
  await load(page, 2, true)
  await page.getByRole('button', { name: '会议列表' }).click()
  await page.locator('.records .record', { hasText: '第 2 次周会' }).click()
  await page.getByRole('tab', { name: /文字记录/ }).click()
  await expect(page.locator('.transcript .asking')).toContainText('敞口')
  await page.waitForTimeout(600)
  await shot(page, 'suggest-phone')
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  await context.close()
})
