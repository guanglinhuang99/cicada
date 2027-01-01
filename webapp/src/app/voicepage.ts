import type { Order, TtsConfig } from '../audio/speech.ts'

export type ToPage = { type: 'hello' } | { type: 'say'; id: string; config: TtsConfig; order: Order } | { type: 'bye' }
export type FromPage = { type: 'here'; locked: boolean } | { type: 'began'; id: string } | { type: 'soon'; id: string } | { type: 'ended'; id: string; problem?: string } | { type: 'gone' }

export const VOICE_PAGE = '#voice'
export const channel = (): BroadcastChannel => new BroadcastChannel('cicada-voice')
