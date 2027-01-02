import { mask, log, type Entry } from '../core/log.ts'
import { displayTitle } from '../core/models.ts'
import { labels } from '../core/speakers.ts'
import { memoryText } from './memory.ts'
import { app, ASR_THREADS } from './app.ts'
import { SITE } from './site.ts'

const two = (n: number): string => String(n).padStart(2, '0')
export const stamp = (at: number): string => { const d = new Date(at); return `${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}:${two(d.getMinutes())}:${two(d.getSeconds())}` }
export const entryText = (e: Entry): string => `${e.text}${e.n ? ` ×${e.n}` : ''}`

const BUILD = new URL(import.meta.url).pathname.split('/').at(-1)
const mb = (n?: number): string => `${Math.round((n ?? 0) / 1e6)} MB`

function names(): string[] {
  const all = app.list.flatMap(s => [s.title, displayTitle(s), s.notes?.title, s.sourceFile, s.sourceFile?.replace(/\.[^.]+$/, ''), ...(s.web?.context?.attendees ?? '').split(/[、，,;；\s]+/), ...Object.values(s.voiceNames ?? {})])
  return [...new Set([...all, ...app.profiles.map(p => p.name)])].filter((x): x is string => !!x && x.trim().length > 1).sort((a, b) => b.length - a.length)
}

const own = (url: string, preset: string): string => (!url ? '没填' : url === preset ? '网站预设' : '自己填的')

export async function compose(what = '', note = ''): Promise<string> {
  const s = app.settings
  const nav = navigator as Navigator & { deviceMemory?: number }
  const room = await navigator.storage?.estimate?.().catch(() => undefined)
  const at = app.live?.session ?? app.current
  const state = [
    what && `提示：${mask(what)}`,
    `版本：${__VERSION__} ${BUILD}`,
    `浏览器：${nav.userAgent}`,
    `电脑：${nav.hardwareConcurrency} 核，内存 ${nav.deviceMemory ?? '未知'} GB，窗口 ${innerWidth}×${innerHeight}，${nav.onLine ? '有网' : '断网'}，识别线程 ${self.crossOriginIsolated ? ASR_THREADS : 1}`,
    memoryText(stamp),
    `存储：已用 ${mb(room?.usage)}，上限 ${mb(room?.quota)}`,
    `识别：${app.asrServer ? `识别服务（${own(s.asrApi.baseUrl, SITE.asr.baseUrl)}）` : '本机'}；AI 接口：${own(s.ai.baseUrl, SITE.ai.baseUrl)}；说话人：${s.speakers}；纪要：${s.notesWhen}；边听边翻译：${s.translate ? '开' : '关'}`,
    `会议：共 ${app.list.length} 场${app.live ? `，正在开会 ${Math.round(app.live.time)} 秒` : ''}${app.jobs.size ? `，正在处理 ${[...app.jobs.values()].map(j => j.kind).join('、')}` : ''}`,
    at && `打开的会议：${Math.round(at.web?.seconds ?? 0)} 秒，${at.lines.length} 句，${labels(at).any ? '分了说话人' : '没分说话人'}，${at.hasAudio ? '有录音' : '没有录音'}，${at.notes ? '有纪要' : '没有纪要'}${at.web?.pending ? `，没做完 ${at.web.pending.step}` : ''}`,
    '',
    '运行记录：',
    ...log.all().flatMap(e => [`${stamp(e.at)} ${e.bad ? '[出错] ' : ''}${entryText(e)}`, ...(e.where ?? []).map(w => `    ${w}`)]),
  ].filter((x, i) => x !== undefined && (i > 0 || x))
  const hide = names()
  const safe = hide.reduce((t, n) => t.replaceAll(n, '（名称）'), state.join('\n'))
  return `喵记问题报告 ${new Date().getFullYear()}-${stamp(Date.now())}（${Intl.DateTimeFormat().resolvedOptions().timeZone}）\n${note.trim() ? `说明：${note.trim()}\n` : ''}${safe}\n`
}

export async function send(what = '', note = ''): Promise<string> {
  let r: Response
  const body = await compose(what, note)
  try { r = await fetch(SITE.report, { method: 'POST', headers: { 'content-type': 'text/plain;charset=utf-8' }, body, credentials: 'omit', signal: AbortSignal.timeout(20000) }) } catch { throw new Error('报告没有发出去，请检查网络后再试') }
  const { id } = r.ok ? await r.json().catch(() => ({})) as { id?: string } : {}
  if (!id) throw new Error(`报告没有发出去，请过一会儿再试（${r.status}）`)
  log.note(`发了报告 ${id}`)
  return id
}
