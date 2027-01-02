import type { App } from './app.ts'
import { fileName, frontmatter, markdown, stem } from '../core/export.ts'
import { log } from '../core/log.ts'
import type { Session } from '../core/models.ts'
import { hash, writeAbout, writeSound, writeText } from '../store/backup.ts'

interface Index { files: Record<string, string>; written: Record<string, string>; sounds?: Record<string, string> }
type Dir = FileSystemDirectoryHandle & { queryPermission?: (o: object) => Promise<PermissionState>; requestPermission?: (o: object) => Promise<PermissionState> }
type Write = (parts: BlobPart[]) => Promise<void>
const RW = { mode: 'readwrite' }

abstract class Folder {
  dir?: Dir
  state: 'off' | 'ok' | 'ask' | 'missing' | 'failed' = 'off'
  problem = ''
  protected index: Index = { files: {}, written: {} }
  protected due = new Set<string>()
  private timer?: ReturnType<typeof setTimeout>
  private work: Promise<void> = Promise.resolve()
  protected app: App
  protected abstract readonly key: string
  protected abstract readonly wait: number
  protected constructor(app: App) { this.app = app }

  static readonly supported = 'showDirectoryPicker' in globalThis

  protected async load(): Promise<this> {
    this.dir = await this.app.db.get<Dir>(this.key).catch(() => undefined)
    if (this.dir) this.state = await this.dir.queryPermission?.(RW) === 'granted' ? 'ok' : 'ask'
    return this
  }

  async choose(): Promise<void> {
    const pick = (globalThis as unknown as { showDirectoryPicker: (o: object) => Promise<Dir> }).showDirectoryPicker
    let dir: Dir
    try { dir = await pick({ id: this.key === 'folder' ? 'cicada' : 'miuji-backup', mode: 'readwrite' }) } catch (e) { if ((e as Error).name === 'AbortError') return; throw e }
    this.dir = dir
    this.state = 'ok'
    await this.app.db.set(this.key, dir)
    await this.app.db.set(`${this.key}-index`, { files: {}, written: {} } satisfies Index)
    this.chosen()
    this.app.changed()
  }
  protected chosen(): void {}

  async allow(): Promise<void> { if (this.dir && await this.dir.requestPermission?.(RW) === 'granted') { this.state = 'ok'; this.chosen(); await this.flush() } this.app.changed() }
  async off(): Promise<void> { this.dir = undefined; this.state = 'off'; await this.app.db.set(this.key, undefined); this.app.changed() }

  note(id = ''): void {
    if (!this.dir) return
    this.due.add(id)
    this.soon()
  }
  private soon(): void { clearTimeout(this.timer); this.timer = setTimeout(() => void this.flush(), this.wait) }

  all(): void { if (!this.dir) return; for (const s of this.app.list) this.due.add(s.id); void this.flush() }

  flush(): Promise<void> { this.work = this.work.then(() => this.write()).catch(this.app.fail); return this.work }

  protected busy(s?: Session): boolean { const { app } = this; return !!s && (!s.endedAt || !!s.importing || app.live?.id === s.id || app.working(s.id) || app.notesState.get(s.id)?.state === 'updating') }
  protected abstract store(id: string, names: Set<string>): Promise<void>

  private async write(): Promise<void> {
    if (!this.dir || this.state === 'ask' || this.state === 'missing' || !this.due.size) return
    // 还在处理的会议先不写，过一会儿再来
    if ([...this.due].some(id => this.busy(this.app.get(id)))) this.soon()
    if ([...this.due].every(id => this.busy(this.app.get(id)))) return
    await navigator.locks.request(`cicada-${this.key}`, async () => {
      this.index = await this.app.db.get<Index>(`${this.key}-index`) ?? this.index
      try {
        const names = new Set<string>()
        for await (const n of (this.dir as unknown as { keys(): AsyncIterable<string> }).keys()) names.add(n)
        for (const id of [...this.due]) {
          if (this.busy(this.app.get(id))) continue
          this.due.delete(id)
          try { await this.store(id, names) } catch (e) { this.due.add(id); throw e }
        }
        if (this.state !== 'ok') { this.state = 'ok'; this.app.changed() }
      } catch (e) {
        const kind = (e as Error).name
        log.bad(e, '写入文件夹')
        this.state = kind === 'NotFoundError' ? 'missing' : kind === 'NotAllowedError' ? 'ask' : 'failed'
        this.problem = kind === 'QuotaExceededError' ? '磁盘空间不够' : '文件夹写不进去'
        this.app.changed()
      }
    })
  }

  protected async put(name: string, fill: (write: Write) => Promise<void>): Promise<void> {
    const w = await (await this.dir!.getFileHandle(name, { create: true })).createWritable()
    try { await fill(async parts => { await w.write(new Blob(parts)) }); await w.close() } catch (e) { await w.abort().catch(() => {}); throw e }
  }

  // 改了标题就换文件名，旧的删掉
  protected async rename(id: string, s: Session, names: Set<string>, ext: string, fill: (write: Write) => Promise<void>): Promise<void> {
    const old = this.index.files[id]
    const base = stem(s)
    const keep = old && names.has(old) && old.startsWith(base) && /^( \d+)?$/.test(old.slice(base.length, -ext.length))
    const name = keep ? old : fileName(base, n => names.has(n) || Object.entries(this.index.files).some(([k, f]) => k !== id && f === n), ext)
    await this.put(name, fill)
    names.add(name)
    if (old && old !== name && names.has(old)) { await this.dir!.removeEntry(old).catch(() => {}); names.delete(old) }
    this.index.files[id] = name
  }

  protected keep(): Promise<void> { return this.app.db.set(`${this.key}-index`, this.index) }
}

export class FolderExport extends Folder {
  protected readonly key = 'folder'
  protected readonly wait = 2500
  static open(app: App): Promise<FolderExport> { return new FolderExport(app).load() }
  note(id = ''): void { if (id) super.note(id) }

  protected async store(id: string, names: Set<string>): Promise<void> {
    const s = this.app.get(id)
    if (!s?.lines.length) return
    const body = frontmatter(s) + markdown(s)
    if (this.index.written[id] === body && this.index.files[id]) return
    await this.rename(id, s, names, '.md', w => w([body]))
    this.index.written[id] = body
    await this.keep()
  }
}

const ABOUT = '设置、词库和声纹.miuji'
const mark = (o: unknown): string => { const t = JSON.stringify(o); return `${t.length}-${hash(t)}` }

// 会议在喵记里删掉后，备份文件留着
export class AutoBackup extends Folder {
  protected readonly key = 'backup'
  protected readonly wait = 15000
  static open(app: App): Promise<AutoBackup> { return new AutoBackup(app).load() }
  protected chosen(): void { this.all() }
  all(): void { this.due.add(''); super.all() }
  // 开会时不写大文件，会后再备份
  protected busy(s?: Session): boolean { return super.busy(s) || (!!s && !!this.app.live) }

  protected async store(id: string, names: Set<string>): Promise<void> {
    const { db } = this.app
    const has = (name?: string) => !!name && names.has(name)
    if (!id) {
      const about = this.app.about()
      const now = mark(about)
      if (this.index.written[''] === now && has(ABOUT)) return
      await this.put(ABOUT, w => writeAbout(about, w))
      this.index.written[''] = now
      return this.keep()
    }
    const s = this.app.get(id)
    if (!s || (!s.lines.length && !s.hasAudio)) return
    const now = mark({ ...s, web: { ...s.web, pending: undefined } })
    if (this.index.written[id] !== now || !has(this.index.files[id])) {
      await this.rename(id, s, names, '.miuji', w => writeText(db, s, w))
      this.index.written[id] = now
      await this.keep()
    }
    const sounds = (this.index.sounds ??= {})
    if (!s.hasAudio || has(sounds[id])) return
    const name = `录音 ${id}.miuji`
    await this.put(name, w => writeSound(db, id, w))
    sounds[id] = name
    await this.keep()
  }
}
