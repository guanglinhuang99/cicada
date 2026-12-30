import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { chromium, expect, test, type Page } from '@playwright/test'
import { readDocx } from '../../src/core/docx.ts'
import { audio, browser, needs, open, shot } from './kit.ts'

const SAID: [number | 'me', string][] = [
  ['me', '人都到齐了，我们开始今天的风险管理委员会，今天两个议题。'], [0, '我先汇报三季度的风险情况，整体可控，三个主体的敞口超过了内部预警线，合计四点二亿。'], [0, '其中西山地产的拨备覆盖率降到百分之一百五十，比上季度低。'],
  ['me', '集中度这个问题要重视，不能再新增了。'], [1, '我同意，建议先压降西山地产的敞口，年底前压到一亿以内。'], ['me', '好，那就这么定，西山地产暂停新增，年底前压降到一亿以内，李强你来牵头。'], [0, '好的，我下周三之前先把系统里的限额更新完。'],
  [1, '第二个议题是北湖项目的展期申请，对方申请展期六个月，利率不变。'], [0, '我有保留意见，抵押物评估是去年的，应该重新评估。'], ['me', '同意展期，但前提是一月十五号之前拿到新的评估报告，这个陈晨负责。'], [1, '可以，我来联系评估机构。'], ['me', '没有别的事就散会。'],
]
const SESSION = {
  id: '20261230-150000', title: '四季度风险管理委员会', renamed: true, startedAt: '2026-12-30T07:00:00Z', endedAt: '2026-12-30T07:38:00Z', hasAudio: false, voiceNames: { 0: '李强', 1: '陈晨', me: '张敏' }, web: { tracks: ['mic', 'remote'], confirmed: true },
  lines: SAID.map(([who, src], i) => ({ id: `l${i}`, t: 20 + i * 180, speaker: who === 'me' ? 'me' : 'them', voice: who === 'me' ? undefined : who, src, srcLang: 'zh-CN', dstLang: 'en' })),
}
const LEARNED = {
  minutes: true, name: '风委会纪要', title: '{公司名称}{年份}年第{次数}次风险管理委员会会议纪要', head: ['会议时间', '会议地点', '参会人员'], table: false, number: 'cn', foot: ['记录人'], rules: '语气正式。',
  parts: [{ title: '会议听取的事项', style: 'cn', guide: '每条写听取了什么、会议认为什么' }, { title: '下一步工作安排', style: 'table', columns: ['序号', '工作事项', '责任人', '完成时限'], todo: true, guide: '列任务' }],
}
const WRITTEN = {
  title: '风险管理委员会', summary: '会议听取了风险汇报。', slots: { 公司名称: null, 年份: '2026', 次数: '4' }, info: { 会议时间: '2026年12月30日（星期三）下午3:00', 会议地点: null, 参会人员: '说话人0、说话人1、说话人2', 记录人: null },
  sections: [{ title: '会议听取的事项', items: [{ text: '会议听取了三季度风险情况的汇报。', evidence: ['L2'] }] }, { title: '下一步工作安排', items: [{ cells: ['', '更新系统限额', '说话人1', '下周三之前'], text: '更新系统限额', evidence: ['L7'] }] }],
}

async function load(page: Page): Promise<void> {
  const file = join(tmpdir(), `miuji-form-${process.pid}.json`)
  writeFileSync(file, JSON.stringify(SESSION))
  const [c] = await Promise.all([page.waitForEvent('filechooser'), page.locator('.side-end').getByRole('button', { name: '导入' }).click()])
  await c.setFiles(file)
  await page.locator('.records .record').first().click()
  await expect(page.locator('.line-view')).toHaveCount(SAID.length)
}

async function give(page: Page, path: string | { name: string; mimeType: string; buffer: Buffer }): Promise<void> {
  const [c] = await Promise.all([page.waitForEvent('filechooser'), page.getByRole('dialog').getByRole('button', { name: /选择文件/ }).click()])
  await c.setFiles(path)
}

async function word(page: Page, to: string): Promise<string> {
  await page.getByRole('button', { name: '导出', exact: true }).click()
  await page.getByText('只要纪要').click()
  const [d] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Word' }).click()])
  await d.saveAs(to)
  return (await readDocx(new Uint8Array(readFileSync(to)))).text
}

test('用以前的纪要做模板：上传、修改、写纪要、打勾、导出、再编辑', async () => {
  const { context, page } = await browser()
  await page.route('**/chat/completions', r => {
    const system = r.request().postDataJSON().messages[0].content as string
    void r.fulfill({ json: { choices: [{ message: { content: JSON.stringify(system.includes('template behind it') ? (r.request().postDataJSON().messages[1].content.includes('发票') ? { minutes: false } : LEARNED) : WRITTEN) } }] } })
  })
  await open(page)
  await page.evaluate(() => { const a = (globalThis as unknown as { cicada: { set(x: unknown): void } }).cicada; a.set({ ai: { baseUrl: 'https://ai.test/v1', key: '', model: 'm' } }) })
  await load(page)
  const side = page.locator('.notes-side')
  await side.getByLabel('纪要模板').selectOption('+')
  const dialog = page.getByRole('dialog')
  const text = (name: string, s: string) => ({ name, mimeType: 'text/plain', buffer: Buffer.from(s) })
  await give(page, text('旧.doc', 'x'))
  await expect(dialog.getByRole('alert')).toContainText('另存为 .docx')
  await give(page, text('空.txt', '短'))
  await expect(dialog.getByRole('alert')).toContainText('几乎没有文字')
  await give(page, text('发票.txt', '发票'.repeat(30)))
  await expect(dialog.getByRole('alert')).toContainText('不像会议纪要')
  await shot(page, 'form-upload')
  await give(page, text('纪要.txt', '某公司风险管理委员会会议纪要，会议时间，会议听取了汇报。'.repeat(3)))
  await expect(dialog.getByLabel('模板名称')).toHaveValue('风委会纪要')
  await expect(dialog.getByText('导出 Word 时用默认字体')).toBeVisible()
  await dialog.getByRole('button', { name: '添加栏目' }).click()
  await dialog.getByLabel('第 3 个栏目的名称').fill('会议听取的事项')
  await expect(dialog.getByRole('alert')).toContainText('有两个栏目都叫')
  await expect(dialog.getByRole('button', { name: '仅保存' })).toBeDisabled()
  await dialog.getByLabel('第 3 个栏目的名称').fill('其他事项')
  await dialog.getByRole('button', { name: '上移' }).nth(2).click()
  await shot(page, 'form-edit')
  await dialog.getByRole('button', { name: '保存并写这场纪要' }).click()
  const paper = side.locator('.paper')
  await expect(paper.locator('h4')).toHaveText(['一、会议听取的事项', '二、其他事项', '三、下一步工作安排'])
  await expect(paper.locator('h2')).toHaveText('（待填）2026年第（待填）次风险管理委员会会议纪要')
  await expect(paper).toContainText('（一）会议听取了')
  await expect(paper).toContainText('张敏、李强、陈晨')
  await expect(paper.locator('tbody tr')).toHaveText('1更新系统限额李强下周三之前')
  await paper.getByRole('checkbox', { name: /更新系统限额/ }).click()
  await expect(paper.getByRole('checkbox', { name: /更新系统限额/ })).toBeChecked()
  await paper.getByText('更新系统限额').click()
  await expect(page.locator('#l-l6')).toHaveClass(/flash/)
  await shot(page, 'form-notes')
  await paper.getByRole('button', { name: '填写会议地点' }).click()
  await page.keyboard.type('三楼会议室')
  await expect(side.getByLabel('参会人员')).toHaveValue('张敏、李强、陈晨')
  await side.getByLabel('纪要标题').fill('某某公司2026年第4次风险管理委员会会议纪要')
  await side.getByLabel('完成时限').fill('1月6日前')
  await shot(page, 'form-fill')
  await side.getByRole('button', { name: '完成', exact: true }).click()
  await expect(paper.locator('h2')).toHaveText('某某公司2026年第4次风险管理委员会会议纪要')
  await expect(paper.getByRole('checkbox', { name: /更新系统限额/ })).toBeChecked()
  await expect(paper.getByRole('button', { name: '填写会议地点' })).toHaveCount(0)
  const doc = await word(page, join(tmpdir(), 'miuji-form.docx'))
  expect(doc).toContain('三楼会议室')
  expect(doc).toContain('一、会议听取的事项')
  expect(doc).toContain('| ☑ | 1 | 更新系统限额 | 李强 | 1月6日前 |')
  await page.reload()
  await page.locator('.records .record').first().click()
  await expect(paper.locator('h4')).toHaveCount(3)
  await expect(side.getByLabel('纪要模板').locator('option:checked')).toHaveText('风委会纪要')
  await page.setViewportSize({ width: 390, height: 844 })
  await page.getByRole('tab', { name: '纪要' }).click()
  await page.waitForTimeout(900)
  await shot(page, 'form-notes-phone')
  await page.getByRole('button', { name: '会议列表' }).click()
  await page.locator('.side-end').getByRole('button', { name: '设置' }).click()
  await page.locator('.settings nav').getByRole('button', { name: 'AI 服务' }).click()
  await page.getByRole('button', { name: '风委会纪要' }).click()
  await page.waitForTimeout(600)
  expect(await dialog.evaluate(d => [...d.querySelectorAll('*')].filter(e => e.getBoundingClientRect().right > innerWidth).length)).toBe(0)
  await shot(page, 'form-edit-phone')
  await page.emulateMedia({ colorScheme: 'dark' })
  await dialog.getByRole('button', { name: '删除', exact: true }).click()
  await expect(page.getByRole('button', { name: '风委会纪要' })).toHaveCount(0)
  await context.close()
})

for (const kind of ['docx', 'pdf'] as const) test(`真实模型：学一份 ${kind} 纪要，再照着写`, async () => {
  test.skip(!process.env.SITE_SERVER, '需要带服务器地址构建，并设置 SITE_SERVER')
  needs('minutes.docx')
  let path = audio('minutes.docx')
  if (kind === 'pdf') {
    const { text } = await readDocx(new Uint8Array(readFileSync(path)))
    const b = await chromium.launch({ channel: process.env.PW_CHANNEL ?? 'chrome' })
    const p = await b.newPage()
    await p.setContent(`<meta charset="utf-8"><body style="font:16px 'Songti SC'">${text.replace(/^\[.*?\] /gm, '').split('\n').map(x => `<p>${x}</p>`).join('')}`)
    path = join(tmpdir(), 'miuji-minutes.pdf')
    writeFileSync(path, await p.pdf({ format: 'A4' }))
    await b.close()
  }
  const { context, page } = await browser({ height: 1000 })
  await open(page)
  await load(page)
  const side = page.locator('.notes-side')
  await side.getByLabel('纪要模板').selectOption('+')
  const t = Date.now()
  await give(page, path)
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByLabel('模板名称').or(dialog.getByRole('alert'))).toBeVisible({ timeout: 600000 })
  await expect(dialog.getByRole('alert')).toHaveCount(0)
  console.log('归纳用时', (Date.now() - t) / 1000)
  await expect(dialog.locator('.parts li')).toHaveCount(kind === 'docx' ? 4 : await dialog.locator('.parts li').count())
  await shot(page, `real-${kind}-edit`)
  await dialog.getByRole('button', { name: '保存并写这场纪要' }).click()
  await expect(side.locator('.paper')).toBeVisible({ timeout: 600000 })
  await expect(side.locator('.busy')).toHaveCount(0, { timeout: 600000 })
  await expect(side.locator('.alert')).toHaveCount(0)
  console.log('写完用时', (Date.now() - t) / 1000)
  await shot(page, `real-${kind}-notes`)
  const template = await page.evaluate(() => (globalThis as unknown as { cicada: { settings: { templates: unknown[] } } }).cicada.settings.templates[0])
  console.log(JSON.stringify(template, null, 1))
  const out = join('test-results', `real-${kind}.docx`)
  const text = await word(page, out)
  console.log(text)
  for (const x of ['远山', '东湖', '孙小满', '赵一鸣', '周正']) { expect(text, `原纪要里的「${x}」不该带进来`).not.toContain(x); expect(JSON.stringify(template), `模板里不该有「${x}」`).not.toContain(x) }
  expect(text).toContain('西山地产')
  expect(text).toContain('张敏')
  expect(text).toMatch(/(2026|（待填）)年第（待填）次/)
  expect(text).not.toMatch(/说话人|你/)
  await context.close()
})
