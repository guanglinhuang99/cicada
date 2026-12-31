import { writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test, type Page } from '@playwright/test'
import { browser, open, shot } from './kit.ts'

const MEETING = {
  id: '20261221-140000', title: '周会', renamed: true, startedAt: '2026-12-21T06:00:00Z', endedAt: '2026-12-21T06:20:00Z', hasAudio: false, web: { tracks: ['remote'], confirmed: true },
  notes: { summary: '规模十亿，先看场口。', topics: [], conclusions: [], todos: [], terms: [], covered: 3, final: true },
  lines: [
    { id: 'a', t: 5, speaker: 'them', src: '先看场口有多大。', srcLang: 'zh-CN', dstLang: 'en', fixes: [{ from: '场', to: '厂', also: '敞', ask: true, review: true }] },
    { id: 'b', t: 9, speaker: 'them', src: '规模一共十亿，年底前到位。', srcLang: 'zh-CN', dstLang: 'en', fixes: [{ from: '十', to: '四', ask: true, review: true }] },
    { id: 'c', t: 15, speaker: 'them', src: '利率是3.25%，12月31日起息，发行5000万元。', srcLang: 'zh-CN', dstLang: 'en' },
  ],
}

async function load(page: Page, phone = false): Promise<void> {
  const path = join(tmpdir(), `miuji-check-${process.pid}.json`)
  writeFileSync(path, JSON.stringify(MEETING))
  await page.evaluate(() => (globalThis as unknown as { cicada: { set(x: unknown): void } }).cicada.set({ engine: 'local', ai: { baseUrl: '', key: '', model: '' } }))
  if (phone) await page.getByRole('button', { name: '会议列表' }).click()
  const [c] = await Promise.all([page.waitForEvent('filechooser'), page.locator('.side-end').getByRole('button', { name: '导入' }).click()])
  await c.setFiles(path)
  await expect(page.locator('.toast')).toContainText('导入了 1 场会议')
  await page.locator('.toast').getByRole('button', { name: '关闭' }).click()
}

test('逐条核对：点一下就改，纪要一起改，能退回上一条，核对完不再提示', async () => {
  const { context, page } = await browser()
  await open(page)
  await load(page)
  await expect(page.locator('.transcript .asking')).toContainText('有 2 处可能听错')
  await page.locator('.transcript .asking').getByRole('button', { name: '核对' }).click()
  const box = page.getByRole('dialog')
  await expect(box.locator('mark')).toHaveText('场')
  await expect(box.locator('.choice b')).toHaveText(['场', '厂', '敞'])
  await page.waitForTimeout(500)
  await shot(page, 'check')
  await page.keyboard.press('3')
  await expect(box.locator('mark')).toHaveText('十')
  await box.getByRole('button', { name: '上一条' }).click()
  await expect(box.locator('mark')).toHaveText('场')
  await box.getByRole('button', { name: /敞/ }).click()
  await box.getByRole('button', { name: /四/ }).click()
  await expect(box).toContainText('这一组核对完了')
  await expect(page.locator('.notes-side')).toContainText('规模四亿，先看敞口')
  await box.getByRole('button', { name: /数字和日期/ }).click()
  await expect(box.locator('mark')).toHaveText('3.25%')
  await box.getByRole('textbox').fill('3.52%')
  await box.getByRole('button', { name: '改', exact: true }).click()
  await expect(box.locator('mark')).toHaveText('12月31日')
  await box.getByRole('button', { name: /没错/ }).click()
  await expect(box.locator('mark')).toHaveText('5000万元')
  await box.getByRole('button', { name: '跳过' }).click()
  await box.getByRole('button', { name: '完成' }).click()
  await expect(page.locator('.transcript')).toContainText('利率是3.52%，12月31日起息')
  await expect(page.locator('.transcript .asking')).toHaveCount(0)
  await page.waitForTimeout(1500)
  await page.reload()
  await page.locator('.records .record').first().click()
  await expect(page.locator('.transcript')).toContainText('先看敞口有多大')
  await page.getByRole('button', { name: '更多' }).click()
  await page.getByRole('button', { name: '核对听不准的地方' }).click()
  await expect(box.locator('mark')).toHaveText('5000万元')
  await expect(box).toContainText('1 / 1')
  await context.close()
})

test('手机深色下，核对窗口放得下', async () => {
  const { context, page } = await browser({ width: 390, height: 780, dark: true })
  await open(page)
  await load(page, true)
  await page.getByRole('tab', { name: /文字记录/ }).click()
  await page.locator('.transcript .asking').getByRole('button', { name: '核对' }).click()
  await expect(page.getByRole('dialog').locator('mark')).toHaveText('场')
  await page.waitForTimeout(500)
  await shot(page, 'check-phone')
  expect(await page.getByRole('dialog').evaluate(d => d.scrollWidth <= d.clientWidth)).toBe(true)
  await context.close()
})
