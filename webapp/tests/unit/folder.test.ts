import { afterEach, expect, test, vi } from 'vitest'
import type { App } from '../../src/app/app.ts'
import { FolderExport } from '../../src/app/folder.ts'

afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals() })

test('到时间了会议还在处理，处理完自己补写，不用等下一次改动', async () => {
  vi.useFakeTimers()
  vi.stubGlobal('navigator', { locks: { request: (_: string, f: () => Promise<void>) => f() } })
  const files = new Map<string, string>()
  const dir = {
    queryPermission: async () => 'granted',
    async *keys() { yield* [...files.keys()] },
    getFileHandle: async (n: string) => ({ createWritable: async () => { let t = ''; return { write: async (b: Blob) => { t += await b.text() }, close: async () => { files.set(n, t) }, abort: async () => {} } } }),
  }
  const kept = new Map<string, unknown>([['folder', dir]])
  const s = { id: 'a', title: '周会', renamed: true, startedAt: '2026-01-01T00:00:00Z', endedAt: '2026-01-01T00:10:00Z', hasAudio: true, lines: [{ id: '1', t: 1, src: '第一句', speaker: 'them', srcLang: 'zh-CN', dstLang: 'en' }] }
  const jobs = new Map<string, unknown>([['a', {}]])
  const app = { db: { get: async (k: string) => kept.get(k), set: async (k: string, v: unknown) => { kept.set(k, v) } }, jobs, working: (id: string) => jobs.has(id), notesState: new Map(), list: [s], get: (id: string) => (id === 'a' ? s : undefined), changed: () => {}, fail: (e: unknown) => { throw e } }
  const folder = await FolderExport.open(app as unknown as App)
  folder.note('a')
  await vi.advanceTimersByTimeAsync(3000)
  expect(files.size).toBe(0)
  jobs.clear()
  await vi.advanceTimersByTimeAsync(3000)
  expect([...files.values()].join()).toContain('第一句')
})
