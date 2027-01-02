import type { AsrConfig } from '../asr/remote.ts'
import type { AiConfig } from '../core/llm.ts'
import type { TtsConfig } from '../audio/speech.ts'

const env = import.meta.env
const full = (url?: string): string => (url ? new URL(url, globalThis.location?.href ?? 'http://localhost/').href.replace(/\/$/, '') : '')

export const SITE: { asr: AsrConfig; ai: AiConfig; tts: TtsConfig; mic: boolean; report: string; industry: string } = {
  asr: { baseUrl: full(env.VITE_ASR_URL), key: '', model: env.VITE_ASR_MODEL ?? '' },
  ai: { baseUrl: full(env.VITE_AI_URL), key: '', model: env.VITE_AI_MODEL ?? '' },
  tts: { baseUrl: full(env.VITE_TTS_URL), key: '', model: env.VITE_TTS_MODEL ?? '', voices: env.VITE_TTS_VOICES ? JSON.parse(env.VITE_TTS_VOICES) : { male: {}, female: {} } },
  mic: !!env.VITE_MIC_SITE,
  report: full(env.VITE_REPORT_URL),
  industry: env.VITE_INDUSTRY ?? '保险资产管理',
}
