import 'fake-indexeddb/auto'
import { expect, test } from 'vitest'
import type { Session } from '../../src/core/models.ts'
import { inOrder, readBackup, writeAbout, writeBackup, writeSound, writeText, type About } from '../../src/store/backup.ts'
import { Db } from '../../src/store/db.ts'

const session = (id: string, src = '敞口'): Session => ({ id, title: `会议${id}`, renamed: true, startedAt: '2026-01-01T00:00:00Z', endedAt: '2026-01-01T00:10:00Z', hasAudio: true, lines: [{ id: 'a', t: 1, src, speaker: 'them', srcLang: 'zh-CN', dstLang: 'en' }] })
const about: About = { settings: { theme: 'dark' }, vocabulary: [], profiles: [] }

async function made(name: string, audio = true): Promise<Blob> {
  const db = await Db.open(name)
  for (const id of ['1', '2']) {
    await db.commit(session(id), { a: [{ text: '敞', start: 1, end: 2 }] }, { 0: { v: [1], seconds: 3 } })
    await db.putAudio(id, 'mic', 0, Int16Array.of(1, 2, 3))
    await db.putAudio(id, 'remote', 2, Int16Array.of(-4))
  }
  const parts: BlobPart[] = []
  expect(await writeBackup(db, about, [session('1'), session('2')], p => { parts.push(...p) }, audio, () => {})).toBe(2)
  return new Blob(parts)
}

async function into(name: string) {
  const db = await Db.open(name)
  const have = new Map<string, Session>()
  const seen: About[] = []
  return { db, have, seen, take: (f: Blob) => readBackup(db, f, { session: id => have.get(id), add: s => have.set(s.id, s), about: async a => { seen.push(a) } }, () => {}) }
}

test('备份后换一个浏览器恢复，录音、文字、声音特征都在', async () => {
  const f = await made('b1')
  const to = await into('b2')
  await to.take(f)
  expect([...to.have.keys()]).toEqual(['1', '2'])
  expect(to.seen).toEqual([about])
  expect([...(await to.db.audio('2', 'mic', 0))!]).toEqual([1, 2, 3])
  expect([...(await to.db.audio('2', 'remote', 2))!]).toEqual([-4])
  expect((await to.db.words('1')).a).toHaveLength(1)
  expect((await to.db.voices('1'))[0].seconds).toBe(3)
  await to.take(f)
  expect(to.have.size).toBe(2)
})

test('同一场会议内容不同时另存一份，重复恢复不会越来越多', async () => {
  const f = await made('b3')
  const to = await into('b4')
  const mine = session('1', '改过的字')
  to.have.set('1', mine)
  await to.take(f)
  await to.take(f)
  expect(to.have.get('1')).toBe(mine)
  expect([...to.have.values()].map(s => s.title)).toEqual(['会议1', '会议1（备份）', '会议2'])
})

test('不含录音的备份先恢复，之后还能补上录音', async () => {
  const to = await into('b6')
  await to.take(await made('b5', false))
  expect(to.have.get('1')!.hasAudio).toBe(false)
  expect(await to.db.chunks('1', 'mic')).toBe(0)
  await to.take(await made('b7'))
  expect(to.have.get('1')!.hasAudio).toBe(true)
  expect(to.have.size).toBe(2)
  expect(await to.db.chunks('1', 'mic')).toBe(1)
})

test('文件残缺时报错，不留下半场会议', async () => {
  const f = await made('b8')
  const to = await into('b9')
  await expect(to.take(f.slice(0, f.size - 60))).rejects.toThrow('不完整')
  expect([...to.have.keys()]).toEqual(['1'])
  expect(await to.db.chunks('2', 'mic')).toBe(0)
  await expect(to.take(new Blob(['随便什么']))).rejects.toThrow('不是喵记的备份')
})

test('自动备份的文字和录音分开存，打乱顺序也能一起恢复', async () => {
  await made('b10')
  const db = await Db.open('b10')
  const file = async (f: (w: (p: BlobPart[]) => void) => Promise<void>) => { const parts: BlobPart[] = []; await f(p => { parts.push(...p) }); return new Blob(parts) }
  const [about_, text, sound] = [await file(w => writeAbout(about, w)), await file(w => writeText(db, session('1'), w)), await file(w => writeSound(db, '1', w))]
  const order = await inOrder([sound, about_, text])
  expect(order).toEqual([about_, text, sound])
  const to = await into('b11')
  for (const f of order) await to.take(f)
  expect(to.seen).toEqual([about])
  expect(to.have.get('1')!.hasAudio).toBe(true)
  expect([...(await to.db.audio('1', 'mic', 0))!]).toEqual([1, 2, 3])
  for (const f of order) await to.take(f)
  expect(to.have.size).toBe(1)
  await to.take(sound)
  const lone = await into('b12')
  await lone.take(sound)
  expect(lone.have.size).toBe(0)
})
