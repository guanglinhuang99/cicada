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
