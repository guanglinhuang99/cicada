const ONES = 'zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen'.split(' ')
const TENS = '- - twenty thirty forty fifty sixty seventy eighty ninety'.split(' ')
const SCALES: [number, string][] = [[1e12, 'trillion'], [1e9, 'billion'], [1e6, 'million'], [1e3, 'thousand'], [100, 'hundred']]
const ORDINALS: Record<string, string> = { one: 'first', two: 'second', three: 'third', five: 'fifth', eight: 'eighth', nine: 'ninth', twelve: 'twelfth' }
const MONEY: Record<string, string> = { $: 'dollars', US$: 'US dollars', HK$: 'Hong Kong dollars', '€': 'euros', '£': 'pounds', '¥': 'RMB', '￥': 'RMB' }
const MONTH = '(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|June?|July?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\\.?'
const NUM = '\\d{1,3}(?:,\\d{3})+(?:\\.\\d+)?|\\d+(?:\\.\\d+)?'
const SCALE = 'hundred|thousand|million|billion|trillion'

const each = (digits: string): string => [...digits].map(d => ONES[Number(d)]).join(' ')

function whole(n: number): string {
  if (n < 20) return ONES[n]
  if (n < 100) return TENS[Math.floor(n / 10)] + (n % 10 ? '-' + ONES[n % 10] : '')
  const [size, name] = SCALES.find(([s]) => n >= s)!
  return `${whole(Math.floor(n / size))} ${name}${n % size ? ' ' + whole(n % size) : ''}`
}

function number(raw: string): string {
  const [int, part] = raw.replace(/,/g, '').split('.')
  const head = (int.length > 1 && int[0] === '0') || (int.length > 6 && !raw.includes(',') && !/0{3}$/.test(int)) || int.length > 15 ? each(int) : whole(Number(int))
  return part ? `${head} point ${each(part)}` : head
}

function year(raw: string): string {
  const n = Number(raw), rest = n % 100
  if (n % 1000 < 10) return whole(n)
  return `${whole(Math.floor(n / 100))} ${rest ? (rest < 10 ? 'oh ' : '') + whole(rest) : 'hundred'}`
}

const ordinal = (n: number): string => whole(n).replace(/[a-z]+$/, w => ORDINALS[w] ?? (w.endsWith('y') ? w.slice(0, -1) + 'ieth' : w + 'th'))

// 朗读模型直接念阿拉伯数字会念错（三千万念成六千万），写成单词就准；yuan 常被听成韩元 won，念成 RMB
export function aloud(text: string): string {
  const re = (s: string, flags = 'g') => new RegExp(s, flags)
  return text
    .replace(/\b(?:RMB|CNY)\s*(?=\d)/g, '¥')
    .replace(/\b(?:RMB|Chinese)\s+yuan\b|\byuan\b(?:\s+RMB\b)?/gi, 'RMB')
    .replace(re(`(US\\$|HK\\$|[$€£¥￥])\\s?(${NUM})((?:\\s(?:${SCALE}))*)`, 'gi'), (_, c: string, n: string, s: string) => `${n}${s} ${MONEY[c.toUpperCase()]}`)
    .replace(re(`\\b(\\d{1,2})(?:st|nd|rd|th)\\b`, 'gi'), (_, n: string) => ordinal(Number(n)))
    .replace(re(`\\b(${MONTH})\\s(\\d{1,2})(?![\\d.,:]*\\d|%)`), (_, m: string, d: string) => `${m} ${ordinal(Number(d))}`)
    .replace(/\b(\d{1,2}):([0-5]\d)\b/g, (_, h: string, m: string) => `${whole(Number(h))}${m === '00' ? '' : ' ' + (m[0] === '0' ? 'oh ' + ONES[Number(m)] : whole(Number(m)))}`)
    .replace(/(\d%?)\s?[-–—~]\s?(?=\d)/g, '$1 to ')
    .replace(/(^|[\s(])[-−](?=\d)/g, '$1minus ')
    .replace(re(`(?<![\\d.,])((?:19|20)\\d\\d)(?![\\d%]|[.,]\\d|\\s(?:${SCALE}|RMB|dollars|US|Hong|euros|pounds|percent)\\b)`), (_, y: string) => year(y))
    .replace(/(?<=[A-Za-z])(?=\d)|(?<=\d)(?=[A-Za-z])/g, ' ')
    .replace(re(NUM), number)
    .replace(/\s?[%％]/g, ' percent')
    .replace(/  +/g, ' ')
}
