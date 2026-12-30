import { existsSync } from 'node:fs'
import { expect, test, type Page } from '@playwright/test'
import { browser, open, shot } from './kit.ts'

const go = async (page: Page, name: string) => { await page.locator('.side-end').getByRole('button', { name: '设置' }).click(); await page.locator('.settings nav').getByRole('button', { name }).click() }
const shown = (page: Page) => page.locator('.word:not(.all) b').allInnerTexts()

test('换行业热词，自己的词和公司词不变，可以撤销，重新打开还在', async () => {
  const { context, page } = await browser()
  await open(page)
  await go(page, '词库')
  const pick = page.getByLabel('行业热词', { exact: true })
  await expect(pick).toHaveValue('保险资产管理')
  await expect.poll(async () => (await shown(page)).length).toBeGreaterThan(50)
  await page.getByLabel('新词').fill('我自己的词')
  await page.getByRole('button', { name: '添加', exact: true }).click()
  const before = await shown(page)
  for (const name of await pick.locator('option').allInnerTexts()) {
    if (name === '不用') continue
    await pick.selectOption(name)
    await expect(pick).toHaveValue(name)
    await expect(page.locator('.word .cat', { hasText: name }).first()).toBeVisible()
    expect(await shown(page)).toContain('我自己的词')
  }
  await pick.selectOption('保险资产管理')
  await expect.poll(async () => (await shown(page)).sort()).toEqual([...before].sort())
  await pick.selectOption('公募基金')
  await expect(page.locator('.toast')).toContainText('已换成公募基金的热词')
  await shot(page, 'words-switched')
  await page.locator('.toast').getByRole('button', { name: '撤销' }).click()
  await expect(pick).toHaveValue('保险资产管理')
  await pick.selectOption('公募基金')
  await expect(pick).toHaveValue('公募基金')
  if (existsSync('public/words/company.txt')) {
    const company = page.getByRole('switch', { name: '公司热词' })
    await expect(company).toHaveAttribute('aria-checked', 'true')
    await company.click()
    await expect(page.locator('.word .cat', { hasText: '本公司' })).toHaveCount(0)
    await company.click()
    await expect(page.locator('.word .cat', { hasText: '本公司' }).first()).toBeVisible()
  }
  await page.waitForTimeout(300)
  await page.reload()
  await go(page, '词库')
  await expect(pick).toHaveValue('公募基金')
  expect(await shown(page)).toContain('我自己的词')
  await pick.selectOption('')
  await expect(page.locator('.word .cat', { hasText: '公募基金' })).toHaveCount(0)
  await context.close()
})

test('旧浏览器里的示例词换成行业词，识别改成网站预设的服务', async () => {
  const { context, page } = await browser()
  await open(page)
  await expect.poll(() => page.evaluate(() => (globalThis as unknown as { cicada: { industry: string } }).cicada.industry)).toBe('保险资产管理')
  await page.evaluate(async () => {
    const a = (globalThis as unknown as { cicada: { db: { set: (k: string, v: unknown) => Promise<void> }; settings: Record<string, unknown> } }).cicada
    const { engine, ...rest } = a.settings
    void engine
    await a.db.set('settings', { ...rest, asr: 'local' })
    await a.db.set('vocabulary', ['偿付能力', '旧示例'].map(word => ({ word, heard: [], source: 'user', fixes: 0, category: '金融示例' })))
  })
  await page.reload()
  await go(page, '词库')
  await expect(page.getByLabel('行业热词', { exact: true })).toHaveValue('保险资产管理')
  expect(await shown(page)).not.toContain('旧示例')
  const preset = await page.evaluate(() => (globalThis as unknown as { cicada: { settings: { asrApi: { baseUrl: string }; engine: string } } }).cicada.settings)
  expect(preset.engine).toBe(preset.asrApi.baseUrl ? 'server' : 'local')
  test.skip(!preset.asrApi.baseUrl, '构建时没有预设识别服务')
  await page.locator('.settings nav').getByRole('button', { name: 'AI 服务' }).click()
  await expect(page.getByText('录音会传给下面的识别服务')).toBeVisible()
  await context.close()
})
