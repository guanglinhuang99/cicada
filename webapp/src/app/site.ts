import type { AsrConfig } from '../asr/remote.ts'
import type { AiConfig } from '../core/llm.ts'

const env = import.meta.env
const full = (url?: string): string => (url ? new URL(url, globalThis.location?.href ?? 'http://localhost/').href.replace(/\/$/, '') : '')

export const SITE: { asr: AsrConfig; ai: AiConfig; industry: string } = {
  asr: { baseUrl: full(env.VITE_ASR_URL), key: '', model: env.VITE_ASR_MODEL ?? '' },
  ai: { baseUrl: full(env.VITE_AI_URL), key: '', model: env.VITE_AI_MODEL ?? '' },
  industry: env.VITE_INDUSTRY ?? '保险资产管理',
}
