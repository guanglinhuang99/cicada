import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { VoiceClient } from '../../src/voice/client.ts'

class FakeWorker {
  static made: FakeWorker[] = []
  asked: { id: number; ask: object }[] = []
  ended = false
  onmessage?: (ev: { data: { id: number; value: unknown } }) => void
  onerror?: (ev: { preventDefault(): void }) => void
  constructor() { FakeWorker.made.push(this) }
  postMessage(m: { id: number; ask: object }): void { this.asked.push(m) }
  terminate(): void { this.ended = true }
  reply(): void { for (const { id } of this.asked.splice(0)) this.onmessage?.({ data: { id, value: 'ok' } }) }
}

beforeEach(() => { FakeWorker.made = []; vi.useFakeTimers(); vi.stubGlobal('Worker', FakeWorker) })
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals() })

it('声纹程序用的时候才开，闲下来就关，再用重新开', async () => {
  const c = new VoiceClient('/', 1)
  expect(FakeWorker.made).toHaveLength(0)
  const first = c.embed(new Float32Array(1))
  const [a] = FakeWorker.made
  expect(a.asked.map(x => Object.keys(x.ask)[0])).toEqual(['base', 'embed'])
  await vi.advanceTimersByTimeAsync(60000)
  expect(a.ended).toBe(false)
  a.reply()
  await expect(first).resolves.toBe('ok')
  await vi.advanceTimersByTimeAsync(60000)
  expect(a.ended).toBe(true)
  const again = c.embed(new Float32Array(1))
  expect(FakeWorker.made).toHaveLength(2)
  c.quit()
  expect(FakeWorker.made[1].ended).toBe(false)
  FakeWorker.made[1].reply()
  await expect(again).resolves.toBe('ok')
  c.quit()
  expect(FakeWorker.made[1].ended).toBe(true)
})

it('声纹程序意外停止后，等着的都报错，下次重新开', async () => {
  const c = new VoiceClient('/', 1)
  const lost = c.turn(new Float32Array(1))
  const caught = expect(lost).rejects.toThrow('意外停止')
  FakeWorker.made[0].onerror?.({ preventDefault() {} })
  await caught
  void c.turn(new Float32Array(1))
  expect(FakeWorker.made).toHaveLength(2)
})
