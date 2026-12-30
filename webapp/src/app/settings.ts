import type { AsrConfig } from '../asr/remote.ts'
import type { AiConfig } from '../core/llm.ts'
import type { Template } from '../core/notes.ts'
import type { Source } from '../audio/capture.ts'
import { SITE } from './site.ts'

export interface Settings {
  theme: 'system' | 'light' | 'dark'
  room: boolean
  mic: boolean
  micId: string
  engine: 'local' | 'server'
  asrApi: AsrConfig
  remote: Source | 'none'
  echo: boolean
  noise: boolean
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
  translateExtra: string
  display: 'both' | 'source' | 'target'
  subtitleSize: number
  textSize: number
  follow: boolean
  hiddenNotes: boolean
  hiddenList: boolean
}

export const DEFAULTS: Settings = {
  theme: 'system', room: false, mic: true, micId: '', engine: 'local', asrApi: { baseUrl: '', key: '', model: '' }, remote: 'app', echo: true, noise: true, dedupe: true, bias: true, boost: 2,
  speakers: 'after', memory: false, ai: { baseUrl: '', key: '', model: '' }, notesWhen: 'after', template: 'cicada', templates: [], notesLanguage: 'zh-CN', notesExtra: '',
  translate: false, target: 'auto', translateExtra: '', display: 'both', subtitleSize: 28, textSize: 15, follow: true, hiddenNotes: false, hiddenList: false,
}

type Saved = Partial<Settings> & { autoNotes?: boolean; score?: number; voices?: boolean; asr?: string }
const BOOST: Record<number, number> = { 0.8: 1.3, 1.3: 2, 2: 2.5 }

const filled = <T extends AsrConfig>(c?: T): c is T => !!(c?.baseUrl || c?.key || c?.model)

export function asrConfig(s: Settings): AsrConfig | undefined {
  const { baseUrl, key, model } = s.asrApi
  if (s.engine !== 'server' || !baseUrl.trim() || !model.trim()) return undefined
  const same = baseUrl.trim().replace(/\/+$/, '') === s.ai.baseUrl.trim().replace(/\/+$/, '')
  return { baseUrl, model, key: key.trim() || (same ? s.ai.key : '') }
}

export function restore(saved?: Saved, site = SITE): Settings {
  const { autoNotes, score, voices, asr, ...rest } = saved ?? {}
  return { ...DEFAULTS, ...(autoNotes === false ? { notesWhen: 'off' } : {}), ...(voices === false ? { speakers: 'off' } : {}), ...(score && BOOST[score] ? { boost: BOOST[score] } : {}), engine: asr === 'server' || site.asr.baseUrl ? 'server' : 'local', ...rest, asrApi: filled(rest.asrApi) ? rest.asrApi : { ...site.asr }, ai: filled(rest.ai) ? { ...DEFAULTS.ai, ...rest.ai } : { ...site.ai } }
}

export const targetFor = (s: Settings, lang: string): string => (s.target !== 'auto' ? s.target : /^zh/.test(lang) ? 'en' : 'zh-CN')
