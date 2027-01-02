import { obj } from '../core/json.ts'
import type { Session, Track } from '../core/models.ts'
import type { Centroids, Db, Words } from './db.ts'

const MAGIC = 'MIUJI-1\n'
const TRACKS: Track[] = ['mic', 'remote']
const BROKEN = '备份文件不完整，可能没有拷贝完。'

type Head = { type: 'about' } | { type: 'session' } | { type: 'sound'; id: string } | { type: 'audio'; track: Track; i: number } | { type: 'end' }
export interface About { settings: unknown; vocabulary: unknown; profiles: unknown }
export interface Into { session: (id: string) => Session | undefined; add: (s: Session) => void; about: (a: About) => Promise<void> }

const gist = (s: Session): string => JSON.stringify([s.title, s.lines, s.notes, s.voiceNames])
export const hash = (t: string): string => { let h = 0x811c9dc5; for (let i = 0; i < t.length; i++) h = Math.imul(h ^ t.charCodeAt(i), 0x01000193); return (h >>> 0).toString(36) }

type Write = (parts: BlobPart[]) => Promise<void> | void
type Put = (head: Head, body?: Uint8Array<ArrayBuffer>) => Promise<void>
const enc = new TextEncoder()
const json = (o: unknown) => enc.encode(JSON.stringify(o))

async function opened(write: Write): Promise<Put> {
  await write([MAGIC])
  return async (head, body = new Uint8Array()) => { const h = json(head); await write([Uint32Array.of(h.length, body.byteLength), h, body]) }
}

async function putSound(db: Db, sid: string, put: Put, chunks: number[]): Promise<void> {
  for (const [k, track] of TRACKS.entries()) for (let i = 0; i < chunks[k]; i++) {
    const pcm = await db.audio(sid, track, i)
    if (pcm) await put({ type: 'audio', track, i }, new Uint8Array(pcm.buffer))
  }
}

const putSession = async (db: Db, s: Session, put: Put, hasAudio: boolean) => put({ type: 'session' }, json({ session: { ...s, hasAudio }, words: await db.words(s.id), voices: await db.voices(s.id) }))

// 自动备份时每场会分两个文件：文字常改，录音不变，不用跟着重写
export async function writeAbout(about: About, write: Write): Promise<void> { const put = await opened(write); await put({ type: 'about' }, json(about)); await put({ type: 'end' }) }
export async function writeText(db: Db, s: Session, write: Write): Promise<void> { const put = await opened(write); await putSession(db, s, put, false); await put({ type: 'end' }) }
export async function writeSound(db: Db, id: string, write: Write): Promise<void> {
  const put = await opened(write)
  await put({ type: 'sound', id })
  await putSound(db, id, put, await Promise.all(TRACKS.map(t => db.chunks(id, t))))
  await put({ type: 'end' })
}

// 录音要等它那场会的文字恢复了才接得上，放到最后
export async function inOrder<T extends Blob>(files: T[]): Promise<T[]> {
  const sound = await Promise.all(files.map(async f => (await f.slice(MAGIC.length + 8, MAGIC.length + 30).text()).includes('"sound"')))
  return [...files.filter((_, i) => !sound[i]), ...files.filter((_, i) => sound[i])]
}

export async function writeBackup(db: Db, about: About, sessions: Session[], write: Write, audio: boolean, onDone: (done: number) => void): Promise<number> {
  const put = await opened(write)
  await put({ type: 'about' }, json(about))
  for (const [n, s] of sessions.entries()) {
    const chunks = audio ? await Promise.all(TRACKS.map(t => db.chunks(s.id, t))) : [0, 0]
    await putSession(db, s, put, chunks.some(Boolean))
    await putSound(db, s.id, put, chunks)
    onDone((n + 1) / sessions.length)
  }
  await put({ type: 'end' })
  return sessions.length
}

interface Taking { s: Session; words: Words; voices: Centroids; fresh: boolean }

export async function readBackup(db: Db, file: Blob, into: Into, onDone: (done: number) => void): Promise<void> {
  const start = new TextEncoder().encode(MAGIC).length
  if (await file.slice(0, start).text() !== MAGIC) throw new Error('这不是喵记的备份文件。')
  let now: Taking | undefined
  const finish = async () => {
    if (!now) return
    if (now.fresh) await db.commit(now.s, now.words, now.voices)
    else await db.putSession(now.s)
    into.add(now.s)
    now = undefined
  }
  try {
    for (let at = start; ;) {
      if (at + 8 > file.size) throw new Error(BROKEN)
      const [h, b] = new Uint32Array(await file.slice(at, at + 8).arrayBuffer())
      if (at + 8 + h + b > file.size) throw new Error(BROKEN)
      const bytes = await file.slice(at + 8, at + 8 + h + b).arrayBuffer()
      const text = (from: number, to: number) => new TextDecoder().decode(bytes.slice(from, to))
      const head = JSON.parse(text(0, h)) as Head
      at += 8 + h + b
      onDone(at / file.size)
      if (head.type === 'audio') { if (now) await db.putAudio(now.s.id, head.track, head.i, new Int16Array(bytes.slice(h))); continue }
      await finish()
      if (head.type === 'end') return
      if (head.type === 'sound') { const s = into.session(head.id); if (s && !s.hasAudio) now = { s: { ...s, hasAudio: true }, words: {}, voices: {}, fresh: false }; continue }
      const o = obj(JSON.parse(text(h, h + b)))
      if (head.type === 'about') { await into.about(o as unknown as About); continue }
      const s = o?.session as Session | undefined
      if (!s?.id || !Array.isArray(s.lines) || !s.startedAt) continue
      const take = (s: Session, fresh: boolean) => { now = { s, words: (o!.words ?? {}) as Words, voices: (o!.voices ?? {}) as Centroids, fresh } }
      const here = into.session(s.id)
      if (!here) take(s, true)
      else if (gist(here) === gist(s)) { if (s.hasAudio && !here.hasAudio) take({ ...here, hasAudio: true }, false) } else {
        const id = `${s.id}-${hash(gist(s))}`
        if (!into.session(id)) take({ ...s, id, title: `${s.title}（备份）`, renamed: true }, true)
      }
    }
  } catch (e) {
    if (now?.fresh) await db.remove(now.s.id)
    else if (now) await db.clearAudio(now.s.id)
    throw e
  }
}
