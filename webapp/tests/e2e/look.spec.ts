import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { expect, test, type Page } from '@playwright/test'
import { browser, lines, needs, open, shot } from './kit.ts'

const LINES = [
  [0, '大家好，今天我们过一下三季度的重点项目。', 'Hi everyone, let’s go through the key projects for Q3.'], [1, '先看敞口，有三个主体需要重点关注。', 'Exposure first: three entities need close attention.'],
  [2, '拨备覆盖率降到了 150%，比上个季度低。', 'Provision coverage fell to 150%, lower than last quarter.'], [0, '那先压降两家，展期的单独报投委会。', 'Let’s reduce two of them.'],
  [0, '材料也一起准备。', 'Prepare the papers as well.'], [1, '好，下周三之前我把限额更新完。', 'OK, I’ll finish updating the limits by next Wednesday.'], [2, 'REITs 和 CMBS 的数据我一起核对。', 'I’ll check the REITs and CMBS data together.'],
] as const
const SESSION = {
  id: '20261230-140000', title: '三季度重点项目评审', renamed: true, startedAt: '2026-12-30T06:00:00Z', endedAt: '2026-12-30T06:42:00Z', hasAudio: false, voiceNames: { 0: '张敏', 1: '李强' }, web: { tracks: ['remote'], confirmed: true },
  lines: LINES.map(([voice, src, dst], i) => ({ id: `l${i}`, t: 20 + i * 340, speaker: 'them', voice, src, dst, srcLang: 'zh-CN', dstLang: 'en' })),
  notes: { summary: '会议过了三季度重点项目，三个主体需要重点关注，先压降两家。', topics: [{ start: 20, title: '重点主体的敞口', summary: '三个主体需要关注。', points: ['拨备覆盖率降到 150%'] }], conclusions: [{ text: '两家主体的敞口先压降', support: 1, t: 1040 }], todos: [{ text: '更新系统里的限额', owner: '李强', due: '下周三之前', support: 1, t: 1720 }, { text: '说话人3 核对 REITs 和 CMBS 数据', support: 1, t: 2060 }], terms: [], covered: 7, final: true },
}

const fits = async (page: Page, name: string) => {
  const over = await page.evaluate(() => [...document.querySelectorAll('main *')].filter(e => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && r.right > innerWidth + 1 && !e.closest('.settings nav, .heard .chips, .hero') && getComputedStyle(e).visibility !== 'hidden' }).map(e => e.className || e.tagName).slice(0, 5))
  expect(over, name).toEqual([])
}

async function load(page: Page): Promise<void> {
  const file = join(tmpdir(), 'miuji-look.json')
  writeFileSync(file, JSON.stringify(SESSION))
  const [c] = await Promise.all([page.waitForEvent('filechooser'), page.locator('.side-end').getByRole('button', { name: '导入' }).click()])
  await c.setFiles(file)
  await page.locator('.records .record').first().click()
  await expect(page.locator('.line-view')).toHaveCount(LINES.length)
}

test('待办打勾，刷新后还在，导出和复制都带上', async () => {
  const { context, page } = await browser()
  await open(page)
  await load(page)
  const side = page.locator('.notes-side')
  const first = side.getByRole('checkbox', { name: /更新系统里的限额/ })
  await expect(first).not.toBeChecked()
  await first.click()
  await side.getByRole('checkbox', { name: /核对 REITs/ }).click()
  await expect(first).toBeChecked()
  await page.getByRole('button', { name: '修改说话人 3的名字' }).click()
  await page.getByLabel('姓名').fill('陈晨')
  await page.getByRole('button', { name: '改名' }).click()
  await expect(side.getByRole('checkbox', { name: /陈晨/ })).toBeChecked()
  await first.click()
  await expect(first).not.toBeChecked()
  await first.click()
  await expect(first).toBeChecked()
  await expect.poll(() => page.evaluate(async () => (await (globalThis as unknown as { cicada: { db: { sessions(): Promise<{ web?: { done?: string[] } }[]> } } }).cicada.db.sessions())[0].web?.done?.length)).toBe(2)
  await page.reload()
  await page.locator('.records .record').first().click()
  await expect(side.getByRole('checkbox', { name: /更新系统里的限额/ })).toBeChecked()
  await page.getByRole('button', { name: '复制纪要' }).click()
  await expect(page.getByRole('button', { name: '已复制' })).toBeVisible()
  expect(await page.evaluate(() => navigator.clipboard.readText())).toContain('- [x] 更新系统里的限额（李强，下周三之前）')
  await expect(page.locator('.text .hot', { hasText: '拨备覆盖率' })).toHaveCount(1)
  await shot(page, 'look-after')
  await context.close()
})

test('勾选说话人只看他说的话，可以多选，点纪要回原文时自动放开', async () => {
  const { context, page } = await browser()
  await open(page)
  await load(page)
  const see = (name: string) => page.getByRole('checkbox', { name: `只看${name}` })
  const shown = page.locator('.line-view')
  await expect(page.locator('.face').first().locator('svg')).toBeVisible()
  expect(await page.locator('.voices .face').evaluateAll(f => new Set(f.map(x => x.innerHTML)).size)).toBe(3)
  const before = await page.locator('.voices .face').first().innerHTML()
  await see('李强').click()
  await expect(shown).toHaveCount(2)
  await shot(page, 'pick-one')
  await see('说话人 3').click()
  await expect(shown).toHaveCount(4)
  await expect(page.getByRole('button', { name: '全部' })).toHaveAttribute('aria-pressed', 'false')
  await page.locator('.notes-side').getByRole('button', { name: /两家主体的敞口先压降/ }).click()
  await expect(shown).toHaveCount(LINES.length)
  await expect(page.locator('#l-l3')).toHaveClass(/flash/)
  await see('张敏').click()
  await expect(shown).toHaveCount(3)
  await page.getByRole('button', { name: '全部' }).click()
  await expect(shown).toHaveCount(LINES.length)
  await page.reload()
  await page.locator('.records .record').first().click()
  expect(await page.locator('.voices .face').first().innerHTML()).toBe(before)
  await page.setViewportSize({ width: 390, height: 844 })
  await page.waitForTimeout(900)
  await fits(page, 'pick phone')
  await shot(page, 'pick-phone')
  await context.close()
})

test('两路都录时，手机宽度也放得下', async () => {
  needs('a1.wav')
  const { context, page } = await browser({ mic: 'a1.wav' })
  await page.addInitScript(() => {
    navigator.mediaDevices.getDisplayMedia = async () => {
      const a = new AudioContext()
      const [tone, beat, gain, out] = [a.createOscillator(), a.createOscillator(), a.createGain(), a.createMediaStreamDestination()]
      beat.frequency.value = 0.7
      gain.gain.value = 0.1
      beat.connect(gain.gain)
      tone.connect(gain).connect(out)
      tone.start()
      beat.start()
      const c = document.createElement('canvas')
      c.getContext('2d')
      return new MediaStream([...c.captureStream(1).getTracks(), ...out.stream.getTracks()])
    }
  })
  await open(page)
  await page.getByRole('radio', { name: /浏览器标签页/ }).click()
  await page.getByRole('button', { name: '开始听' }).click()
  await expect(page.locator('.line-view:not(.partial)').first()).toBeVisible({ timeout: 90000 })
  await page.waitForTimeout(8000)
  await shot(page, 'look-both')
  await page.getByRole('switch', { name: '录对方的声音' }).click()
  await expect(page.getByRole('switch', { name: '录对方的声音' })).not.toBeChecked()
  await page.setViewportSize({ width: 390, height: 844 })
  await page.waitForTimeout(900)
  await fits(page, 'both phone')
  await shot(page, 'look-both-phone')
  await context.close()
})

test('新样子：各页面、各宽度、深浅色都不溢出', async () => {
  const { context, page } = await browser()
  await open(page)
  const sizes = [['wide', 1720, 960], ['laptop', 1280, 800], ['tablet', 900, 1100], ['phone', 390, 844]] as const
  const each = async (what: string) => {
    for (const [name, width, height] of sizes) for (const theme of ['light', 'dark'] as const) {
      await page.setViewportSize({ width, height })
      await page.emulateMedia({ colorScheme: theme })
      await page.waitForTimeout(900)
      await fits(page, `${what} ${name}`)
      await shot(page, `look-${what}-${name}-${theme}`)
    }
    await page.setViewportSize({ width: 1280, height: 800 })
  }
  await each('start')
  await load(page)
  await each('meeting')
  await page.locator('.side-end').getByRole('button', { name: '设置' }).click()
  await page.locator('.settings nav').getByRole('button', { name: '词库' }).click()
  await each('words')
  await context.close()
})

test('开会时列出听到的热词，声音开关和翻译开关在旁边', async () => {
  needs('meeting-full.wav')
  const { context, page } = await browser({ mic: 'meeting-full.wav' })
  await open(page)
  await page.getByRole('button', { name: /会议信息/ }).click()
  await page.getByLabel('添加热词').fill('李强')
  await page.keyboard.press('Enter')
  await page.getByRole('radio', { name: /不采集/ }).click()
  await page.getByRole('button', { name: '开始听' }).click()
  const heard = page.locator('.heard')
  await expect(heard).toContainText('还没有听到')
  await expect(heard.locator('.chip', { hasText: '李强' })).toBeVisible({ timeout: 90000 })
  await expect(page.locator('.text .hot', { hasText: '李强' }).first()).toBeVisible()
  await expect.poll(() => lines(page).then(l => l.length), { timeout: 90000 }).toBeGreaterThan(2)
  await shot(page, 'look-live')
  await page.emulateMedia({ colorScheme: 'dark' })
  await page.waitForTimeout(300)
  await shot(page, 'look-live-dark')
  const mic = page.getByRole('switch', { name: '录我的麦克风' })
  await mic.click()
  await expect(mic).not.toBeChecked()
  await mic.click()
  await expect(mic).toBeChecked()
  await page.emulateMedia({ colorScheme: 'light' })
  for (const [name, width, height] of [['tablet', 900, 1100], ['phone', 390, 844]] as const) { await page.setViewportSize({ width, height }); await page.waitForTimeout(900); await fits(page, `live ${name}`); await shot(page, `look-live-${name}`) }
  await expect(heard.locator('.chip', { hasText: '李强' })).toBeVisible()
  await page.getByRole('button', { name: '结束' }).click()
  await expect(page.locator('.play-bar')).toBeVisible({ timeout: 90000 })
  await expect(page.locator('.job')).toHaveCount(0, { timeout: 200000 })
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.waitForTimeout(900)
  await shot(page, 'look-done')
  await context.close()
})
