import type { AsrConfig } from '../asr/remote.ts'
import type { AiConfig } from '../core/llm.ts'
import type { Template } from '../core/notes.ts'
import { AUTO } from '../core/languages.ts'
import type { Line, Session } from '../core/models.ts'
import type { Source } from '../audio/capture.ts'
import type { Tone } from '../audio/speech.ts'
import { SITE } from './site.ts'

type Preset = Pick<AsrConfig, 'baseUrl' | 'model'>

export interface Settings {
  theme: 'system' | 'light' | 'dark'
  room: boolean
  mic: boolean
  micId: string
  engine: 'local' | 'server'
  asrApi: AsrConfig
  spoken: string
  preset?: { asr: Preset; ai: Preset }
  remote: Source | 'none'
  heardOthers: boolean
  echo: boolean
  noise: boolean
  onlyMe: boolean
  dedupe: boolean
  bias: boolean
  boost: number
  speakers: 'after' | 'live' | 'off'
  memory: boolean
  ai: AiConfig
  notesWhen: 'live' | 'after' | 'off'
  template: string
  templates: Template[]
  notesLanguage: string
  notesExtra: string
  translate: boolean
  target: string
  tone: Tone
  cable: boolean
  translateExtra: string
  display: 'both' | 'source' | 'target'
  subtitleSize: number
  textSize: number
  follow: boolean
  hiddenNotes: boolean
  hiddenList: boolean
  alerts: boolean
  skippedWords: string[]
}

export const DEFAULTS: Settings = {
  theme: 'system', room: false, mic: true, micId: '', engine: 'local', asrApi: { baseUrl: '', key: '', model: '' }, spoken: '', remote: 'app', heardOthers: false, echo: true, noise: true, onlyMe: true, dedupe: true, bias: true, boost: 2,
  speakers: 'after', memory: false, ai: { baseUrl: '', key: '', model: '' }, notesWhen: 'after', template: 'cicada', templates: [], notesLanguage: 'zh-CN', notesExtra: '',
  translate: false, target: 'auto', tone: 'male', cable: false, translateExtra: '', display: 'both', subtitleSize: 28, textSize: 15, follow: true, hiddenNotes: false, hiddenList: false, alerts: true, skippedWords: [],
}

type Saved = Partial<Settings> & { autoNotes?: boolean; score?: number; voices?: boolean; asr?: string }
const BOOST: Record<number, number> = { 0.8: 1.3, 1.3: 2, 2: 2.5 }

const origin = (url: string): string => { try { return new URL(url).origin } catch { return '' } }

const unusable = (url: string): boolean => /^http:\/\/(?!localhost|127\.)/.test(url) || /^https:\/\/(10|192\.168|172\.(1[6-9]|2\d|3[01])|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7]))\.[\d.]+(:|\/|$)/.test(url)

function follow<T extends AsrConfig & { notesModel?: string }>(saved: T | undefined, now: AsrConfig, was?: Preset): T | AsrConfig {
  if (!now.baseUrl) return saved ?? { ...now }
  const preset = { baseUrl: now.baseUrl, model: now.model }
  if (!saved?.baseUrl.trim()) return { ...saved, ...preset, key: saved?.key ?? '' }
  const blocked = now.baseUrl.startsWith('https:') && unusable(saved.baseUrl.trim())
  if (blocked) return { ...preset, key: '' }
  if (was) return saved.baseUrl === was.baseUrl && saved.model === was.model ? { ...saved, ...preset } : saved
  if (origin(saved.baseUrl) === origin(now.baseUrl)) return { ...saved, ...preset, ...(saved.model !== now.model ? { notesModel: '' } : {}) }
  return saved
}

export function asrConfig(s: Settings): AsrConfig | undefined {
  const { baseUrl, key, model } = s.asrApi
  if (s.engine !== 'server' || !baseUrl.trim() || !model.trim()) return undefined
  const same = baseUrl.trim().replace(/\/+$/, '') === s.ai.baseUrl.trim().replace(/\/+$/, '')
  return { baseUrl, model, key: key.trim() || (same ? s.ai.key : '') }
}

export function restore(saved?: Saved, site: Omit<typeof SITE, 'tts' | 'mic' | 'report'> = SITE): Settings {
  const { autoNotes, score, voices, asr, ...rest } = saved ?? {}
  return { ...DEFAULTS, ...(autoNotes === false ? { notesWhen: 'off' } : {}), ...(voices === false ? { speakers: 'off' } : {}), ...(score && BOOST[score] ? { boost: BOOST[score] } : {}), engine: asr === 'server' || site.asr.baseUrl ? 'server' : 'local', ...rest, asrApi: follow(rest.asrApi, site.asr, rest.preset?.asr), ai: follow(rest.ai, site.ai, rest.preset?.ai), preset: { asr: { baseUrl: site.asr.baseUrl, model: site.asr.model }, ai: { baseUrl: site.ai.baseUrl, model: site.ai.model } } }
}

// 中文译成会上的外语：选了哪种就用哪种，没选就看会上说得最多的是哪种
export function abroad(spoken: string | undefined, lines: Line[] = []): string {
  if (spoken && spoken !== AUTO) return spoken
  const n = new Map<string, number>()
  for (const l of lines) if (l.srcLang && !/^zh/.test(l.srcLang)) n.set(l.srcLang, (n.get(l.srcLang) ?? 0) + 1)
  return [...n].reduce((a, b) => (b[1] > a[1] ? b : a), ['en', n.get('en') ?? 0])[0]
}

export const targetFor = (s: Settings, lang: string, at?: Session): string => (s.target !== 'auto' ? s.target : /^zh/.test(lang) ? abroad(at?.web?.language, at?.lines) : 'zh-CN')
