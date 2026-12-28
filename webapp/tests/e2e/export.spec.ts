import { readFileSync } from 'node:fs'
import { expect, test } from '@playwright/test'
import { audio, browser, importAudio, needs, open, shot } from './kit.ts'

test('不填 AI 接口也能翻译（REAL=1），导出 Word 和网页文件', async () => {
  needs('0-four-speakers-zh.wav')
  const { context, page } = await browser({ components: true })
  await open(page)
  await importAudio(page, audio('0-four-speakers-zh.wav'))
  if (process.env.REAL) {
    await page.getByRole('button', { name: '字幕和显示' }).click()
    await page.getByRole('button', { name: '翻译全文' }).click()
    await expect(page.locator('.line-view .dst').first()).toBeVisible({ timeout: 200000 })
    await expect.poll(async () => await page.locator('.line-view .dst').count() === await page.locator('.line-view').count(), { timeout: 60000 }).toBe(true)
    console.log((await page.locator('.line-view .dst').allTextContents()).join('\n'))
    await shot(page, 'local-translate')
  }
  for (const [name, ext] of [[/^Word/, 'docx'], [/^网页文件/, 'html']] as const) {
    await page.getByRole('button', { name: '导出', exact: true }).click()
    if (ext === 'docx') await shot(page, 'export-menu')
    const [file] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name }).click()])
    expect(file.suggestedFilename()).toMatch(new RegExp(`\\.${ext}$`))
    await file.saveAs(`test-results/meeting.${ext}`)
  }
  const saved = await context.newPage()
  await saved.setContent(readFileSync('test-results/meeting.html', 'utf8'))
  await expect(saved.locator('.said').first()).toBeVisible()
  await shot(saved, 'meeting-html')
  await page.getByRole('button', { name: '设置', exact: true }).click()
  await page.getByRole('button', { name: 'AI 服务' }).click()
  await page.getByRole('switch', { name: '边听边翻译' }).scrollIntoViewIfNeeded()
  await shot(page, 'set-translate')
  await context.close()
})

test('不填 AI 接口，边听边翻译', async () => {
  test.skip(!process.env.REAL, '需要 Windows 或 Mac 上的 Chrome，设 REAL=1')
  needs('meeting-full.wav')
  const { context, page } = await browser({ mic: 'meeting-full.wav', components: true })
  await open(page)
  await page.getByRole('button', { name: '设置', exact: true }).click()
  await page.getByRole('button', { name: 'AI 服务' }).click()
  await page.getByRole('switch', { name: '边听边翻译' }).click()
  await expect(page.getByRole('switch', { name: '边听边翻译' })).toBeChecked({ timeout: 200000 })
  await page.getByRole('button', { name: '新建会议' }).first().click()
  await page.getByRole('button', { name: '现场会议' }).click()
  await page.getByRole('button', { name: '开始听' }).click()
  await expect.poll(() => page.locator('.line-view .dst').count(), { timeout: 120000 }).toBeGreaterThan(3)
  await shot(page, 'local-translate-live')
  await context.close()
})
