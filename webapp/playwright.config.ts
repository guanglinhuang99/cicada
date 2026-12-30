import { defineConfig } from '@playwright/test'

const site = process.env.SITE ?? 'http://localhost:4173'

export default defineConfig({
  testDir: 'tests/e2e', timeout: 600000, expect: { timeout: 20000 }, workers: 1, reporter: [['list']], outputDir: 'test-results',
  use: { baseURL: site, channel: process.env.PW_CHANNEL ?? 'chrome', locale: 'zh-CN', timezoneId: 'Asia/Shanghai', viewport: { width: 1360, height: 860 } },
  webServer: { command: `npx vite preview --port ${new URL(site).port || 4173} --strictPort`, url: site, reuseExistingServer: true },
})
