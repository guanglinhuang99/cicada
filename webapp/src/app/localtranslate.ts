interface Translator { translate(text: string): Promise<string> }
interface Monitor { addEventListener(type: 'downloadprogress', f: (e: { loaded: number }) => void): void }
interface Api {
  availability(o: Pair): Promise<'unavailable' | 'downloadable' | 'downloading' | 'available'>
  create(o: Pair & { monitor?: (m: Monitor) => void }): Promise<Translator>
}
interface Pair { sourceLanguage: string; targetLanguage: string }

const api = (globalThis as { Translator?: Api }).Translator
export const localTranslation = !!api

const base = (lang: string) => lang.split('-')[0]
const pair = (from: string, to: string) => `${base(from)}>${base(to)}`
const made = new Map<string, Promise<Translator>>()
const ready = new Set<string>()
export const translatorReady = (from: string, to: string): boolean => ready.has(pair(from, to))

export function translator(from: string, to: string, onProgress?: (done: number) => void): Promise<Translator> {
  const o: Pair = { sourceLanguage: base(from), targetLanguage: base(to) }
  const key = pair(from, to)
  let t = made.get(key)
  if (!t) {
    t = api!.create({ ...o, monitor: m => m.addEventListener('downloadprogress', e => onProgress?.(e.loaded)) }).then(x => { ready.add(key); return x }).catch(e => {
      made.delete(key)
      const name = (e as Error).name
      throw new Error(name === 'NotAllowedError' ? '翻译组件还没有准备好，请在页面上点一下再试。' : name === 'NotSupportedError' ? '这个浏览器用不了自带的翻译，可以在“设置 › AI 服务”里填 AI 接口。' : '翻译组件没有下载成功，请检查网络后再试。')
    })
    made.set(key, t)
  }
  return t
}

export const translateHere = async (text: string, from: string, to: string): Promise<string> => (await translator(from, to)).translate(text)
