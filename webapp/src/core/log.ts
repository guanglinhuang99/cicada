export interface Entry { at: number; text: string; bad?: boolean; where?: string[]; n?: number }

const KEY = 'miuji-log'
const KEEP = 200
const LONGEST = 300
const FRAMES = 6

const disk = (): Storage | undefined => { try { return globalThis.localStorage } catch { return undefined } }
const file = (url: string): string => url.replace(/[?#].*$/, '').split('/').at(-1) ?? ''
const shortUrl = (url: string): string => { const own = globalThis.location?.origin; return own && url.replace(/^blob:/, '').startsWith(`${own}/`) ? file(url) : '网址' }

export const mask = (text: string): string => text
  .replace(/"[\s\S]*"/g, '"…"')
  .replace(/“[^”]*”/g, '“…”')
  .replace(/「[^」]*」/g, '「…」')
  .replace(/（[\s\S]*）/g, x => (/^（\d+）$/.test(x) ? x : '（…）'))
  .replace(/(?<![A-Za-z])'([^']*)'/g, (x, w: string) => (/^[\w.$-]{1,40}$/.test(w) ? x : "'…'"))
  .replace(/\b(?:https?|wss?|blob|file|chrome-extension):[^\s，。）)]+/g, shortUrl)
  .replace(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, '邮箱')
  .replace(/\b(?:sk|key)-[\w-]{6,}|\bBearer\s+\S+/gi, '…')
  .slice(0, LONGEST)

export function frames(e: Error): string[] {
  return (e.stack ?? '').replace(e.message, '').split('\n').filter(l => /^\s*at |@.*:\d+/.test(l)).slice(0, FRAMES).map(l => l.trim().replace(/[a-z-]+:\/\/[^\s)]*\//gi, '').slice(0, 160))
}

let list: Entry[] = []
const listeners = new Set<() => void>()
const read = (): Entry[] => {
  try { const x = JSON.parse(disk()?.getItem(KEY) ?? 'null') as unknown; if (Array.isArray(x)) return x as Entry[] } catch { return list }
  return list
}
const write = (next: Entry[]): void => {
  list = next.slice(-KEEP)
  try { disk()?.setItem(KEY, JSON.stringify(list)) } catch { /* 存不下时只留在内存里 */ }
  for (const f of [...listeners]) f()
}

function push(e: Entry): void {
  const now = read()
  const last = now.at(-1)
  write(last && last.text === e.text && !!last.bad === !!e.bad ? [...now.slice(0, -1), { ...last, at: e.at, n: (last.n ?? 1) + 1 }] : [...now, e])
}

export const log = {
  subscribe: (f: () => void): (() => void) => { listeners.add(f); return () => listeners.delete(f) },
  snapshot: (): Entry[] => list,
  all: (): Entry[] => (list = read()),
  clear: (): void => write([]),
  note: (text: string): void => push({ at: Date.now(), text: mask(text) }),
  bad(e: unknown, doing = ''): void {
    const x = e as { name?: string; kind?: string } | undefined
    if (x?.name === 'AbortError' || x?.kind === 'aborted') return
    const message = e instanceof Error || e instanceof DOMException ? e.message || e.name : String(e)
    const name = x?.name && !['Error', 'AiError', 'CaptureError'].includes(x.name) ? `${x.name}：` : ''
    const where = e instanceof Error ? frames(e) : []
    push({ at: Date.now(), text: (doing && `${doing}：`) + name + mask(message), bad: true, ...(where.length ? { where } : {}) })
  },
}
list = read()
