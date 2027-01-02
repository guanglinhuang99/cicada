import { afterEach, beforeEach, expect, test, vi } from 'vitest'

const made: { body: string; closed: boolean }[] = []
let focused = false
class Fake {
  static permission = 'granted'
  onclick?: () => void
  private x: { body: string; closed: boolean }
  constructor(_: string, o: { body: string; silent: boolean }) { expect(o.silent).toBe(true); made.push(this.x = { body: o.body, closed: false }) }
  close() { this.x.closed = true }
}
beforeEach(() => { made.length = 0; focused = false; vi.stubGlobal('Notification', Fake); vi.stubGlobal('navigator', { userAgent: 'Windows' }); vi.stubGlobal('document', { hasFocus: () => focused }) })
afterEach(() => { vi.unstubAllGlobals(); vi.resetModules() })

test('每个问题只提醒一次，好了就收起，再出问题再提醒', async () => {
  const { Alerts } = await import('../../src/app/alerts.ts')
  const a = new Alerts()
  const share = { key: 'share' as const, text: '共享已停止' }
  const away = { key: 'away' as const, text: '连不上' }
  a.update([share, away], true, 0)
  a.update([share, away], true, 5000)
  expect(made.map(x => x.body)).toEqual(['共享已停止'])
  a.update([away], true, 16000)
  expect(made).toEqual([{ body: '共享已停止', closed: true }, { body: '连不上', closed: false }])
  a.update([share], true, 17000)
  expect(made.length).toBe(3)
  a.stop()
  expect(made.every(x => x.closed)).toBe(true)
})

test('正看着喵记或关掉提醒时不弹', async () => {
  const { Alerts } = await import('../../src/app/alerts.ts')
  const share = { key: 'share' as const, text: '共享已停止' }
  focused = true
  new Alerts().update([share], true, 0)
  focused = false
  new Alerts().update([share], false, 0)
  expect(made).toEqual([])
})
