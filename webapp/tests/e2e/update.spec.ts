import { readFileSync, writeFileSync } from 'node:fs'
import { expect, test } from '@playwright/test'
import { browser, open } from './kit.ts'

test('发布新版后，同一个标签页连着两次都是刷新一次就换上', async () => {
  const { context, page } = await browser()
  const [html, sw] = ['dist/index.html', 'dist/sw.js'].map(f => readFileSync(f, 'utf8'))
  try {
    await open(page)
    await page.waitForFunction(() => !!navigator.serviceWorker.controller)
    for (const v of ['v-one', 'v-two']) {
      writeFileSync('dist/index.html', html.replace('</head>', `<meta name="release" content="${v}"></head>`))
      writeFileSync('dist/sw.js', sw.replace(/cicada-app-\w+/, `cicada-app-${v}`))
      await page.waitForTimeout(11000)
      await page.reload()
      await expect(page.locator(`meta[content="${v}"]`)).toHaveCount(1, { timeout: 30000 })
      await expect(page.locator('.shell')).toBeVisible()
    }
  } finally { writeFileSync('dist/index.html', html); writeFileSync('dist/sw.js', sw); await context.close() }
})

test('下载过旧识别模型的浏览器，一打开网页就换成新的，不用等到开会', async () => {
  const { context, page } = await browser()
  await page.goto('/manifest.webmanifest')
  await page.evaluate(async () => { await (await caches.open('cicada-models-2')).put('/cicada-model/xasr-live.bin', new Response('old')) })
  await open(page)
  await expect.poll(() => page.evaluate(async () => (await (await caches.open('cicada-models-2')).keys()).map(r => r.url.split('/').at(-1))), { timeout: 500000 }).toEqual(['xasr-live-960.bin'])
  await context.close()
})
