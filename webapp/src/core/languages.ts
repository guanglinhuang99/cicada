// 识别服务返回的英文语言名，对应代码和中文名
const KNOWN: [string, string, string][] = [
  ['zh-CN', 'Chinese', '中文'], ['zh-CN', 'Cantonese', '粤语'], ['en', 'English', '英语'], ['ja', 'Japanese', '日语'], ['ko', 'Korean', '韩语'], ['de', 'German', '德语'], ['fr', 'French', '法语'],
  ['es', 'Spanish', '西班牙语'], ['pt', 'Portuguese', '葡萄牙语'], ['it', 'Italian', '意大利语'], ['ru', 'Russian', '俄语'], ['ar', 'Arabic', '阿拉伯语'], ['id', 'Indonesian', '印尼语'], ['th', 'Thai', '泰语'], ['vi', 'Vietnamese', '越南语'],
  ['tr', 'Turkish', '土耳其语'], ['hi', 'Hindi', '印地语'], ['ms', 'Malay', '马来语'], ['nl', 'Dutch', '荷兰语'], ['sv', 'Swedish', '瑞典语'], ['da', 'Danish', '丹麦语'], ['fi', 'Finnish', '芬兰语'], ['pl', 'Polish', '波兰语'],
  ['cs', 'Czech', '捷克语'], ['fil', 'Filipino', '菲律宾语'], ['fa', 'Persian', '波斯语'], ['el', 'Greek', '希腊语'], ['hu', 'Hungarian', '匈牙利语'], ['mk', 'Macedonian', '马其顿语'], ['ro', 'Romanian', '罗马尼亚语'],
]
const base = (code: string): string => code.split('-')[0]
const row = (code: string) => KNOWN.find(k => base(k[0]) === base(code))

export const AUTO = 'auto'
export const SPOKEN = ['ja', 'ko', 'de', 'fr']
export const chineseName = (code: string): string => row(code)?.[2] ?? code
export const englishName = (code: string): string => (base(code) === 'zh' ? 'Simplified Chinese' : row(code)?.[1] ?? code)
export const foreign = (code?: string): boolean => !!code && !/^(zh|en)\b/.test(code)

const codeOf = (label?: string): string | undefined => {
  const l = label?.trim().toLowerCase()
  return l ? KNOWN.find(k => k[1].toLowerCase() === l || base(k[0]) === base(l))?.[0] : undefined
}

// 一段声音里有两种语言时，服务给的语言名可能是另一种，用常用词再认一遍
const COMMON: Record<string, Set<string>> = Object.fromEntries(Object.entries({
  en: 'the of and to is that we for are this it will with have you be was not our i they can what but from would',
  de: 'der die das und ist wir nicht ein eine für den dem mit auf ich sie es zu von im haben werden auch sich wie aber oder sind hat bei',
  fr: 'le la les des et est nous pas un une pour dans que qui vous je il elle sur avec du ce sont mais au aux plus avons cette',
  es: 'el la los las y es que en un una para con por no se del nosotros pero como más está son lo',
}).map(([k, v]) => [k, new Set(v.split(' '))]))

function latin(text: string, label: string): string {
  const words = text.toLowerCase().match(/\p{L}+/gu) ?? []
  const count = (code: string) => words.filter(w => COMMON[code]?.has(w)).length
  const best = Object.keys(COMMON).reduce((a, b) => (count(b) > count(a) ? b : a))
  return count(best) >= 2 && count(best) > count(label) && (label in COMMON || label === 'zh-CN') ? best : label === 'zh-CN' ? 'en' : label
}

export function tally(text: string): { letters: number; han: number; kana: number; hangul: number } {
  const n = { letters: 0, han: 0, kana: 0, hangul: 0 }
  for (const c of text) {
    if (!/\p{L}/u.test(c)) continue
    n.letters++
    if (/\p{Script=Han}/u.test(c)) n.han++
    else if (/[\p{Script=Hiragana}\p{Script=Katakana}]/u.test(c)) n.kana++
    else if (/\p{Script=Hangul}/u.test(c)) n.hangul++
  }
  return n
}

// 日文也有不带假名的短句，靠日文里不用的字和长度分辨
const CHINESE = /[们这吗么吧呢啊哪您你她说话谁请让给还过进对时间问题应该经结组织计议讨论认识调资责负费质员业务产发变电开关书买卖为则总额险债权监财报账单线的]/u
const LONG = 12

// 没有语言名时来自本机识别，只有中文和英文
export function languageOf(text: string, label?: string): string {
  const { letters, han, kana, hangul } = tally(text)
  const said = codeOf(label)
  if (!letters) return said ?? 'zh-CN'
  if (said) {
    if (hangul * 4 >= letters) return 'ko'
    if (kana > 1 && kana * 5 >= letters) return 'ja'
  }
  if ((han + kana + hangul) * 5 >= letters) return said === 'ja' && han < LONG && !CHINESE.test(text) ? 'ja' : 'zh-CN'
  if (!said) return 'en'
  return /\p{Script=Latin}/u.test(text) ? latin(text, /^(ja|ko)$/.test(said) ? 'en' : said) : said
}

const ENDS = /(?<=[。！？!?]["”’」』）)»]*)|(?<=\p{L}{2}[.]["”’)»]*)(?=\s|[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}])/u
export function byLanguage(text: string, label?: string): { text: string; lang: string }[] {
  const out: { text: string; lang: string }[] = []
  for (const part of text.split(ENDS)) {
    if (!part) continue
    const last = out.at(-1)
    const lang = /\p{L}/u.test(part) || !last ? languageOf(part, label) : last.lang
    if (last?.lang === lang) last.text += part
    else out.push({ text: part, lang })
  }
  return out
}
