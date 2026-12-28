import type { App } from './app.ts'
import { fileName, frontmatter, markdown, stem } from '../core/export.ts'

interface Index { files: Record<string, string>; written: Record<string, string> }
type Dir = FileSystemDirectoryHandle & { queryPermission?: (o: object) => Promise<PermissionState>; requestPermission?: (o: object) => Promise<PermissionState> }
const RW = { mode: 'readwrite' }

export class FolderExport {
  dir?: Dir
  state: 'off' | 'ok' | 'ask' | 'missing' = 'off'
  private index: Index = { files: {}, written: {} }
  private due = new Set<string>()
  private timer?: ReturnType<typeof setTimeout>
  private work: Promise<void> = Promise.resolve()
  private app: App
  private constructor(app: App) { this.app = app }

  static readonly supported = 'showDirectoryPicker' in globalThis

  static async open(app: App): Promise<FolderExport> {
    const f = new FolderExport(app)
    f.dir = await app.db.get<Dir>('folder').catch(() => undefined)
    f.index = await app.db.get<Index>('folder-index') ?? f.index
    if (f.dir) f.state = await f.dir.queryPermission?.(RW) === 'granted' ? 'ok' : 'ask'
    return f
  }

  async choose(): Promise<void> {
    const pick = (globalThis as unknown as { showDirectoryPicker: (o: object) => Promise<Dir> }).showDirectoryPicker
    let dir: Dir
    try { dir = await pick({ id: 'cicada', mode: 'readwrite' }) } catch (e) { if ((e as Error).name === 'AbortError') return; throw e }
    this.dir = dir
    this.index = { files: {}, written: {} }
    this.state = 'ok'
    await this.app.db.set('folder', dir)
    await this.app.db.set('folder-index', this.index)
    this.app.changed()
  }

  async allow(): Promise<void> { if (this.dir && await this.dir.requestPermission?.(RW) === 'granted') { this.state = 'ok'; await this.flush() } this.app.changed() }
  async off(): Promise<void> { this.dir = undefined; this.state = 'off'; await this.app.db.set('folder', undefined); this.app.changed() }

  note(id: string): void {
    if (!this.dir) return
    this.due.add(id)
    clearTimeout(this.timer)
    this.timer = setTimeout(() => void this.flush(), 2500)
  }

  all(): void { for (const s of this.app.list) this.due.add(s.id); void this.flush() }

  flush(): Promise<void> { this.work = this.work.then(() => this.write()).catch(this.app.fail); return this.work }

  private async write(): Promise<void> {
    if (!this.dir || this.state !== 'ok' || !this.due.size) return
    for (const id of [...this.due]) {
      const s = this.app.get(id)
      if (s && (!s.endedAt || s.importing || this.app.live?.id === id || this.app.jobs.has(id) || this.app.notesState.get(id)?.state === 'updating')) continue
      if (!s?.lines.length) { this.due.delete(id); continue }
      const body = frontmatter(s) + markdown(s)
      const base = stem(s)
      const old = this.index.files[id]
      if (this.index.written[id] === body && old) { this.due.delete(id); continue }
      try {
        const names = new Set<string>()
        for await (const n of (this.dir as unknown as { keys(): AsyncIterable<string> }).keys()) names.add(n)
        const keep = old && old.replace(/( \d+)?\.md$/, '') === base && names.has(old)
        const name = keep ? old : fileName(base, n => names.has(n) || Object.entries(this.index.files).some(([k, f]) => k !== id && f === n))
        const w = await (await this.dir.getFileHandle(name, { create: true })).createWritable()
        await w.write(body)
        await w.close()
        if (old && old !== name && names.has(old)) await this.dir.removeEntry(old).catch(() => {})
        this.index.files[id] = name
        this.index.written[id] = body
        this.due.delete(id)
        await this.app.db.set('folder-index', this.index)
      } catch (e) {
        const kind = (e as Error).name
        this.state = kind === 'NotFoundError' ? 'missing' : 'ask'
        this.app.changed()
        return
      }
    }
  }

  nameOf(id: string): string | undefined { return this.dir && this.state === 'ok' ? this.index.files[id] : undefined }
}
