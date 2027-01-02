import { expect, test } from 'vitest'
import { memoryText } from '../../src/app/memory.ts'
import { engines } from '../../src/core/engines.ts'

test('两个识别程序合在一起算，关掉后减去，最高值留着', () => {
  const [a, b, v] = [{}, {}, {}]
  engines.used(a, 'asr', 300e6)
  engines.used(b, 'asr', 200e6)
  engines.used(b, 'asr', 250e6)
  engines.used(v, 'voice', 50e6)
  expect(memoryText(() => '此刻')).toBe('内存：现在 600 MB：网页 读不到，识别 550，声纹 50；打开以来最高 600 MB：网页 读不到，识别 550，声纹 50（此刻）')
  engines.gone(a)
  engines.gone(v)
  expect(memoryText(() => '此刻')).toBe('内存：现在 250 MB：网页 读不到，识别 250，声纹 0；打开以来最高 600 MB：网页 读不到，识别 550，声纹 50（此刻）')
})
