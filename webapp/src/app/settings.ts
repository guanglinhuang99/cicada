import type { AiConfig } from '../core/llm.ts'
import type { Template } from '../core/notes.ts'
import type { Source } from '../audio/capture.ts'

export interface Settings {
  theme: 'system' | 'light' | 'dark'
  language: string
  room: boolean
  mic: boolean
  micId: string
  remote: Source | 'none'
  echo: boolean
  noise: boolean
  dedupe: boolean
  bias: boolean
  score: number
  voices: boolean
  memory: boolean
  ai: AiConfig
  autoNotes: boolean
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
  theme: 'system', language: 'zh-Hans', room: false, mic: true, micId: '', remote: 'app', echo: true, noise: true, dedupe: true, bias: true, score: 1.3,
  voices: true, memory: false, ai: { baseUrl: '', key: '', model: '' }, autoNotes: true, template: 'cicada', templates: [], notesLanguage: 'zh-CN', notesExtra: '',
  translate: false, target: 'auto', translateExtra: '', display: 'both', subtitleSize: 28, textSize: 15, follow: true, hiddenNotes: false, hiddenList: false,
}

export const targetFor = (s: Settings, lang: string): string => (s.target !== 'auto' ? s.target : /^zh/.test(lang) ? 'en' : 'zh-CN')
