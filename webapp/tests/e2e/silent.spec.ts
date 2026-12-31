import { expect, test } from '@playwright/test'
import { browser, open, shot } from './kit.ts'

test('选了会议窗口却没有声音时，不结束会议就能改录整个系统的声音', async () => {
  const { context, page } = await browser({ mic: 'a1.wav' })
  await page.addInitScript(() => {
    navigator.mediaDevices.getDisplayMedia = async o => {
      const surface = ((o as { video: { displaySurface: string } }).video).displaySurface
      ;(((globalThis as unknown as { asked: string[] }).asked) ??= []).push(surface)
      const a = new AudioContext()
      const [tone, gain, out] = [a.createOscillator(), a.createGain(), a.createMediaStreamDestination()]
      gain.gain.value = surface === 'monitor' ? 0.1 : 0
      tone.connect(gain).connect(out)
      tone.start()
      const c = document.createElement('canvas')
      c.getContext('2d')
      return new MediaStream([...c.captureStream(1).getTracks(), ...out.stream.getTracks()])
    }
  })
  await open(page)
  await shot(page, 'silent-start')
  await page.getByRole('radio', { name: /会议软件的窗口/ }).click()
  await page.getByRole('button', { name: '开始听' }).click()
  const change = page.getByRole('button', { name: '改录整个系统的声音' })
  await expect(change).toBeVisible({ timeout: 60000 })
  await shot(page, 'silent-window')
  await page.setViewportSize({ width: 390, height: 844 })
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0)
  await page.waitForTimeout(900)
  expect((await page.locator('.notice p').first().boundingBox())!.width).toBeGreaterThan(200)
  await shot(page, 'silent-phone')
  await page.setViewportSize({ width: 1360, height: 860 })
  await change.click()
  await expect(change).toBeHidden()
  await page.waitForTimeout(15000)
  await expect(page.getByText('一直没有听到对方的声音')).toBeHidden()
  expect(await page.evaluate(() => (globalThis as unknown as { asked: string[] }).asked)).toEqual(['window', 'monitor'])
  await context.close()
})
