import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { expect, test, type Page } from '@playwright/test'
import { audio, browser, importAudio, needs, open, said, shot } from './kit.ts'

const go = async (page: Page, name: string) => { await page.locator('.side-end').getByRole('button', { name: '设置' }).click(); await page.locator('.settings nav').getByRole('button', { name }).click() }
const people = (page: Page) => page.locator('.voices .chip.who:not(.me):not(.none)').allInnerTexts()

test('中文识别、四人区分、导出、搜索、离线、历史', async () => {
  needs('0-four-speakers-zh.wav')
  const { context, page, dir } = await browser()
  await open(page)
  await importAudio(page, audio('0-four-speakers-zh.wav'))
  expect(await people(page)).toHaveLength(4)
  const text = await said(page)
  expect(text).toMatch(/五大.?往事/)
  await expect.poll(() => page.workers().length, { timeout: 30000, message: '转写完要关掉识别和声纹程序，把内存还给电脑' }).toBe(0)
  const ask = page.getByRole('form', { name: '确认说话人' })
  await expect(ask.getByRole('heading')).toHaveText('识别到 4 个人说话，请确认是谁')
  await ask.getByRole('button', { name: '听说话人 2 的声音' }).click()
  await expect(ask.getByRole('button', { name: '暂停' })).toBeVisible()
  await ask.getByRole('button', { name: '暂停' }).click()
  await ask.getByLabel('说话人 2 的姓名').fill('王芳')
  await shot(page, 'speakers')
  await ask.getByRole('button', { name: '确认' }).click()
  await expect(ask).toHaveCount(0)
  await expect(page.locator('.voices .chip.who:not(.me):not(.none)', { hasText: '王芳' })).toHaveCount(1)

  await page.locator('.voices .chip.who:not(.me):not(.none) .icon').nth(3).click()
  await page.getByLabel('姓名').fill('雷军')
  await page.getByRole('button', { name: '改名' }).click()
  await expect(page.locator('.said > .who', { hasText: '雷军' })).toHaveCount(1)
  await page.locator('.voices .chip.who:not(.me):not(.none) .icon').nth(1).click()
  await page.getByRole('button', { name: '并入说话人 3' }).click()
  await expect(page.locator('.voices .chip.who:not(.me):not(.none)')).toHaveCount(3)
  await page.locator('.toast').getByRole('button', { name: '撤销' }).click()
  await expect(page.locator('.voices .chip.who:not(.me):not(.none)')).toHaveCount(4)

  await page.getByRole('button', { name: '导出' }).click()
  const [md] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Markdown' }).click()])
  const body = readFileSync((await md.path())!, 'utf8')
  expect(md.suggestedFilename()).toMatch(/^\d{4}-\d\d-\d\d \d{4} 0-four-speakers-zh\.md$/)
  expect(body).toMatch(/^---\ncicada: 1\nid: "/)
  expect(body).toContain('雷军**')
  await page.getByRole('button', { name: '导出' }).click()
  const [json] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: '完整记录' }).click()])
  const saved = join(tmpdir(), 'session.json')
  await json.saveAs(saved)
  await page.getByRole('button', { name: '导出' }).click()
  const [wav] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: '录音 WAV' }).click()])
  expect(readFileSync((await wav.path())!).length).toBeGreaterThan(1_700_000)

  await page.locator('.text').nth(4).click()
  await expect(page.locator('.play-bar').getByRole('button', { name: '暂停' })).toBeVisible()
  await page.locator('.play-bar').getByRole('button', { name: '暂停' }).click()
  await page.getByPlaceholder('搜索会议').fill('五大往事')
  await expect(page.locator('.records .record')).toHaveCount(1)
  await page.locator('.records .record').click()
  await expect(page.locator('.transcript mark')).toHaveCount(1)

  await context.setOffline(true)
  await page.reload()
  await expect(page.locator('.shell')).toBeVisible()
  await page.locator('.records .record').first().click()
  await expect(page.locator('.line-view')).toHaveCount(text.split('\n').length)
  await page.getByRole('button', { name: '更多' }).click()
  await page.getByRole('button', { name: '重新转写' }).click()
  await page.getByRole('button', { name: '开始', exact: true }).click()
  await expect(page.locator('.job')).toBeVisible()
  await expect(page.locator('.job')).toHaveCount(0, { timeout: 200000 })
  expect(await said(page)).toMatch(/五大.?往事/)
  expect(await people(page)).toHaveLength(4)
  await context.close()

  const again = await browser({ dir })
  await open(again.page)
  await again.page.locator('.records .record').first().click()
  await expect(again.page.locator('.voices .chip.who:not(.me):not(.none)')).toHaveCount(4)
  await go(again.page, '模型和数据')
  for (const f of [saved, '../Tests/fixtures/folder-export/session.json', '../linux/tests/mac-fixes-session.json']) {
    const [c] = await Promise.all([again.page.waitForEvent('filechooser'), again.page.getByRole('button', { name: '选文件', exact: true }).click()])
    await c.setFiles(f)
    await again.page.waitForTimeout(800)
  }
  await again.page.getByText('产品路线评审').first().click()
  await expect(again.page.locator('.line-view').first()).toBeVisible()
  await shot(again.page, 'mac-session')
  await again.context.close()
})

test('热词开和关的实际识别结果', async () => {
  const files = ['a1.wav', 'a3.wav', 'a4.wav', 'a5.wav', 'b1.wav', 'b2.wav']
  needs(...files)
  const { context, page } = await browser()
  await open(page)
  const out: Record<string, string[]> = { on: [], off: [] }
  for (const mode of ['on', 'off']) {
    await go(page, '词库')
    const sw = page.getByRole('switch', { name: '识别时优先听成这些词' })
    if ((await sw.getAttribute('aria-checked') === 'true') !== (mode === 'on')) await sw.click()
    if (mode === 'on') { await page.getByLabel('新词').fill('敞口、压降、拨备'); await page.getByRole('button', { name: '添加', exact: true }).click(); await shot(page, 'words') }
    for (const f of files) { await importAudio(page, audio(f)); out[mode].push(await page.evaluate(() => { const a = (globalThis as unknown as { cicada: { current: { lines: { src: string }[] } } }).cicada; return a.current.lines.map(l => l.src).join('') })) }
  }
  files.forEach((f, i) => console.log(`${f}\n  关 ${out.off[i]}\n  开 ${out.on[i]}`))
  const hits = (list: string[]) => ['珠海华发', '大横琴', '敞口', 'REITs', 'iRisk', '恒生O32', '保险资产管理'].reduce((n, w) => n + list.join('').split(w).length - 1, 0)
  expect(hits(out.on)).toBeGreaterThan(hits(out.off))
  await context.close()
})

test('不同录音之间认出同一个人，没登记的人不乱认', async () => {
  const dir = 'sr-data-main'
  const enrol = `${dir}/enroll/leijun-sr-1.wav`
  needs(enrol)
  const { context, page } = await browser()
  await open(page)
  await go(page, '声纹')
  await page.getByRole('switch', { name: '跨会议认人' }).click()
  await importAudio(page, audio(enrol))
  const ask = page.getByRole('form', { name: '确认说话人' })
  await ask.getByLabel('说话人 1 的姓名').fill('雷军')
  await ask.getByText('说话人已同意，记住声音').first().click()
  await ask.getByRole('button', { name: '确认' }).click()
  await expect(ask).toHaveCount(0)
  const seen: Record<string, string> = {}
  for (const f of ['leijun-test-sr-1', 'leijun-test-sr-2', 'liudehua-test-sr-1', 'fangjun-test-sr-1']) { await importAudio(page, audio(`${dir}/test/${f}.wav`)); seen[f] = (await people(page)).join('、') }
  await importAudio(page, audio('0-four-speakers-zh.wav'))
  seen.four = (await people(page)).join('、')
  expect(seen['leijun-test-sr-1']).toContain('雷军')
  expect(seen['leijun-test-sr-2']).toContain('雷军')
  expect(seen['liudehua-test-sr-1']).not.toContain('雷军')
  expect(seen['fangjun-test-sr-1']).not.toContain('雷军')
  expect(seen.four.split('雷军')).toHaveLength(2)
  await shot(page, 'voiceprint')
  await go(page, '声纹')
  await shot(page, 'voices')
  await context.close()
})

test('M4A 导入，中文英文都不用选语言', async () => {
  const { context, page } = await browser()
  await open(page)
  await importAudio(page, '../Resources/sample/sample.m4a')
  const text = await said(page)
  expect(text).toMatch(/[a-z]{4,} [a-z]{3,}/)
  await importAudio(page, '../site/audio/meeting-zh.m4a')
  expect(await said(page)).toMatch(/[\u4e00-\u9fff]{6}/)
  await context.close()
})

test('导入 MP3、AAC、WebM、OGG、FLAC', async () => {
  const files = ['fmt.mp3', 'fmt.aac', 'fmt.webm', 'fmt.ogg', 'fmt.flac']
  needs(...files)
  const { context, page } = await browser()
  await open(page)
  for (const f of files) {
    await importAudio(page, audio(f))
    expect(await said(page), f).toContain('今天我们讨论保险资产管理的信用风险问题')
    expect(await page.locator('.play-bar').innerText(), f).toMatch(/00:1\d/)
  }
  await context.close()
})

test('一小时录音，八个人', async () => {
  test.setTimeout(3600000)
  test.skip(!process.env.LONG, '设 LONG=1 才跑')
  needs('long-8-speakers-en.wav')
  const { context, page } = await browser()
  await open(page)
  const t = Date.now()
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.locator('.side-end').getByRole('button', { name: '导入' }).click()])
  await chooser.setFiles(audio('long-8-speakers-en.wav'))
  await expect(page.locator('.job')).toBeVisible()
  await expect(page.locator('.job')).toHaveCount(0, { timeout: 3000000 })
  const n = await page.locator('.line-view').count()
  console.log(`用了 ${((Date.now() - t) / 60000).toFixed(1)} 分钟，${n} 段`)
  expect(n).toBeGreaterThan(300)
  expect(await people(page)).toHaveLength(8)
  await page.reload()
  await page.locator('.records .record').first().click()
  await expect(page.locator('.line-view')).toHaveCount(n)
  await context.close()
})
