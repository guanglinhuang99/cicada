import { spawn } from 'node:child_process'
import { writeFileSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { chromium, expect, test } from '@playwright/test'
import { audio, needs, open, profile, said, shot } from './kit.ts'

for (const [name, radio, pick] of [['单个窗口', /会议软件的窗口/, 'PLAYING'], ['整个系统', /整个系统/, 'Entire screen']] as const) test(`真机采集：${name}的声音`, async () => {
  test.skip(!process.env.REAL, '在 Windows 11 或 macOS 14.2 以上的桌面里设 REAL=1 才跑，会弹出浏览器窗口')
  needs('0-four-speakers-zh.wav')
  const dir = profile()
  const file = join(dir, 'playing.html')
  writeFileSync(file, `<title>PLAYING</title><audio autoplay controls src="data:audio/wav;base64,${readFileSync(audio('0-four-speakers-zh.wav')).toString('base64')}"></audio>`)
  const channel = process.env.PW_CHANNEL ?? 'chrome'
  const context = await chromium.launchPersistentContext(dir, { channel, headless: false, baseURL: 'http://localhost:4173', locale: 'zh-CN', ignoreDefaultArgs: ['--mute-audio'], permissions: ['microphone'], args: ['--use-fake-device-for-media-stream', `--auto-select-desktop-capture-source=${process.env.PICK ?? pick}`] })
  const page = await context.newPage()
  await open(page)
  const player = spawn(process.env.BROWSER ?? channel, [`--user-data-dir=${profile()}`, '--no-first-run', '--autoplay-policy=no-user-gesture-required', `--app=file://${file}`], { shell: !process.env.BROWSER, stdio: 'ignore' })
  await page.waitForTimeout(4000)
  await page.getByRole('radio', { name: radio }).click()
  await page.getByRole('button', { name: '开始听' }).click()
  await expect(page.locator('.live-bar')).toBeVisible({ timeout: 30000 })
  await expect.poll(() => said(page), { timeout: 90000 }).toMatch(/雷军|年度演讲|五大往事/)
  await shot(page, `real-${name}`)
  player.kill()
  await context.close()
})
