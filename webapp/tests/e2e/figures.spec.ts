import { writeFileSync } from 'node:fs'
import { expect, test } from '@playwright/test'
import { browser, open, shot } from './kit.ts'

const line = (id: string, t: number, src: string) => ({ id, t, speaker: 'them', voice: 0, src, srcLang: 'zh-CN', dstLang: 'en' })
const SESSION = {
  id: '20261106-140000', title: '系统切换复盘', renamed: true, startedAt: '2026-11-06T06:00:00Z', endedAt: '2026-11-06T06:20:00Z', hasAudio: false,
  lines: [line('a', 12, '这次切换晚了两周，主要是历史数据没有核对完。'), line('b', 95, '供应商的接口改了两次，我们每次都要重新联调。'), line('c', 180, '测试环境和正式环境不一样，问题到最后才发现。'), line('d', 300, '下周先把差异清单发出来。')],
  notes: {
    summary: '复盘系统切换延期两周的原因，确定先补齐历史数据核对。', conclusions: [{ text: '先核对历史数据，再安排切换', support: 1, t: 12 }], todos: [{ text: '并行运行期间每天比对两边的估值表，有差异当天说明原因', owner: '估值团队', due: '月底', support: 1, t: 300 }, { text: '发出差异清单', owner: '运营部', due: '下周三', support: 1, t: 300 }, { text: '整理接口变更记录', support: 0 }, { text: '约供应商确认接口不再改', owner: '张敏', due: '11月11日', support: 1, t: 95 }], terms: [], covered: 4, final: true,
    topics: [
      { start: 12, title: '切换延期的原因', summary: '切换比计划晚了两周，会上逐条分析了原因。', points: ['历史持仓有 37 笔差异没有解释清楚'], pointTimes: [12], fishbone: { question: '系统切换为什么晚了两周', branches: [
        { label: '历史数据没核对完', detail: '37 笔持仓差异要运营部和估值团队逐条确认，比预计多用了 6 个工作日', t: 12, support: 1 }, { label: '接口反复改', detail: '供应商改了两次格式，每次都要重新联调', t: 95, support: 1 },
        { label: '测试环境不一致', detail: '问题到上线前才发现', t: 180, support: 1 }, { label: '人手不足', detail: '', support: 0 }, { label: '审批', detail: '跨部门审批排队', t: 300, support: 1 }] } },
      { start: 300, title: '后续安排', summary: '先发差异清单。', points: [], pointTimes: [] },
    ],
  },
}

test('纪要配图：鱼骨图、待办时间线和一页图，各种窗口和深浅色、点回原话、改字、导出', async () => {
  const { context, page } = await browser()
  await open(page)
  const file = test.info().outputPath('session.json')
  writeFileSync(file, JSON.stringify(SESSION))
  await page.getByRole('button', { name: '设置', exact: true }).click()
  await page.getByRole('button', { name: '模型和数据' }).click()
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.getByRole('button', { name: '选文件', exact: true }).click()])
  await chooser.setFiles(file)
  await page.getByText('系统切换复盘').first().click()
  const fish = page.locator('.fish:visible')
  for (const [name, width, height] of [['wide', 1720, 960], ['laptop', 1280, 720], ['tablet', 900, 1100], ['phone', 390, 844]] as const) for (const theme of ['light', 'dark'] as const) {
    await page.setViewportSize({ width, height })
    await page.emulateMedia({ colorScheme: theme })
    if (width < 1120) await page.getByRole('tab', { name: '纪要' }).click()
    await expect(fish).toBeVisible()
    await fish.scrollIntoViewIfNeeded()
    await page.waitForTimeout(400)
    const boxes = await fish.locator('li').evaluateAll(all => all.map(e => { const r = e.getBoundingClientRect(); return { l: r.left, r: r.right, t: r.top, b: r.bottom, cut: e.firstElementChild!.scrollWidth > e.clientWidth + 1 } }))
    expect(boxes, name).toHaveLength(5)
    for (const [i, a] of boxes.entries()) { expect(a.l >= 0 && a.r <= width && !a.cut, name).toBe(true); for (const b of boxes.slice(i + 1)) expect(a.r <= b.l || b.r <= a.l || a.b <= b.t || b.b <= a.t, name).toBe(true) }
    await shot(page, `fish-${name}-${theme}`)
    const times = page.locator('.times:visible')
    await times.scrollIntoViewIfNeeded()
    await expect(times.locator('h5')).toHaveText(['11月11日 周三', '月底', '没说期限'])
    expect(await times.evaluate(e => e.scrollWidth <= e.clientWidth + 1), name).toBe(true)
    await shot(page, `times-${name}-${theme}`)
  }
  await page.setViewportSize({ width: 1360, height: 860 })
  await page.locator('.times:visible').getByRole('checkbox', { name: '做完了：发出差异清单' }).click()
  await expect(page.locator('.times:visible .done')).toHaveText(/发出差异清单/)
  await page.emulateMedia({ colorScheme: 'light' })
  await expect(fish.locator('.thin')).toHaveCount(1)
  await fish.getByRole('button', { name: /接口反复改/ }).click()
  await page.getByRole('button', { name: '改纪要' }).filter({ visible: true }).click()
  await page.getByLabel('议题 1 的鱼骨图问题').fill('为什么延期')
  await page.getByLabel('议题 1 的原因 4', { exact: true }).fill('人手少')
  await shot(page, 'fish-edit')
  await page.getByRole('button', { name: '完成' }).click()
  await page.keyboard.press('Escape')
  await expect(fish.locator('figcaption')).toHaveText('为什么延期')
  await expect(fish).toContainText('人手少')
  for (const [name, ext] of [[/^Word/, 'docx'], [/^网页文件/, 'html']] as const) {
    await page.getByRole('button', { name: '导出', exact: true }).click()
    const [saved] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name }).click()])
    await saved.saveAs(`test-results/fish.${ext}`)
  }
  await page.getByRole('button', { name: '导出', exact: true }).click()
  await page.getByRole('button', { name: /^一页图/ }).click()
  const box = page.getByRole('dialog', { name: '一页图' })
  await expect(box.locator('img')).toBeVisible()
  await expect(box.getByRole('checkbox')).toHaveCount(5)
  await expect(box.locator('.alert')).toContainText('人手少；整理接口变更记录')
  const size = () => box.locator('img').evaluate((e: HTMLImageElement) => [e.naturalWidth, e.naturalHeight])
  const [width, height] = await size()
  expect(width).toBe(1400)
  await shot(page, 'one-page')
  await box.getByRole('button', { name: '复制图片' }).click()
  await expect(box.getByRole('button', { name: '已复制' })).toBeVisible()
  expect(await page.evaluate(async () => (await navigator.clipboard.read())[0].types)).toContain('image/png')
  const [picture] = await Promise.all([page.waitForEvent('download'), box.getByRole('button', { name: '保存图片' }).click()])
  expect(picture.suggestedFilename()).toMatch(/系统切换复盘.*\.png$/)
  await picture.saveAs('test-results/one-page-file.png')
  await box.getByRole('checkbox', { name: '原因分析' }).uncheck()
  await expect(box.locator('.alert')).not.toContainText('人手少')
  await expect(box.getByRole('button', { name: '复制图片' })).toBeVisible()
  await expect.poll(async () => (await size())[1]).toBeLessThan(height)
  await page.setViewportSize({ width: 390, height: 844 })
  await page.emulateMedia({ colorScheme: 'dark' })
  await box.getByRole('checkbox', { name: '议题' }).check()
  await page.waitForTimeout(500)
  await shot(page, 'one-page-phone')
  await context.close()
  const plain = await browser({ dark: true, width: 390 })
  await plain.page.goto(`file://${process.cwd()}/test-results/fish.html`)
  await expect(plain.page.locator('figure li')).toHaveCount(5)
  await shot(plain.page, 'fish-html-phone-dark')
  await plain.page.setViewportSize({ width: 1000, height: 900 })
  await plain.page.emulateMedia({ colorScheme: 'light' })
  await plain.page.screenshot({ path: 'test-results/fish-html.png', fullPage: true })
  await plain.context.close()
})

test('自定义模板的纪要也能做成一页图，长句和表格不溢出', async () => {
  const { context, page } = await browser()
  await open(page)
  const long = '请运营部会同估值团队逐笔核对历史持仓差异并形成书面说明，差异原因、处理方式和责任人都要写清楚，'.repeat(3)
  const part = (title: string, style: string, more = {}) => ({ title, style, guide: '', ...more })
  const layout = { title: '纪要', head: ['会议时间', '主持人'], foot: [], number: 'cn', parts: [part('会议内容', 'cn'), part('风险清单', 'table', { columns: ['序号', '主体', '措施'] }), part('后续工作', 'text', { todo: true })] }
  const item = (text: string, more = {}) => ({ text, support: 1, ...more })
  const notes = { summary: '摘要', heading: '风险管理委员会会议纪要', info: { 会议时间: '2026年11月6日' }, layout, topics: [], conclusions: [], terms: [], covered: 4, final: true, todos: [item('报送名单', { owner: '说话人1', due: '周五' })], sections: [{ title: '会议内容', items: [item(long), item('LongEnglishWordWithoutAnySpaces'.repeat(6))] }, { title: '风险清单', items: [item('甲', { cells: ['1', '甲公司 & <乙>', long] })] }] }
  const file = test.info().outputPath('session.json')
  writeFileSync(file, JSON.stringify({ ...SESSION, id: '20261106-150000', notes }))
  await page.getByRole('button', { name: '设置', exact: true }).click()
  await page.getByRole('button', { name: '模型和数据' }).click()
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.getByRole('button', { name: '选文件', exact: true }).click()])
  await chooser.setFiles(file)
  await page.getByText('系统切换复盘').first().click()
  await page.getByRole('button', { name: '导出', exact: true }).click()
  await page.getByRole('button', { name: /^一页图/ }).click()
  const box = page.getByRole('dialog', { name: '一页图' })
  await expect(box.getByRole('checkbox')).toHaveCount(3)
  await expect(box.locator('.alert')).toContainText('先在文字记录里改成人名')
  const [picture] = await Promise.all([page.waitForEvent('download'), box.getByRole('button', { name: '保存图片' }).click()])
  await picture.saveAs('test-results/one-page-form.png')
  await context.close()
})
