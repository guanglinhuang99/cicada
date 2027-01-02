import type { Session, Track } from '../core/models.ts'
import type { TimedWord } from '../core/lines.ts'
import type { Profile } from '../core/profiles.ts'

export const CHUNK = 80000
export type Words = Record<string, TimedWord[]>
export type Centroids = Record<string, { v: number[]; seconds: number }>

const wrap = <T>(r: IDBRequest<T>): Promise<T> => new Promise((ok, no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error) })
const over = (t: IDBTransaction): Promise<void> => new Promise((ok, no) => { t.oncomplete = () => ok(); t.onabort = t.onerror = () => no(t.error ?? new Error('没有保存成功')) })
const span = (sid: string, track?: Track): IDBKeyRange => (track ? IDBKeyRange.bound([sid, track, 0], [sid, track, Infinity]) : IDBKeyRange.bound([sid], [sid, []]))

export class Db {
  private db: IDBDatabase
  private constructor(db: IDBDatabase) { this.db = db }

  static open(name = 'cicada'): Promise<Db> {
    return new Promise((ok, no) => {
      const r = indexedDB.open(name, 1)
      r.onupgradeneeded = () => {
        const d = r.result
        for (const s of ['sessions', 'profiles']) d.createObjectStore(s, { keyPath: 'id' })
        for (const s of ['audio', 'words', 'voices', 'kv']) d.createObjectStore(s)
      }
      r.onsuccess = () => { r.result.onversionchange = () => r.result.close(); ok(new Db(r.result)) }
      r.onerror = () => no(r.error)
      r.onblocked = () => no(new Error('另一个喵记页面占用着数据，请先关闭它'))
    })
  }

  close(): void { this.db.close() }
  private store(name: string, mode: IDBTransactionMode = 'readonly'): IDBObjectStore { return this.db.transaction(name, mode).objectStore(name) }
  private async put(name: string, value: unknown, key?: IDBValidKey): Promise<void> { const s = this.store(name, 'readwrite'); s.put(value, key); await over(s.transaction) }

  sessions(): Promise<Session[]> { return wrap(this.store('sessions').getAll()) }
  session(id: string): Promise<Session | undefined> { return wrap(this.store('sessions').get(id)) }
  putSession(s: Session): Promise<void> { return this.put('sessions', s) }

  async remove(sid: string): Promise<void> {
    const t = this.db.transaction(['sessions', 'audio', 'words', 'voices'], 'readwrite')
    t.objectStore('sessions').delete(sid)
    t.objectStore('audio').delete(span(sid))
    t.objectStore('words').delete(sid)
    t.objectStore('voices').delete(sid)
    await over(t)
  }

  words(sid: string): Promise<Words> { return wrap<Words | undefined>(this.store('words').get(sid)).then(x => x ?? {}) }
  putWords(sid: string, w: Words): Promise<void> { return this.put('words', w, sid) }
  voices(sid: string): Promise<Centroids> { return wrap<Centroids | undefined>(this.store('voices').get(sid)).then(x => x ?? {}) }
  async commit(s: Session, words?: Words, voices?: Centroids): Promise<void> {
    const t = this.db.transaction(['sessions', 'words', 'voices'], 'readwrite')
    t.objectStore('sessions').put(s)
    if (words) t.objectStore('words').put(words, s.id)
    if (voices) t.objectStore('voices').put(voices, s.id)
    await over(t)
  }
  putVoices(sid: string, v: Centroids): Promise<void> { return this.put('voices', v, sid) }

  get<T>(key: string): Promise<T | undefined> { return wrap(this.store('kv').get(key)) }
  set(key: string, value: unknown): Promise<void> { return this.put('kv', value, key) }

  // 读和写在同一次操作里，几个标签页同时改也不会互相冲掉
  async change<T>(key: string, f: (old?: T) => T): Promise<T> {
    const s = this.store('kv', 'readwrite')
    let next!: T
    const r = s.get(key)
    r.onsuccess = () => { next = f(r.result as T | undefined); s.put(next, key) }
    await over(s.transaction)
    return next
  }

  profiles(): Promise<Profile[]> { return wrap(this.store('profiles').getAll()) }
  putProfile(p: Profile): Promise<void> { return this.put('profiles', p) }
  async dropProfiles(ids?: string[]): Promise<void> {
    const s = this.store('profiles', 'readwrite')
    if (ids) for (const id of ids) s.delete(id)
    else s.clear()
    await over(s.transaction)
  }

  putAudio(sid: string, track: Track, i: number, pcm: Int16Array): Promise<void> {
    return this.put('audio', pcm.buffer.byteLength === pcm.byteLength ? pcm.buffer : pcm.slice().buffer, [sid, track, i])
  }

  async audio(sid: string, track: Track, i: number): Promise<Int16Array<ArrayBuffer> | undefined> {
    const b = await wrap<ArrayBuffer | undefined>(this.store('audio').get([sid, track, i]))
    return b && new Int16Array(b)
  }

  async chunks(sid: string, track: Track): Promise<number> {
    const c = await wrap(this.store('audio').openKeyCursor(span(sid, track), 'prev'))
    return c ? (c.key as [string, Track, number])[2] + 1 : 0
  }

  async clearAudio(sid: string): Promise<void> { const s = this.store('audio', 'readwrite'); s.delete(span(sid)); await over(s.transaction) }

  async audioSizes(): Promise<Map<string, number>> {
    const out = new Map<string, number>()
    const keys = await wrap(this.store('audio').getAllKeys())
    for (const k of keys as [string, Track, number][]) out.set(k[0], (out.get(k[0]) ?? 0) + CHUNK * 2)
    return out
  }
}
