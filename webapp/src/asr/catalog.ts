export interface ModelFile { file: string; name: string; bytes: number; download: number; sha256: string; langs?: string[] }

export const UPSTREAM = '39021c5372df3d311c9968583c60331e03ab097b'
export const VAD = 'silero_vad.onnx'
export const LID = 'tinylid.bin'

export const MODELS: ModelFile[] = [
  { file: 'zh.tzf', name: '中文（普通话，可夹英文）', bytes: 49852403, download: 37.2e6, sha256: '77e634e6b16298862169df056b9f279dc9d4fd13f982eccc4f690c86a35e1bdd', langs: ['zh-Hans'] },
  { file: 'en-ru-uk.tzf', name: '英文', bytes: 38257705, download: 33.4e6, sha256: '78ab8bfdf294829dcc804ec9403283bb9ce4e69483ea59812c49ea5934b7ee69', langs: ['en'] },
  { file: VAD, name: '语音检测', bytes: 2204103, download: 1.9e6, sha256: 'f6f4407b41e05e277e7f5cfd9b9ae957b1dfe763c6076a934734c0b448e09b31' },
  { file: LID, name: '自动判断语言', bytes: 4443098, download: 3.9e6, sha256: 'fd4535843d26625a3267b5ca269e145007c62188da718672930bb409653e64bc' },
]

export const LANGUAGES: [string, string][] = [['zh-Hans', '中文（可夹英文）'], ['auto', '自动判断'], ['en', '英文']]
export const languageName = (code: string): string => LANGUAGES.find(l => l[0] === code)?.[1] ?? code

export const modelOf = (lang: string): ModelFile => MODELS.find(m => m.langs?.includes(lang)) ?? MODELS[0]
export const needed = (lang: string): string[] => [modelOf(lang === 'auto' ? 'zh-Hans' : lang).file, VAD, ...(lang === 'auto' ? [LID] : [])]
export const CANDIDATES = 'zh-Hans,en'

export const sources = (file: string, base: string): string[] => [
  `${base}models/${file}.gz`,
  `https://huggingface.co/TelegramMessenger/TinyASR/resolve/main/models/${file}.gz`,
  `https://raw.githubusercontent.com/dkaraush/tinyasr/${UPSTREAM}/models/${file}.gz`,
]
