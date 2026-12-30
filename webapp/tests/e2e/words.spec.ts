import { existsSync } from 'node:fs'
import { expect, test, type Page } from '@playwright/test'
import { browser, open, shot } from './kit.ts'

const go = async (page: Page, name: string) => { await page.locator('.side-end').getByRole('button', { name: '设置' }).click(); await page.locator('.settings nav').getByRole('button', { name }).click() }
const shown = (page: Page) => page.locator('.words .chip').allInnerTexts()
const chosen = (page: Page) => page.getByRole('radiogroup', { name: '行业热词' }).getByRole('radio', { checked: true })
const choose = (page: Page, name: string) => page.getByRole('radio', { name, exact: true }).click()
const kind = (page: Page, name: string) => page.getByLabel('分类').locator('option', { hasText: name })

test('换行业热词，自己的词和公司词不变，可以撤销，重新打开还在', async () => {
  const { context, page } = await browser()
  await open(page)
  await go(page, '词库')
  await expect(chosen(page)).toHaveText('保险资产管理')
  await expect.poll(async () => (await shown(page)).length).toBeGreaterThan(50)
  await page.getByLabel('新词').fill('我自己的词')
  await page.getByRole('button', { name: '添加', exact: true }).click()
  const before = await shown(page)
  for (const name of await page.locator('.packs .tile').allInnerTexts()) {
    if (name === '不用行业词') continue
    await choose(page, name)
    await expect(chosen(page)).toHaveText(name)
    await expect(kind(page, name)).toHaveCount(1)
    expect(await shown(page)).toContain('我自己的词')
  }
  await choose(page, '保险资产管理')
  await expect.poll(async () => (await shown(page)).sort()).toEqual([...before].sort())
  await choose(page, '公募基金')
  await expect(page.locator('.toast')).toContainText('已换成公募基金的热词')
  await shot(page, 'words-switched')
  await page.locator('.toast').getByRole('button', { name: '撤销' }).click()
  await expect(chosen(page)).toHaveText('保险资产管理')
  await choose(page, '公募基金')
  await expect(chosen(page)).toHaveText('公募基金')
  if (existsSync('public/words/company.txt')) {
    const company = page.getByRole('switch', { name: '公司热词' })
    await expect(company).toHaveAttribute('aria-checked', 'true')
    await company.click()
    await expect(kind(page, '本公司')).toHaveCount(0)
    await company.click()
    await expect(kind(page, '本公司')).toHaveCount(1)
  }
  await page.waitForTimeout(300)
  await page.reload()
  await go(page, '词库')
  await expect(chosen(page)).toHaveText('公募基金')
  expect(await shown(page)).toContain('我自己的词')
  await choose(page, '不用行业词')
  await expect(kind(page, '公募基金')).toHaveCount(0)
  await page.getByRole('button', { name: '我自己的词', exact: true }).click()
  await page.getByRole('switch', { name: '启用 我自己的词' }).click()
  await page.getByRole('button', { name: '保存' }).click()
  await expect(page.locator('.words .off', { hasText: '我自己的词' })).toHaveCount(1)
  await page.getByRole('button', { name: '我自己的词', exact: true }).click()
  await page.locator('dialog').getByRole('button', { name: '删除' }).click()
  await expect(page.locator('.words .chip', { hasText: '我自己的词' })).toHaveCount(0)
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
  await expect(chosen(page)).toHaveText('保险资产管理')
  expect(await shown(page)).not.toContain('旧示例')
  const preset = await page.evaluate(() => (globalThis as unknown as { cicada: { settings: { asrApi: { baseUrl: string }; engine: string } } }).cicada.settings)
  expect(preset.engine).toBe(preset.asrApi.baseUrl ? 'server' : 'local')
  test.skip(!preset.asrApi.baseUrl, '构建时没有预设识别服务')
  await page.locator('.settings nav').getByRole('button', { name: 'AI 服务' }).click()
  await expect(page.getByText('录音会传给下面的识别服务')).toBeVisible()
  await context.close()
})

test('自己加的词能填英文，自带词的英文能改能清空，搜得到，重新打开还在', async () => {
  const { context, page } = await browser()
  await open(page)
  await go(page, '词库')
  await expect.poll(async () => (await shown(page)).length).toBeGreaterThan(50)
  const english = page.locator('dialog').getByLabel('英文')
  const edit = async (word: string, en: string) => { await page.getByRole('button', { name: word, exact: true }).click(); await english.fill(en); await page.getByRole('button', { name: '保存' }).click() }
  await page.getByLabel('新词').fill('甲系统 | System A = 假系统')
  await page.getByRole('button', { name: '添加', exact: true }).click()
  await page.getByLabel('新词').fill('乙系统')
  await page.getByRole('button', { name: '添加', exact: true }).click()
  await edit('乙系统', '系统')
  await expect(page.locator('dialog .alert')).toContainText('英文只能填英文')
  await english.fill('System B')
  await expect(page.locator('dialog .alert')).toHaveCount(0)
  await shot(page, 'word-english')
  await page.getByRole('button', { name: '保存' }).click()
  await page.getByRole('button', { name: '永续债', exact: true }).click()
  await expect(english).toHaveValue('perpetual bond')
  await page.getByRole('button', { name: '取消' }).click()
  await edit('敞口', 'risk exposure')
  await edit('减值', '')
  await page.waitForTimeout(500)
  await page.reload()
  await go(page, '词库')
  await page.getByLabel('搜索词').fill('system')
  await expect.poll(() => shown(page)).toEqual(expect.arrayContaining(['甲系统', '乙系统']))
  await page.getByLabel('搜索词').fill('')
  for (const [word, en] of [['甲系统', 'System A'], ['乙系统', 'System B'], ['敞口', 'risk exposure'], ['减值', '']]) {
    await page.getByRole('button', { name: word, exact: true }).click()
    await expect(english).toHaveValue(en)
    await page.getByRole('button', { name: '取消' }).click()
  }
  await context.close()
})
