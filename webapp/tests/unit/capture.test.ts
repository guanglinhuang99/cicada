import { afterEach, expect, test, vi } from 'vitest'
import { soundSwitch } from '../../src/audio/capture.ts'

const CHROME = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Safari/537.36'
afterEach(() => vi.unstubAllGlobals())

test('提示里的声音开关和浏览器弹窗上的名字一致', () => {
  vi.stubGlobal('navigator', { userAgent: CHROME })
  expect(soundSwitch('app')).toContain('同时分享窗口音频')
  expect(soundSwitch('system')).toContain('同时分享系统音频')
  vi.stubGlobal('navigator', { userAgent: `${CHROME} Edg/159.0.0.0` })
  expect(soundSwitch('app')).toContain('同时共享应用音频')
  expect(soundSwitch('system')).toContain('共享时包含系统音频')
})
