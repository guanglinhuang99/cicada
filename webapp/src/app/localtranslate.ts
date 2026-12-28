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
const made = new Map<string, Promise<Translator>>()

export function translator(from: string, to: string, onProgress?: (done: number) => void): Promise<Translator> {
  const o: Pair = { sourceLanguage: base(from), targetLanguage: base(to) }
  const key = `${o.sourceLanguage}>${o.targetLanguage}`
  let t = made.get(key)
  if (!t) {
    t = api!.create({ ...o, monitor: m => m.addEventListener('downloadprogress', e => onProgress?.(e.loaded)) }).catch(e => {
      made.delete(key)
      const name = (e as Error).name
      throw new Error(name === 'NotAllowedError' ? '翻译组件还没有下载，请再点一次“边听边翻译”。' : name === 'NotSupportedError' ? '这个浏览器用不了自带的翻译，可以在“设置 › AI 服务”里填 AI 接口。' : '翻译组件没有下载成功，请检查网络后再试。')
    })
    made.set(key, t)
  }
  return t
}

export const translateHere = async (text: string, from: string, to: string): Promise<string> => (await translator(from, to)).translate(text)
