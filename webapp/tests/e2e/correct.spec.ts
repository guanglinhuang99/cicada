import { writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test, type Page } from '@playwright/test'
import { browser, lines, open, shot } from './kit.ts'

const meeting = (id: string, title: string, said: string[], summary: string, todos: object[] = []) => ({
  id, title, renamed: true, startedAt: `2026-12-${id.slice(6, 8)}T06:00:00Z`, endedAt: `2026-12-${id.slice(6, 8)}T06:20:00Z`, hasAudio: false, voiceNames: { 0: '李强' }, web: { tracks: ['remote'], confirmed: true },
  lines: said.map((src, i) => ({ id: `l${i}`, t: 5 + i * 60, speaker: 'them', voice: 0, src, srcLang: 'zh-CN', dstLang: 'en' })),
  notes: { title, summary, final: true, covered: said.length, topics: [], conclusions: [], todos, terms: [] },
})
const NOW = meeting('20261230-140000', '四季度评审', ['先看场口有多大，市场变化很快。', '李强说场口要压降，场口不能再加。', '长口集中在三家。', '这个窗户先关上。'], '会议讨论了场口。', [{ text: '压降场口', owner: '李强', due: '周五', support: 1, t: 65 }, { text: '更新限额', owner: '陈晨', support: 1, t: 125 }])
const OLD = meeting('20261215-140000', '三季度评审', ['上次的场口没有变化。'], '讨论了场口。', [{ text: '联系评估机构', owner: '陈晨', support: 1, t: 5 }])

async function load(page: Page, phone = false): Promise<void> {
  const files = [NOW, OLD].map(m => { const f = join(tmpdir(), `miuji-${process.pid}-${m.id}.json`); writeFileSync(f, JSON.stringify(m)); return f })
  for (const f of files) {
    if (phone) await page.getByRole('button', { name: '会议列表' }).click()
    const [c] = await Promise.all([page.waitForEvent('filechooser'), page.locator('.side-end').getByRole('button', { name: '导入' }).click()])
    await c.setFiles(f)
    await expect(page.locator('.toast')).toContainText('导入了 1 场会议')
    await page.locator('.toast').getByRole('button', { name: '关闭' }).click()
  }
  if (phone) await page.getByRole('button', { name: '会议列表' }).click()
  await page.locator('.records .record', { hasText: '四季度评审' }).click()
  if (phone) await page.getByRole('tab', { name: /文字记录/ }).click()
  await expect(page.locator('.line-view')).toHaveCount(4)
}
const start = async (o: { width?: number; height?: number; dark?: boolean; phone?: boolean } = {}) => { const b = await browser(o); await open(b.page); await b.page.evaluate(() => (globalThis as unknown as { cicada: { set(x: unknown): void } }).cicada.set({ engine: 'local', ai: { baseUrl: '', key: '', model: '' }, asrApi: { baseUrl: '', key: '', model: '' } })); await load(b.page, o.phone); return b }
const change = async (page: Page, n: number, text: string) => { await page.locator('.line-view').nth(n).hover(); await page.locator('.line-view').nth(n).getByRole('button', { name: '修改文字' }).click(); await page.getByLabel('修改这段文字').fill(text) }

test('改一个听错的字：选哪些一起改，记住后下次自动改，可以一次撤销', async () => {
  const { context, page } = await start()
  await change(page, 0, '先看敞口有多大，市场变化很快。')
  const box = page.locator('.spread')
  await expect(box.getByRole('group', { name: '这场会议里别的「场口」也改成「敞口」' }).locator('li')).toHaveCount(2)
  const near = box.getByRole('group', { name: '读音相近，可能也是「敞口」' })
  await expect(near.locator('li')).toHaveCount(1)
  await expect(near.locator('li input')).not.toBeChecked()
  await near.locator('li input').check()
  const other = box.getByRole('group', { name: '其他会议里的「场口」' })
  await expect(other).toContainText('三季度评审')
  await other.locator('li input').check()
  await expect(box.getByLabel('记住：以后把「场口」「长口」自动改成「敞口」')).toBeChecked()
  await shot(page, 'correct')
  await page.getByRole('button', { name: '保存' }).click()
  await expect(page.locator('.toast')).toContainText('已改 8 处，涉及 2 场会议，已记住「敞口」')
  expect(await lines(page)).toEqual(['先看敞口有多大，市场变化很快。', '李强说敞口要压降，敞口不能再加。', '敞口集中在三家。', '这个窗户先关上。'])
  await expect(page.locator('.notes-side')).toContainText('会议讨论了敞口。')
  const settled = () => page.evaluate(() => { const c = (globalThis as unknown as { cicada: { fixes: { settle(l: unknown): { fixes?: { to: string }[] } } } }).cicada; return c.fixes.settle({ id: 'x', src: '新的场口', t: 0 }).fixes?.map(f => f.to) })
  expect(await settled()).toEqual(['敞口'])
  await page.locator('.records .record', { hasText: '三季度评审' }).click()
  await expect(page.locator('.line-view')).toHaveCount(1)
  await expect(page.locator('.line-view').first()).toContainText('上次的敞口没有变化')
  await page.locator('.toast').getByRole('button', { name: '撤销' }).click()
  await expect(page.locator('.line-view').first()).toContainText('上次的场口没有变化')
  await page.locator('.records .record', { hasText: '四季度评审' }).click()
  await expect(page.locator('.line-view').first()).toContainText('场口')
  await expect(page.locator('.notes-side')).toContainText('会议讨论了场口。')
  expect(await settled()).toBeUndefined()
  await context.close()
})

test('手机上：改写句子不提示，不勾就只改这一处', async () => {
  const { context, page } = await start({ width: 390, height: 780, dark: true, phone: true })
  await change(page, 3, '这个窗户先不关。')
  await expect(page.locator('.spread')).toHaveCount(0)
  await page.getByRole('button', { name: '取消' }).click()
  await change(page, 0, '先看敞口有多大，市场变化很快。')
  const same = page.locator('.spread').getByRole('group', { name: '这场会议里别的「场口」也改成「敞口」' })
  await expect(same).toBeVisible()
  await same.scrollIntoViewIfNeeded()
  await shot(page, 'correct-phone')
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  await same.locator('label').first().click()
  await page.getByLabel(/^记住/).uncheck()
  await page.getByRole('button', { name: '保存' }).click()
  await expect(page.locator('.toast')).toContainText('已改 1 处')
  expect(await lines(page)).toEqual(['先看敞口有多大，市场变化很快。', ...NOW.lines.slice(1).map(l => l.src)])
  await context.close()
})

test('在纪要里改对了，会问别处要不要一起改', async () => {
  const { context, page } = await start()
  const side = page.locator('.notes-side')
  await side.getByRole('button', { name: '改纪要' }).click()
  await side.getByLabel('摘要').fill('会议讨论了敞口。')
  await side.getByRole('button', { name: '完成' }).click()
  const ask = page.getByRole('dialog', { name: '这些地方也一起改吗？' })
  await expect(ask).toContainText('纪要')
  await page.waitForTimeout(700)
  await shot(page, 'correct-notes')
  await ask.getByRole('button', { name: '一起改' }).click()
  await expect(side).toContainText('压降敞口')
  await expect(page.locator('.line-view').nth(1)).toContainText('李强说敞口要压降，敞口不能再加。')
  await side.getByRole('button', { name: '改纪要' }).click()
  await side.getByLabel('摘要').fill('会议谈到了敞口。')
  await side.getByRole('button', { name: '完成' }).click()
  await expect(ask).toHaveCount(0)
  await context.close()
})

test('全文替换用同一张清单', async () => {
  const { context, page } = await start()
  await page.getByRole('button', { name: '更多' }).click()
  await page.getByRole('button', { name: '全文替换' }).click()
  const d = page.getByRole('dialog', { name: '全文替换' })
  await d.getByLabel('把').fill('三家')
  await d.getByLabel('换成').fill('四家')
  await expect(d.getByText('记住：')).toHaveCount(0)
  await d.getByRole('button', { name: '替换' }).click()
  await expect(page.locator('.line-view').nth(2)).toContainText('长口集中在四家。')
  await context.close()
})

test('各场会议的待办汇总在一处', async () => {
  const { context, page } = await start()
  await page.getByRole('button', { name: '待办 3' }).click()
  const all = page.locator('.todos')
  await expect(all.locator('.todo')).toHaveCount(3)
  await shot(page, 'todos')
  await all.getByLabel('负责人').selectOption('陈晨')
  await expect(all.locator('.todo')).toHaveCount(2)
  await all.getByRole('checkbox', { name: '做完了：联系评估机构' }).click()
  await expect(page.getByRole('button', { name: '待办 2' })).toBeVisible()
  await expect(all.locator('.todo')).toHaveCount(2)
  await all.getByRole('button', { name: '已完成' }).click()
  await expect(all.locator('.todo')).toHaveCount(1)
  await page.reload()
  await page.getByRole('button', { name: '待办 2' }).click()
  await all.getByText('压降场口').click()
  await expect(page.locator('.line-view.flash, .flash')).toContainText('李强说场口要压降')
  await context.close()
})
