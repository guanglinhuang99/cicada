import { readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test, type BrowserContext, type Page } from '@playwright/test'
import { browser, needs, open, shot } from './kit.ts'

type Said = [t: number, voice: number, text: string]
const line = ([t, voice, src]: Said) => ({ id: `l${t}`, t, speaker: 'them', voice, src, srcLang: 'zh-CN', dstLang: 'en' })
const none = { topics: [], conclusions: [], terms: [], final: true }
const FIRST = {
  id: '20261203-100000', title: '风险周会', renamed: true, startedAt: '2026-12-03T02:00:00Z', endedAt: '2026-12-03T02:30:00Z', hasAudio: false,
  voiceNames: { 0: '张敏', 1: '李文博' }, web: { tracks: ['remote'], confirmed: true },
  lines: ([[5, 0, '今天先说远山租赁的敞口，现在是两千六百万。'], [20, 1, '上限还是按三千万控制，超过要上会。'], [35, 0, '好，敞口明细表我下周三之前发给大家。'], [50, 1, '托管行那边我来约，争取下周见一次。'], [70, 0, '久期口径到底按哪天算，今天先不定，等系统那边确认。'], [90, 1, '还有压力测试的模板，我更新一下。']] as Said[]).map(line),
  notes: { ...none, covered: 6, summary: '讨论远山租赁的敞口和上限。', conclusions: [{ text: '敞口上限按三千万控制', support: 1, t: 20 }], todos: [{ text: '发敞口明细表', owner: '张敏', due: '下周三', support: 1, t: 35 }, { text: '约托管行见面', owner: '李文博', due: '下周', support: 1, t: 50 }, { text: '更新压力测试模板', owner: '李文博', support: 1, t: 90 }], sections: [{ title: '遗留问题', items: [{ text: '久期口径按哪天算', support: 1, t: 70 }] }] },
}
const SECOND = {
  id: '20261210-100000', title: '风险周会', renamed: true, startedAt: '2026-12-10T02:00:00Z', endedAt: '2026-12-10T02:30:00Z', hasAudio: false,
  voiceNames: { 0: '张敏', 1: '李文博' }, web: { tracks: ['remote'], confirmed: true },
  lines: ([[5, 1, '先过一下上周的事，托管行周一已经见过了，材料也给他们了。'], [25, 0, '敞口明细表还差两家的数据，我这周五发出来。'], [45, 1, '敞口上限这次调到三千五百万，会上都同意了。'], [65, 0, '久期口径系统那边确认了，按交割日算。'], [85, 1, '下周再看一下穆清和那边的评级报告。']] as Said[]).map(line),
}
const OTHER = {
  id: '20261211-140000', title: '投资例会', renamed: true, startedAt: '2026-12-11T06:00:00Z', endedAt: '2026-12-11T06:20:00Z', hasAudio: false, web: { tracks: ['remote'], confirmed: true }, voiceNames: { 0: '陈静怡' },
  lines: ([[5, 0, '星河二号的利率定在百分之三点二五。'], [25, 0, '下周二起息，规模五亿。']] as Said[]).map(line),
  notes: { ...none, covered: 2, summary: '星河二号定价。', todos: [], sections: [] },
}

type Cicada = { cicada: { set(x: unknown): void; select(id: string | null): void; get(id: string): { notes?: { todos: { text: string }[] }; web?: { done?: string[]; follow?: { items: { show: string; state: string; note?: string; same?: string }[] } } }; live?: { id: string } } }
const get = (page: Page, id: string) => page.evaluate(x => (globalThis as unknown as Cicada).cicada.get(x), id)
const select = (page: Page, id: string | null) => page.evaluate(x => (globalThis as unknown as Cicada).cicada.select(x), id)

async function load(page: Page, all: object[], phone = false): Promise<void> {
  const paths = all.map((x, i) => { const p = join(tmpdir(), `miuji-ask-${process.pid}-${i}.json`); writeFileSync(p, JSON.stringify(x)); return p })
  for (const p of paths) {
    if (phone) await page.getByRole('button', { name: '会议列表' }).click()
    const [c] = await Promise.all([page.waitForEvent('filechooser'), page.locator('.side-end').getByRole('button', { name: '导入' }).click()])
    await c.setFiles(p)
    await expect(page.locator('.toast')).toContainText('导入了 1 场会议')
    await page.locator('.toast').getByRole('button', { name: '关闭' }).click()
  }
}

async function ai(context: BrowserContext, page: Page, reply: (system: string, user: string) => string | undefined): Promise<void> {
  await context.route('**/chat/completions', async r => {
    const { messages } = r.request().postDataJSON() as { messages: { content: string }[] }
    const content = reply(messages[0].content, messages[1].content)
    await (content === undefined ? r.fulfill({ status: 400, json: { error: { message: '坏了' } } }) : r.fulfill({ json: { choices: [{ message: { content } }] } }))
  })
  await page.evaluate(() => (globalThis as unknown as Cicada).cicada.set({ engine: 'local', ai: { baseUrl: `${location.origin}/v1`, key: '', model: 'x' } }))
}

const number = (user: string, text: string): string => new RegExp(`\\[(\\d+)\\] [^\\n]*${text}`).exec(user)![1]

test('问一场会，点出处回到原话；问所有会议，能打开另一场', async () => {
  const { context, page } = await browser()
  await open(page)
  await ai(context, page, (_, user) => (user.includes('利率') && user.includes('Question: 利率') && !user.includes('百分之三点二五') ? 'NONE' : user.includes('Question: 利率') ? `**3.25%**，陈静怡说的。[${number(user, '百分之三点二五')}]` : user.includes('Question: 坏') ? undefined : user.includes('Question: 没出处') ? '大概是吧。' : `上限是三千万，李文博说超过要上会。[${number(user, '三千万')}]\n- 现在是两千六百万[${number(user, '两千六百万')}]`))
  await load(page, [FIRST, OTHER])
  await select(page, FIRST.id)
  await expect(page.locator('.top h1')).toContainText('风险周会')
  const side = page.locator('.notes-side')
  const ask = async (q: string) => { await side.getByLabel('提问').fill(q); await side.getByLabel('提问').press('Enter') }
  await ask('敞口上限是多少')
  await expect(side.locator('.answer .source')).toHaveText(['00:20', '00:05'])
  await page.waitForTimeout(400)
  await shot(page, 'ask-one')
  await side.locator('.source').first().click()
  await expect(page.locator('.line-view', { hasText: '上限还是按三千万' })).toBeInViewport()
  await ask('利率')
  await expect(side.locator('.answer').first()).toContainText('这场会里没有找到')
  await side.getByRole('button', { name: '在所有会议里找' }).click()
  await expect(side.locator('.answer').first().locator('.source')).toHaveText('12月11日 00:05')
  await side.getByLabel('在哪里找').selectOption('all')
  await ask('利率')
  await expect(side.locator('.answer').first().locator('.source')).toHaveText('12月11日 00:05')
  await ask('没出处')
  await expect(side.locator('.answer').first()).toContainText('没有找到对应的原话')
  await ask('坏')
  await expect(side.locator('.answer').first().getByRole('button', { name: '重试' })).toBeVisible()
  await side.locator('.answer').first().getByRole('button', { name: '去掉这条' }).click()
  await expect(side.locator('.answer')).toHaveCount(4)
  await side.locator('.source', { hasText: '12月11日' }).first().click()
  await expect(page.locator('.top h1')).toContainText('投资例会')
  await context.close()
})

test('左侧的提问页，手机深色', async () => {
  const { context, page } = await browser({ width: 390, height: 780, dark: true })
  await open(page)
  await ai(context, page, (_, user) => `最近一次调到三千五百万，会上都同意了。[${number(user, '三千五百万')}]\n- 12 月 3 日定的是三千万[${number(user, '三千万')}]`)
  await load(page, [FIRST, SECOND], true)
  await page.getByRole('button', { name: '会议列表' }).click()
  await page.locator('.side').getByRole('button', { name: '提问' }).click()
  await expect(page).toHaveTitle('提问 · 喵记')
  await page.getByLabel('提问', { exact: true }).last().fill('敞口上限是多少')
  await page.getByLabel('提问', { exact: true }).last().press('Enter')
  await expect(page.locator('.source')).toHaveText(['12月10日 00:45', '12月3日 00:20'])
  await page.waitForTimeout(500)
  await shot(page, 'ask-phone')
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  await page.locator('.source').first().click()
  await expect(page.locator('.line-view', { hasText: '三千五百万' })).toBeInViewport()
  await context.close()
})

const NOTES = JSON.stringify({ title: '风险周会', summary: '敞口上限调到三千五百万。', topics: [{ start: 5, title: '敞口', summary: '上限调高', points: [], evidence: ['L3'] }], conclusions: [{ text: '上限调到三千五百万', evidence: ['L3'] }], todos: [{ text: '周五发出敞口明细表', owner: '张敏', due: '周五', evidence: ['L2'] }], terms: [], sections: [{ title: '遗留问题', items: [] }] })
const FOLLOW = JSON.stringify({ items: [{ id: 'P1', state: 'open', note: '还差两家的数据，周五发', evidence: ['L2'], same: 'N1' }, { id: 'P2', state: 'done', note: '周一已经见过', evidence: ['L1'], same: null }, { id: 'P4', state: 'done', note: '按交割日算', evidence: ['L4'], same: null }] })

test('同一系列的会：会后写明上次的事做完没有，打勾两边同步，待办不重复', async () => {
  const { context, page } = await browser()
  await open(page)
  await ai(context, page, system => (system.includes('left open at an earlier meeting') ? FOLLOW : NOTES))
  await load(page, [FIRST, SECOND])
  await select(page, SECOND.id)
  const side = page.locator('.notes-side')
  await side.getByRole('button', { name: '生成纪要' }).click()
  await expect(side.locator('.follow li')).toHaveCount(4)
  await expect(side.locator('.fate b')).toHaveText(['没完成', '已完成', '没提到', '已定'])
  await expect(side.getByRole('heading', { name: '遗留问题' })).toHaveCount(0)
  await side.locator('.follow').scrollIntoViewIfNeeded()
  await page.waitForTimeout(900)
  await shot(page, 'follow')
  expect((await get(page, FIRST.id)).web?.done).toEqual(['约托管行见面', '久期口径按哪天算'])
  await page.locator('.all-todos').first().click()
  await expect(page.locator('.todos .what')).toHaveText(['周五发出敞口明细表', '更新压力测试模板'])
  await page.locator('.todos .tick').first().click()
  expect((await get(page, FIRST.id)).web?.done).toContain('发敞口明细表')
  await select(page, SECOND.id)
  await page.locator('.record', { hasText: '风险周会' }).first().click()
  await expect(side.locator('.fate b')).toHaveText(['已完成', '已完成', '没提到', '已定'])
  await side.locator('.follow .tick').nth(1).click()
  expect((await get(page, FIRST.id)).web?.done).not.toContain('约托管行见面')
  await side.getByRole('button', { name: '重新生成纪要' }).click()
  await expect(side.locator('.follow li')).toHaveCount(4)

  await page.getByRole('button', { name: '更多' }).click()
  await page.getByRole('button', { name: '接着哪场会' }).click()
  await expect(page.getByRole('dialog').getByLabel('接着哪场会')).toHaveValue(FIRST.id)
  await page.getByRole('dialog').getByLabel('接着哪场会').selectOption('')
  await page.getByRole('dialog').getByRole('button', { name: '确定' }).click()
  await expect(side.locator('.follow')).toHaveCount(0)
  await context.close()
})

test('上次留下的事能直接改，改完导出的是新的，能撤销', async () => {
  const { context, page } = await browser()
  await open(page)
  await ai(context, page, system => (system.includes('left open at an earlier meeting') ? FOLLOW : NOTES))
  await load(page, [FIRST, SECOND])
  await select(page, SECOND.id)
  const side = page.locator('.notes-side')
  await side.getByRole('button', { name: '生成纪要' }).click()
  await expect(side.locator('.follow li')).toHaveCount(4)
  await side.getByRole('button', { name: '改纪要' }).click()
  const field = (name: string) => side.getByLabel(name, { exact: true })
  await field('上次留下的事第 1 条').fill('发两家的敞口明细表')
  await field('上次留下的事第 1 条的进展').fill('周五下班前发')
  await side.getByRole('button', { name: '删除上次留下的事第 3 条' }).click()
  await side.getByRole('button', { name: '上次留下的事加一条' }).click()
  await page.keyboard.type('补一份说明')
  await page.waitForTimeout(500)
  await shot(page, 'edit-follow')
  await side.getByRole('button', { name: '完成' }).click()
  await expect(side.locator('.follow .what')).toHaveText(['发两家的敞口明细表', '约托管行见面', '久期口径按哪天算', '补一份说明'])
  await page.waitForTimeout(1500)
  await page.reload()
  await page.locator('.record', { hasText: '12月10日' }).click()
  await expect(side.locator('.follow li').first()).toContainText('周五下班前发')
  await page.getByRole('button', { name: '导出' }).click()
  const [file] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: /Markdown/ }).click()])
  expect(readFileSync(await file.path(), 'utf8')).toContain('发两家的敞口明细表（张敏，下周三）：没完成，周五下班前发')
  await side.getByRole('button', { name: '改纪要' }).click()
  await field('上次留下的事第 2 条').fill('写错了')
  await side.getByRole('button', { name: '撤销全部改动' }).click()
  await expect(side.locator('.follow .what').nth(1)).toHaveText('约托管行见面')
  await page.setViewportSize({ width: 390, height: 844 })
  await page.emulateMedia({ colorScheme: 'dark' })
  await page.getByRole('tab', { name: '纪要' }).click()
  const inline = page.locator('.notes-inline')
  await inline.getByRole('button', { name: '改纪要' }).click()
  await inline.getByLabel('上次留下的事第 1 条', { exact: true }).scrollIntoViewIfNeeded()
  expect(await inline.evaluate(d => [...d.querySelectorAll('*')].filter(e => e.getBoundingClientRect().right > innerWidth).length)).toBe(0)
  await page.waitForTimeout(400)
  await shot(page, 'edit-follow-phone')
  await context.close()
})

test('开会前列出上次留下的事，开会时也看得到，能直接打勾', async () => {
  needs('sample.wav')
  const { context, page } = await browser({ mic: 'sample.wav' })
  await open(page)
  await ai(context, page, () => undefined)
  await load(page, [FIRST, OTHER])
  await select(page, null)
  const last = page.locator('.card.last')
  await expect(last.getByLabel('接着哪场会')).toHaveValue('')
  await page.locator('.fold').click()
  await page.getByLabel('名称').fill('风险周会')
  await expect(last.getByLabel('接着哪场会')).toHaveValue(FIRST.id)
  await expect(last.locator('.what')).toHaveText(['发敞口明细表', '约托管行见面', '更新压力测试模板', '久期口径按哪天算'])
  await page.getByLabel('名称').fill('')
  await expect(last.locator('.what')).toHaveCount(0)
  await last.getByLabel('接着哪场会').selectOption(FIRST.id)
  await expect(page.getByLabel('名称')).toHaveValue('风险周会')
  await last.locator('.tick').nth(2).click()
  await expect(last.locator('li.done .what')).toHaveText(['更新压力测试模板'])
  await last.scrollIntoViewIfNeeded()
  await page.waitForTimeout(700)
  await shot(page, 'last')
  await page.getByText('现场会议').click()
  await page.getByRole('button', { name: '开始听' }).click()
  await expect(page.locator('.live-bar')).toBeVisible({ timeout: 30000 })
  await expect(page.locator('.before .what')).toHaveText(['发敞口明细表', '约托管行见面', '久期口径按哪天算'])
  await page.locator('.before .tick').first().click()
  expect((await get(page, FIRST.id)).web?.done).toEqual(['更新压力测试模板', '发敞口明细表'])
  await page.waitForTimeout(700)
  await shot(page, 'last-live')
  await context.close()
})

test('真实接口：问答有出处，上次的事核对得对', async () => {
  test.skip(!process.env.SITE_SERVER, '需要带服务器地址构建，并设置 SITE_SERVER')
  test.setTimeout(400000)
  const { context, page } = await browser()
  await open(page)
  await load(page, [FIRST, SECOND, OTHER])
  await page.locator('.side').getByRole('button', { name: '提问' }).click()
  const ask = async (q: string) => {
    const t = Date.now()
    await page.locator('.todos').getByLabel('提问').fill(q)
    await page.locator('.todos').getByLabel('提问').press('Enter')
    await expect(page.locator('.answer').first()).toContainText(q)
    await expect(page.locator('.answer').first().getByRole('button', { name: '去掉这条' })).toBeVisible({ timeout: 200000 })
    const text = (await page.locator('.answer').first().innerText()).replace(/\n+/g, ' / ')
    console.log((Date.now() - t) / 1000, text)
    return text
  }
  expect(await ask('敞口上限是多少')).toMatch(/三千五百万|3500/)
  expect(await ask('张敏答应了什么')).toContain('敞口')
  expect(await ask('星河二号的利率是多少')).toMatch(/3\.25%|百分之三点二五/)
  expect(await ask('年会在哪里办')).toContain('没有找到')
  await select(page, SECOND.id)
  await page.locator('.record', { hasText: '风险周会' }).first().click()
  await page.locator('.notes-side').getByRole('button', { name: '生成纪要' }).click()
  await expect(page.locator('.notes-side .follow li')).toHaveCount(4, { timeout: 200000 })
  const { items } = (await get(page, SECOND.id)).web!.follow!
  console.log(JSON.stringify(items.map(i => [i.show, i.state, i.note, i.same])))
  expect(items.map(i => i.state)).toEqual(['open', 'done', 'silent', 'done'])
  await context.close()
})

const CHAT = ['这个流程先走线上审批，纸质材料后面补。', '报表模板跟去年一样，字段顺序别动。', '新同事的账号我找运维开一下。', '供应商那边说周四能来现场。', '会议室下周要装修，换到十二楼。', '培训名单还没收齐，再催一下各部门。', '系统升级放在周末，提前发通知。', '季度总结每个人写一页就够了。']
const long = (day: number, title: string, extra: Said[] = [], renamed = true) => ({
  id: `202611${day}-100000`, title, renamed, startedAt: `2026-11-${day}T02:00:00Z`, endedAt: `2026-11-${day}T03:20:00Z`, hasAudio: false, voiceNames: { 0: '赵一鸣', 1: '孙倩' }, web: { tracks: ['remote'], confirmed: true },
  lines: ([...Array.from({ length: 320 }, (_, i): Said => [i * 14, i % 2, `${CHAT[(i * 5 + day) % CHAT.length]}第${i + 1}项就这样。`]), ...extra] as Said[]).sort((a, b) => a[0] - b[0]).map(line),
  notes: { ...none, covered: 320, summary: `${title}，过了一遍行政和系统事项。`, todos: [] },
})

test('真实接口：很多场长会议里也找得到，换了说法也行', async () => {
  test.skip(!process.env.SITE_SERVER, '需要带服务器地址构建，并设置 SITE_SERVER')
  test.setTimeout(400000)
  const { context, page } = await browser()
  await open(page)
  await load(page, [long(10, '行政例会'), long(12, '系统例会', [[2001, 1, '远山租赁那笔额度，风控说最多给到四千万，再多就得老板签字。']]), long(17, '行政例会'), long(19, '系统例会'), FIRST, SECOND])
  await page.locator('.side').getByRole('button', { name: '提问' }).click()
  for (const [q, want] of [['11 月的会上，远山租赁的敞口上限说的是多少', /四千万|4000/], ['行政例会上谁说过要去日本出差', /没有找到/]] as const) {
    const t = Date.now()
    await page.locator('.todos').getByLabel('提问').fill(q)
    await page.locator('.todos').getByLabel('提问').press('Enter')
    await expect(page.locator('.answer').first()).toContainText(q)
    await expect(page.locator('.answer').first().getByRole('button', { name: '去掉这条' })).toBeVisible({ timeout: 200000 })
    const text = await page.locator('.answer').first().innerText()
    console.log((Date.now() - t) / 1000, text.replace(/\n+/g, ' / '))
    expect(text).toMatch(want)
  }
  await context.close()
})
