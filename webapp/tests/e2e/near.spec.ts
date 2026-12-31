import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test, type Page } from '@playwright/test'
import { audio, browser, needs, open, playing, profile, shot } from './kit.ts'

const body = (name: string): Buffer => { const b = readFileSync(audio(name)); return b.subarray(b.indexOf('data') + 8) }
const softer = (b: Buffer, by: number): Buffer => { const out = Buffer.alloc(b.length & ~1); for (let i = 0; i < out.length; i += 2) out.writeInt16LE(Math.round(b.readInt16LE(i) / by), i); return out }

function desk(): string {
  const a = readFileSync(audio('a1.wav'))
  const head = Buffer.from(a.subarray(0, a.indexOf('data') + 8))
  const all = Buffer.concat([softer(body('b1.wav'), 10), Buffer.alloc(32000), body('a1.wav'), softer(body('b2.wav'), 10), body('a2.wav')])
  head.writeUInt32LE(all.length, head.length - 4)
  head.writeUInt32LE(all.length + head.length - 8, 4)
  const path = join(profile(), 'desk.wav')
  writeFileSync(path, Buffer.concat([head, all]))
  return path
}

const mine = (page: Page): Promise<string> => page.evaluate(() => [...(globalThis as unknown as { cicada: { sessions: Map<string, { lines: { src: string; speaker: string }[] }> } }).cicada.sessions.values()].at(-1)!.lines.filter(l => l.speaker === 'me').map(l => l.src).join('\n'))

for (const engine of ['local', 'server']) for (const only of [true, false]) test(`线上会议里旁边小声的人${only ? '不进记录' : '在关掉设置后照样记'}：${engine}`, async () => {
  test.skip(engine === 'server' && !process.env.SITE_SERVER, '需要带服务器地址构建，并设置 SITE_SERVER')
  needs('a1.wav', 'a2.wav', 'b1.wav', 'b2.wav', 'sample.wav')
  const { context, page } = await browser({ share: true, args: ['--use-fake-device-for-media-stream', `--use-file-for-fake-audio-capture=${desk()}%noloop`] })
  await open(page)
  await page.evaluate(([e, o]) => (globalThis as unknown as { cicada: { set(x: unknown): void } }).cicada.set({ engine: e, onlyMe: o, ai: { baseUrl: '', key: '', model: '' } }), [engine, only] as const)
  await playing(context, 'sample.wav')
  await page.bringToFront()
  await page.getByRole('radio', { name: /浏览器标签页/ }).click()
  await page.getByRole('button', { name: '开始听' }).click()
  await expect(page.locator('.live-bar')).toBeVisible({ timeout: 30000 })
  await page.waitForTimeout(49000)
  await shot(page, `near-${engine}-${only}`)
  await page.getByRole('button', { name: '结束' }).click()
  await expect(page.locator('.play-bar')).toBeVisible({ timeout: 90000 })
  await expect(page.locator('.job')).toHaveCount(0, { timeout: 200000 })
  const live = await mine(page)
  console.log(`会中 ${engine} ${only}：\n${live}`)
  await page.evaluate(() => { const a = (globalThis as unknown as { cicada: { jobs: Map<string, unknown>; cancel(id: string): void } }).cicada; for (const id of a.jobs.keys()) a.cancel(id) })
  await expect.poll(() => page.evaluate(() => (globalThis as unknown as { cicada: { jobs: Map<string, unknown> } }).cicada.jobs.size), { timeout: 200000 }).toBe(0)
  await page.evaluate(() => { const a = (globalThis as unknown as { cicada: { sessions: Map<string, unknown>; retranscribe(id: string): Promise<void> } }).cicada; void a.retranscribe([...a.sessions.keys()].at(-1)!) })
  await expect(page.locator('.job')).toBeVisible()
  await expect(page.locator('.job')).toHaveCount(0, { timeout: 200000 })
  const again = await mine(page)
  console.log(`重新转写 ${engine} ${only}：\n${again}`)
  test.info().annotations.push({ type: 'said', description: live })
  for (const text of [live, again]) {
    expect(text).toMatch(/张敏[\s\S]*李强/)
    if (only) expect(text).not.toMatch(/系统升级|用户反馈|预算|压缩/)
    else expect(text).toMatch(/系统升级|用户反馈|预算|压缩/)
  }
  await context.close()
})
