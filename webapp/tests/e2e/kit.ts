import { cpSync, existsSync, readFileSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium, expect, test, type BrowserContext, type Page } from '@playwright/test'

export const AUDIO = process.env.TEST_AUDIO ?? join(process.env.HOME ?? '', 'build/audio')
export const audio = (name: string): string => join(AUDIO, name)
export const needs = (...names: string[]): void => { test.skip(names.some(n => !existsSync(audio(n))), `缺少测试录音 ${names.join('、')}，见 README`) }
export const shot = (page: Page, name: string) => page.screenshot({ path: `test-results/${name}.png` })
const made: string[] = []
process.on('exit', () => { for (const d of made) rmSync(d, { recursive: true, force: true, maxRetries: 3 }) })
export const profile = (): string => { const d = mkdtempSync(join(tmpdir(), 'cicada-')); made.push(d); return d }

export async function browser(o: { mic?: string; share?: boolean; dir?: string; width?: number; height?: number; dark?: boolean; args?: string[]; components?: boolean } = {}): Promise<{ context: BrowserContext; page: Page; dir: string }> {
  const dir = o.dir ?? profile()
  if (o.components && !o.dir && process.env.TRANSLATOR_PROFILE) cpSync(process.env.TRANSLATOR_PROFILE, dir, { recursive: true, filter: p => !/Singleton|RunningChromeVersion/.test(p) })
  const context = await chromium.launchPersistentContext(dir, {
    channel: process.env.PW_CHANNEL ?? 'chrome', baseURL: process.env.SITE ?? 'http://localhost:4173', locale: 'zh-CN', timezoneId: 'Asia/Shanghai', acceptDownloads: true, colorScheme: o.dark ? 'dark' : 'light',
    ignoreDefaultArgs: ['--mute-audio', ...(o.components ? ['--disable-component-update', '--disable-features', '--disable-background-networking'] : [])], viewport: { width: o.width ?? 1360, height: o.height ?? 860 }, permissions: ['microphone', 'clipboard-read', 'clipboard-write'],
    args: ['--autoplay-policy=no-user-gesture-required', ...(o.mic ? ['--use-fake-device-for-media-stream', `--use-file-for-fake-audio-capture=${audio(o.mic)}%noloop`] : []), ...(o.share ? ['--auto-select-tab-capture-source-by-title=PLAYING'] : []), ...(o.args ?? [])],
  })
  context.setDefaultTimeout(30000)
  const page = await context.newPage()
  page.on('pageerror', e => console.log('页面错误：', e.message))
  page.on('console', m => { if (m.type() === 'error' || m.type() === 'warning') console.log(m.type(), m.text().slice(0, 300)) })
  return { context, page, dir }
}

export async function open(page: Page): Promise<void> {
  await page.goto('/')
  await expect(page.locator('.shell')).toBeVisible()
  await page.waitForFunction(() => self.crossOriginIsolated, undefined, { timeout: 60000 })
  await expect(page.locator('.shell')).toBeVisible()
}

export async function playing(context: BrowserContext, file: string): Promise<Page> {
  const tab = await context.newPage()
  await tab.route('http://media.test/', r => r.fulfill({ contentType: 'text/html', body: `<title>PLAYING</title><audio id="a" src="data:audio/wav;base64,${readFileSync(audio(file)).toString('base64')}"></audio>` }))
  await tab.goto('http://media.test/')
  return tab
}

export async function importAudio(page: Page, path: string): Promise<void> {
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.locator('.side-end').getByRole('button', { name: '导入' }).click()])
  await chooser.setFiles(path)
  await expect(page.locator('.job')).toBeVisible()
  await expect(page.locator('.job')).toHaveCount(0, { timeout: 500000 })
}

export const lines = (page: Page): Promise<string[]> => page.locator('.line-view:not(.partial) .text').allTextContents()
export const said = async (page: Page): Promise<string> => (await lines(page)).join('\n')
