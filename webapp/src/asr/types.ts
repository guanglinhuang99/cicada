export interface Word { text: string; start: number; end: number; join?: boolean }
export type AsrEvent =
  | { type: 'commit'; words: Word[]; until?: number }
  | { type: 'partial'; words: Word[] }
  | { type: 'eou' }
