import { defineConfig } from 'vitest/config'

export default defineConfig({ test: { testTimeout: 30000, include: ['tests/unit/**/*.test.ts'], env: { TZ: 'Asia/Shanghai' } } })
