import { expect, test, type BrowserContext, type Page } from '@playwright/test'
import { zip } from '../../src/core/zip.ts'
import { browser, needs, open, shot } from './kit.ts'

const slide = (...t: string[]) => `<p:sld><p:cSld>${t.map(x => `<a:p><a:r><a:t>${x}</a:t></a:r></a:p>`).join('')}</p:cSld></p:sld>`
const PPT = { name: '立项材料.pptx', mimeType: '', buffer: Buffer.from(zip([['ppt/slides/slide1.xml', slide('星河二号资产支持计划立项汇报', '汇报人：陈静怡')], ['ppt/slides/slide2.xml', slide('原始权益人为远山融资租赁，托管行为澜沧银行', '用 Halcyon 系统测算久期缺口，规模 12.5 亿元', '下一步由穆清和负责尽调')]])) }
const ICS = { name: '邀请.ics', mimeType: 'text/calendar', buffer: Buffer.from('BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nSUMMARY:星河二号立项会\r\nORGANIZER;CN=王芳:mailto:wf@example.com\r\nATTENDEE;CN=李文博:mailto:lwb@example.com\r\nDESCRIPTION:\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n') }

type Live = { cicada: { live?: { id: string }; set(x: unknown): void; get(id: string): { title: string; web?: { context?: { words: string[]; attendees: string } } } } }
const ai = async (context: BrowserContext, page: Page, wait: number, reply?: object) => {
  await context.route('**/chat/completions', async r => {
    await new Promise(ok => setTimeout(ok, wait))
    await r.fulfill(reply ? { json: { choices: [{ message: { content: JSON.stringify(reply) } }] } } : { status: 400, json: {} }).catch(() => {})
  })
  await page.evaluate(() => (globalThis as unknown as Live).cicada.set({ ai: { baseUrl: `${location.origin}/v1`, key: '', model: 'x' } }))
}
const REPLY = { title: '立项', people: ['陈静怡'], agenda: '立项汇报', background: '讨论星河二号。', words: ['星河二号', '远山融资租赁', 'Halcyon', '没写过的词'] }
const upload = async (page: Page, files: object[]) => {
  const [c] = await Promise.all([page.waitForEvent('filechooser'), page.locator('.papers').getByRole('button', { name: '选择文件' }).click()])
  await c.setFiles(files as never)
}
const chips = (page: Page) => page.locator('.info .chip:not(.add)').allTextContents()

test('放进邀请和 PPT，自动填好会议信息和热词', async () => {
  const { context, page } = await browser()
  await open(page)
  await ai(context, page, 300, REPLY)
  await upload(page, [ICS, PPT])
  await expect(page.locator('.papers')).toContainText('找到 6 个本场热词')
  await expect(page.getByLabel('名称')).toHaveValue('星河二号立项会')
  await expect(page.getByLabel('参会人')).toHaveValue('王芳、李文博、陈静怡')
  expect(await chips(page)).toEqual(['王芳', '李文博', '陈静怡', '星河二号', '远山融资租赁', 'Halcyon'])
  await page.locator('.papers').scrollIntoViewIfNeeded()
  await page.waitForTimeout(600)
  await shot(page, 'prep')
  await context.close()
})

test('粘贴邀请；没有 AI 时按规则找，只供挑选；打不开的文件说清楚', async () => {
  const { context, page } = await browser({ width: 390, height: 780, dark: true })
  await open(page)
  await ai(context, page, 0)
  await page.evaluate(() => navigator.clipboard.writeText('主题: 星河二号立项会\n参会人: 王芳、李文博\n讨论 Halcyon 系统'))
  await page.locator('.papers').getByRole('button', { name: '粘贴文字' }).click()
  await expect(page.getByLabel('名称')).toHaveValue('星河二号立项会')
  expect(await chips(page)).toEqual(['王芳', '李文博'])
  await expect(page.locator('.chip.add', { hasText: 'Halcyon' })).toBeVisible()
  await page.locator('.papers').scrollIntoViewIfNeeded()
  await page.waitForTimeout(600)
  await shot(page, 'prep-phone')
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  await upload(page, [{ name: '邀请.msg', mimeType: '', buffer: Buffer.from('x') }])
  await expect(page.getByRole('alert')).toContainText('全选复制')
  await context.close()
})

test('还在找词时就开始开会，找到后补进这场会；开会中拖进材料也行', async () => {
  needs('sample.wav')
  const { context, page } = await browser({ mic: 'sample.wav' })
  await open(page)
  await ai(context, page, 6000, REPLY)
  await page.getByText('现场会议').click()
  await upload(page, [PPT])
  await expect(page.locator('.papers')).toContainText('可以先开始听')
  await page.getByRole('button', { name: '开始听' }).click()
  await expect(page.locator('.live-bar')).toBeVisible({ timeout: 30000 })
  const now = () => page.evaluate(() => { const a = (globalThis as unknown as Live).cicada; const s = a.get(a.live!.id); return [s.title, s.web?.context?.words.join()] })
  await expect.poll(now, { timeout: 20000 }).toEqual(['立项', '陈静怡,星河二号,远山融资租赁,Halcyon'])
  await page.evaluate(b64 => {
    const d = new DataTransfer()
    d.items.add(new File([Uint8Array.from(atob(b64), c => c.charCodeAt(0))], '邀请.ics'))
    document.querySelector('.shell')!.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: d }))
  }, ICS.buffer.toString('base64'))
  await expect(page.locator('.toast')).toContainText('个本场热词', { timeout: 20000 })
  expect((await now())[1]).toContain('李文博')
  await context.close()
})

test('真实接口：从材料里找出人名和专有词', async () => {
  test.skip(!process.env.SITE_SERVER, '需要带服务器地址构建，并设置 SITE_SERVER')
  test.setTimeout(240000)
  const { context, page } = await browser()
  await open(page)
  const t = Date.now()
  await upload(page, [ICS, PPT])
  await expect(page.locator('.papers')).toContainText('个本场热词', { timeout: 200000 })
  console.log('用时', (Date.now() - t) / 1000, (await chips(page)).join('、'), await page.getByLabel('议程').inputValue(), await page.getByLabel('背景材料').inputValue())
  const all = (await chips(page)).join()
  for (const w of ['王芳', '李文博', '陈静怡', '穆清和', '星河二号', '远山融资租赁', '澜沧银行', 'Halcyon']) expect(all).toContain(w)
  await context.close()
})
