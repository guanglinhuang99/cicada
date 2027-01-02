import { expect, test } from '@playwright/test'
import { audio, browser, importAudio, needs, open, shot } from './kit.ts'

const SIZES: [string, number, number][] = [['wide', 1720, 960], ['laptop', 1280, 720], ['tablet', 900, 1100], ['phone', 390, 844]]

test('各种窗口大小、深浅色都不溢出', async () => {
  needs('0-four-speakers-zh.wav')
  const { context, page } = await browser()
  await open(page)
  await importAudio(page, audio('0-four-speakers-zh.wav'))
  const fits = async (name: string) => {
    const over = await page.evaluate(() => [...document.querySelectorAll('main *, .side *')].filter(e => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && r.right > innerWidth + 1 && !e.closest('.settings nav, .land') && getComputedStyle(e).visibility !== 'hidden' }).map(e => e.className || e.tagName).slice(0, 5))
    expect(over, name).toEqual([])
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), name).toBe(true)
  }
  for (const [name, width, height] of SIZES) for (const theme of ['light', 'dark'] as const) {
    await page.setViewportSize({ width, height })
    await page.emulateMedia({ colorScheme: theme })
    await page.waitForTimeout(300)
    await fits(name)
    await shot(page, `ui-${name}-${theme}`)
  }
  await page.locator('.voices .chip.who:not(.me):not(.none) .icon').first().click()
  await shot(page, 'ui-phone-voice')
  await page.keyboard.press('Escape')
  await page.locator('.text').nth(2).hover()
  await page.locator('.line-view').nth(2).getByRole('button', { name: '修改文字' }).click()
  await page.getByLabel('修改这段文字').fill('和你一起走过很多很多的路，坚持到底。')
  await shot(page, 'ui-phone-edit')
  await page.getByRole('button', { name: '保存' }).click()
  await expect(page.locator('.fixed').first()).toBeVisible()
  await page.getByRole('button', { name: '会议列表' }).click()
  await page.waitForTimeout(300)
  await shot(page, 'ui-phone-side')
  await page.locator('.side-end').getByRole('button', { name: '设置' }).click()
  for (const p of ['通用', '词库', '声纹', 'AI 服务', '检查声音', '模型和数据', '报告问题', '关于']) {
    await page.locator('.settings nav').getByRole('button', { name: p }).click()
    await page.waitForTimeout(300)
    for (const [name, width, height] of [SIZES[3], SIZES[1]]) { await page.setViewportSize({ width, height }); await page.waitForTimeout(700); await fits(`${p} ${name}`); expect(await page.locator('.settings nav [aria-current=true]').evaluate(b => { const r = b.getBoundingClientRect(); const n = b.parentElement!.getBoundingClientRect(); return r.left >= n.left && r.right <= n.right }), `${p} ${name}`).toBe(true); await shot(page, `set-${p}-${name}`) }
  }
  await page.getByRole('button', { name: '新建会议' }).click()
  await page.getByRole('button', { name: /会议信息/ }).click()
  await page.getByLabel('名称').fill('珠海华发集团授信评审')
  await page.getByLabel('参会人').fill('张敏、李强')
  await page.getByLabel('背景材料').fill('涉及《大横琴项目》和 Solvency II')
  await page.waitForTimeout(900)
  await shot(page, 'ui-start-info')
  await page.setViewportSize({ width: 390, height: 844 })
  await page.waitForTimeout(300)
  await fits('start phone')
  await shot(page, 'ui-start-phone')
  await context.close()
})

test('检查声音', async () => {
  needs('a1.wav')
  const { context, page } = await browser({ mic: 'a1.wav' })
  await open(page)
  await page.getByRole('button', { name: '检查声音' }).click()
  await expect(page.getByText('浏览器支持，还没有打开')).toHaveCount(2)
  await page.getByRole('button', { name: '打开' }).first().click()
  await expect(page.getByText('真的听到了声音')).toBeVisible({ timeout: 20000 })
  await page.getByRole('button', { name: '录 10 秒试听' }).click()
  await expect(page.locator('audio')).toBeVisible({ timeout: 20000 })
  await page.getByRole('button', { name: '复制检查结果' }).click()
  const report = await page.evaluate(() => navigator.clipboard.readText())
  console.log(report)
  expect(report).toContain('真的听到了声音')
  await shot(page, 'audio-check')
  await context.close()
})

test('设置里连续打字不丢字，离开再回来还在', async () => {
  const { context, page } = await browser()
  await open(page)
  await page.locator('.side-end').getByRole('button', { name: '设置' }).click()
  await page.locator('.settings nav').getByRole('button', { name: 'AI 服务' }).click()
  const want = { 接口地址: 'https://ai.example.com/v1', 写纪要用的模型: 'big-model-2', 写纪要的额外要求: 'keep it short, please' }
  for (const [label, text] of Object.entries(want)) { await page.getByLabel(label).fill(''); await page.getByLabel(label).pressSequentially(text, { delay: 0 }) }
  const extra = page.getByLabel('写纪要的额外要求')
  await extra.evaluate((e: HTMLTextAreaElement) => e.setSelectionRange(0, 0))
  await extra.pressSequentially('abc ')
  await page.waitForTimeout(300)
  await page.reload()
  await page.locator('.side-end').getByRole('button', { name: '设置' }).click()
  await page.locator('.settings nav').getByRole('button', { name: 'AI 服务' }).click()
  await expect(page.getByLabel('接口地址')).toHaveValue(want.接口地址)
  await expect(page.getByLabel('写纪要用的模型')).toHaveValue(want.写纪要用的模型)
  await expect(extra).toHaveValue(`abc ${want.写纪要的额外要求}`)
  await context.close()
})
