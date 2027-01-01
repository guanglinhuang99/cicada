import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test, type Page } from '@playwright/test'
import { browser, importAudio, lines, open, shot } from './kit.ts'

test.skip(!process.env.SITE_SERVER || process.platform !== 'darwin', '需要带服务器地址构建，并设置 SITE_SERVER；录音用 macOS 自带的朗读生成')

const SAID: Record<string, [string, string][]> = {
  ja: [['Kyoko', '本日の会議では、来年度の投資計画について話し合います。予算は三億円です。'], ['Tingting', '好的，中方的预算是三千万元，由张敏负责。'], ['Kyoko', '分かりました。契約書は来週の金曜日までに田中が送ります。']],
  ko: [['Yuna', '오늘 회의에서는 내년 투자 계획을 논의하겠습니다. 예산은 삼억 원입니다.'], ['Tingting', '好的，中方的预算是三千万元，由张敏负责。'], ['Yuna', '계약서는 다음 주 금요일까지 김민수 씨가 보내겠습니다.']],
  de: [['Anna', 'Heute besprechen wir den Investitionsplan für das nächste Jahr. Das Budget beträgt drei Millionen Euro.'], ['Tingting', '好的，中方的预算是三千万元，由张敏负责。'], ['Anna', 'Herr Müller schickt den Vertrag bis nächsten Freitag.']],
  en: [['Samantha', "Today we will discuss next year's investment plan. Our budget is three million euros."], ['Tingting', '好的，中方的预算是三千万元，由张敏负责。'], ['Samantha', 'Mister Miller will send the contract by next Friday.']],
  fr: [['Thomas', "Aujourd'hui, nous allons discuter du plan d'investissement pour l'année prochaine. Le budget est de trois millions d'euros."], ['Tingting', '好的，中方的预算是三千万元，由张敏负责。'], ['Thomas', 'Monsieur Dupont enverra le contrat avant vendredi prochain.']],
}
const WORDS: Record<string, string[]> = { ja: ['投資計画', '契約書'], ko: ['투자', '계약서'], de: ['Investitionsplan', 'Vertrag'], en: ['investment', 'contract'], fr: ['investissement', 'contrat'] }
const BUDGET: Record<string, RegExp> = { ja: /[3三] ?[亿億] ?日元/, ko: /[3三] ?亿元? ?韩[元币]/, de: /(300|三百) ?万欧元/, en: /(300|三百) ?万欧元/, fr: /(300|三百) ?万欧元/ }
const NAMES: Record<string, string> = { ja: '日语', ko: '韩语', de: '德语', en: '中文和英文', fr: '法语' }

const dir = mkdtempSync(join(tmpdir(), 'cicada-say-'))
function audio(lang: string): string {
  const parts = [Buffer.alloc(32000)]
  for (const [i, [voice, text]] of SAID[lang].entries()) {
    const f = join(dir, `${lang}-${i}.wav`)
    execFileSync('say', ['-v', voice, '-o', f, '--data-format=LEI16@16000', text])
    const b = readFileSync(f)
    parts.push(b.subarray(b.indexOf('data') + 8), Buffer.alloc(32000 * 0.3))
  }
  const pcm = Buffer.concat([...parts, Buffer.alloc(64000)])
  const head = Buffer.alloc(44)
  head.write('RIFF', 0); head.writeUInt32LE(36 + pcm.length, 4); head.write('WAVEfmt ', 8); head.writeUInt32LE(16, 16); head.writeUInt16LE(1, 20); head.writeUInt16LE(1, 22)
  head.writeUInt32LE(16000, 24); head.writeUInt32LE(32000, 28); head.writeUInt16LE(2, 32); head.writeUInt16LE(16, 34); head.write('data', 36); head.writeUInt32LE(pcm.length, 40)
  const out = join(dir, `${lang}.wav`)
  writeFileSync(out, Buffer.concat([head, pcm]))
  return out
}

interface Row { src: string; srcLang: string; dst?: string; dstLang: string; fixes?: object[] }
const rows = (page: Page) => page.evaluate(() => ([...(globalThis as unknown as { cicada: { sessions: Map<string, { lines: Row[] }> } }).cicada.sessions.values()][0]?.lines ?? []) as Row[])
const meeting = (page: Page) => page.evaluate(() => { const s = [...(globalThis as unknown as { cicada: { sessions: Map<string, { web?: { language?: string }; notes?: { summary: string; final?: boolean } }> } }).cicada.sessions.values()][0]; return { language: s.web?.language, notes: s.notes?.summary, all: JSON.stringify(s.notes ?? {}) } })
const settings = async (page: Page, name: string) => { await page.locator('.side-end').getByRole('button', { name: '设置' }).click(); await page.locator('.settings nav').getByRole('button', { name }).click() }
const home = (page: Page) => page.locator('.side').getByRole('button', { name: /新建|新会议/ }).first().click()

function right(got: Row[], lang: string): void {
  const all = got.map(l => l.src).join('\n')
  for (const w of [...WORDS[lang], '张敏']) expect(all).toContain(w)
  for (const l of got) expect(l.srcLang, l.src).toBe(/张敏|好的|中方/.test(l.src) ? 'zh-CN' : lang)
}

for (const lang of Object.keys(SAID)) test(`${lang === 'en' ? '英语' : NAMES[lang]}和中文的会：实时识别、互译、中文纪要`, async () => {
  const { context, page } = await browser({ args: ['--use-fake-device-for-media-stream', `--use-file-for-fake-audio-capture=${audio(lang)}%noloop`] })
  await open(page)
  await settings(page, 'AI 服务')
  await page.getByLabel('边听边翻译').click()
  await home(page)
  await page.getByText('现场会议').click()
  await page.getByLabel('会上说的语言').selectOption({ label: NAMES[lang] })
  await shot(page, `lang-start-${lang}`)
  await page.getByRole('button', { name: '开始听' }).click()
  await expect(page.locator('.live-bar')).toBeVisible({ timeout: 30000 })
  const drafts = new Set<string>()
  await expect.poll(async () => { for (const x of await page.locator('.line-view.partial .text').allTextContents()) drafts.add(x); return (await lines(page)).join('').includes(WORDS[lang][1]) }, { timeout: 60000, intervals: [200] }).toBe(true)
  await shot(page, `lang-live-${lang}`)
  await page.waitForTimeout(2000)
  await page.getByRole('button', { name: '结束' }).click()
  await expect(page.locator('.job')).toHaveCount(0, { timeout: 120000 })
  await expect.poll(async () => (await rows(page)).every(l => l.dst), { timeout: 120000 }).toBe(true)
  const got = await rows(page)
  console.log([...drafts].slice(0, 12).join('\n'), '\n---\n' + got.map(l => `${l.srcLang}>${l.dstLang} ${l.src}\n   ${l.dst}`).join('\n'))
  right(got, lang)
  expect([...drafts].some(d => WORDS[lang].some(w => d.includes(w.slice(0, 2)))), '临时文字也要是这种语言').toBe(true)
  for (const l of got) expect(l.dstLang).toBe(l.srcLang === 'zh-CN' ? lang : 'zh-CN')
  await expect.poll(async () => (await meeting(page)).notes ?? '', { timeout: 300000, intervals: [3000] }).toMatch(/\p{Script=Han}{4}/u)
  await expect.poll(async () => page.evaluate(() => (globalThis as unknown as { cicada: { notesState: Map<string, object> } }).cicada.notesState.size), { timeout: 300000 }).toBe(0)
  const { all } = await meeting(page)
  console.log(all)
  for (const figure of [BUDGET[lang], /(3000|三千) ?万/]) expect(all, '双方说的数字都要进纪要').toMatch(figure)
  await shot(page, `lang-done-${lang}`)
  await context.close()
})

test('没选语言，听到日语后自动改成自动识别', async () => {
  const { context, page } = await browser({ args: ['--use-fake-device-for-media-stream', `--use-file-for-fake-audio-capture=${audio('ja')}%noloop`] })
  await open(page)
  await page.getByText('现场会议').click()
  await page.getByRole('button', { name: '开始听' }).click()
  await expect(page.getByText('听到了日语，已改成自动识别语言')).toBeVisible({ timeout: 60000 })
  await shot(page, 'lang-auto')
  await expect.poll(async () => (await lines(page)).join(''), { timeout: 60000 }).toContain('契約書')
  await page.getByRole('button', { name: '结束' }).click()
  await expect(page.locator('.job')).toHaveCount(0, { timeout: 120000 })
  expect((await meeting(page)).language).toBe('auto')
  right(await rows(page), 'ja')
  await context.close()
})

test('导入韩语录音，再换语言重新转写', async () => {
  const { context, page } = await browser()
  await open(page)
  await page.getByLabel('会上说的语言').selectOption({ label: '自动识别' })
  await importAudio(page, audio('ko'))
  right(await rows(page), 'ko')
  await expect.poll(async () => (await meeting(page)).notes ?? '', { timeout: 300000, intervals: [3000] }).not.toBe('')
  await page.locator('.meeting, main').first().getByRole('button', { name: '更多' }).click()
  await page.getByRole('button', { name: '重新转写' }).click()
  await expect(page.locator('dialog').getByLabel('会上说的语言')).toHaveValue('auto')
  await page.locator('dialog').getByLabel('会上说的语言').selectOption({ label: '韩语' })
  await shot(page, 'lang-again')
  await page.locator('dialog').getByRole('button', { name: '开始' }).click()
  await expect(page.locator('.job')).toBeVisible()
  await expect(page.locator('.job')).toHaveCount(0, { timeout: 200000 })
  expect((await meeting(page)).language).toBe('ko')
  right(await rows(page), 'ko')
  await context.close()
})

test('手机宽度和深色下的语言选择；用本机识别时不显示', async () => {
  const { context, page } = await browser({ width: 390, height: 844, dark: true })
  await open(page)
  await page.getByLabel('会上说的语言').selectOption({ label: '日语' })
  await page.getByLabel('会上说的语言').scrollIntoViewIfNeeded()
  await page.waitForTimeout(1500)
  await shot(page, 'lang-phone')
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  await page.evaluate(() => (globalThis as unknown as { cicada: { set(x: object): void } }).cicada.set({ engine: 'local' }))
  await expect(page.getByLabel('会上说的语言')).toHaveCount(0)
  await context.close()
})
