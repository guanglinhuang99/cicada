import { defineConfig } from '@playwright/test'

export default defineConfig({
  testDir: 'tests/e2e', timeout: 600000, workers: 1, reporter: [['list']], outputDir: 'test-results',
  use: { baseURL: 'http://localhost:4173', channel: process.env.PW_CHANNEL ?? 'chrome', locale: 'zh-CN', timezoneId: 'Asia/Shanghai', viewport: { width: 1360, height: 860 } },
  webServer: { command: 'npx vite preview --port 4173 --strictPort', url: 'http://localhost:4173', reuseExistingServer: true },
})
