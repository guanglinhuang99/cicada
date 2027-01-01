import type { NoteItem } from './models.ts'

export interface Due { day: Date; exact: boolean }

const DIGITS = '零一二三四五六七八九'
const NUM = '[0-9零一二两三四五六七八九十]+'
const WEEK = '一二三四五六日'
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']
const DAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun']
const COUNTS = ['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten']

function value(s: string): number {
  if (/^\d+$/.test(s)) return Number(s)
  const t = s.replace(/两/g, '二')
  if (!t.includes('十')) return Number([...t].map(c => DIGITS.indexOf(c)).join(''))
  const [tens, ones] = t.split('十')
  return (tens ? DIGITS.indexOf(tens) : 1) * 10 + (ones ? DIGITS.indexOf(ones) : 0)
}

const on = (y: number, m: number, d: number): Date | undefined => { const x = new Date(y, m, d); return x.getMonth() === ((m % 12) + 12) % 12 && x.getDate() === d ? x : undefined }
const end = (y: number, m: number): Date => new Date(y, m + 1, 0)
const plus = (d: Date, n: number): Date => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n)
const weekday = (d: Date): number => (d.getDay() + 6) % 7
const LONG_AGO = 90 * 86400000

export function dueOf(text: string | undefined, held: Date): Due | undefined {
  let t = (text ?? '').toLowerCase().normalize('NFKC').replace(/(?<=[\p{Script=Han}\d])\s+(?=[\p{Script=Han}\d])/gu, '')
  if (!t || /每[天日周月年个]|\bevery\b|上(?:个?月|周|星期|礼拜)|去年|昨天/.test(t)) return undefined
  const today = new Date(held.getFullYear(), held.getMonth(), held.getDate())
  const [year, month] = [today.getFullYear(), today.getMonth()]
  const found: Due[] = []
  const add = (day: Date | undefined, exact = true) => { if (day) found.push({ day, exact }) }
  const take = (r: RegExp, f: (m: string[]) => void) => { t = t.replace(r, (...m) => { f(m as string[]); return ' ' }) }
  const near = (make: (y: number) => Date | undefined, said?: string) => {
    if (said) return make(said === '明年' ? year + 1 : said === '今年' ? year : Number(said.replace('年', '')))
    const d = make(year)
    return d && today.getTime() - d.getTime() > LONG_AGO ? make(year + 1) : d
  }
  const YEAR = '(\\d{4}年|明年|今年)?'

  take(/(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/g, m => add(on(Number(m[1]), Number(m[2]) - 1, Number(m[3]))))
  take(new RegExp(`${YEAR}(${NUM})月(${NUM})[日号]?`, 'g'), m => { const k = value(m[2]) - 1; add(near(y => on(y, k, value(m[3])), m[1])) })
  take(/(?<![\d.])(\d{1,2})\/(\d{1,2})(?![\d/])/g, m => { const k = Number(m[1]) - 1; if (k < 12) add(near(y => on(y, k, Number(m[2])))) })
  take(new RegExp(`(本|这个?|当|下个?)月(${NUM})[日号]`, 'g'), m => add(on(year, month + (m[1].startsWith('下') ? 1 : 0), value(m[2]))))
  take(new RegExp(`(${NUM}|半)(个月|个?工作日|个?交易日|天|日|个?周|个?星期|个?礼拜)(?:之?后|之?内|以内)`, 'g'), m => {
    const n = m[1] === '半' ? 0.5 : value(m[1])
    if (m[2] === '个月') add(n < 1 ? plus(today, 15) : new Date(Math.min(new Date(year, month + n, today.getDate()).getTime(), end(year, month + n).getTime())))
    else if (/周|星期|礼拜/.test(m[2])) add(plus(today, n * 7))
    else if (/工作|交易/.test(m[2])) {
      let d = today
      for (let k = 0; k < Math.min(n, 400);) { d = plus(d, 1); if (weekday(d) < 5) k++ }
      add(d, false)
    } else add(plus(today, n))
  })
  take(new RegExp(`${YEAR}(本|这个?|当|下个?|${NUM})?(月初|月上旬|月中旬?|月底|月末|月下旬|月份?(?:之?[前内]|以内)?(?!\\p{Script=Han}))`, 'gu'), m => {
    const said = m[2]
    const day = /初|上旬/.test(m[3]) ? 10 : /中/.test(m[3]) ? (/旬/.test(m[3]) ? 20 : 15) : 0
    const make = (y: number, k: number) => (day ? new Date(y, k, day) : end(y, k))
    if (said && new RegExp(`^${NUM}$`).test(said)) { const k = value(said) - 1; if (k >= 0 && k < 12) add(near(y => make(y, k), m[1]), false) } else if (said || day || /底|末/.test(m[3])) add(make(year, month + (said?.startsWith('下') ? 1 : 0)), false)
  })
  take(/(本|这个?|下个?|第?[一二三四1-4])?季度(?:末|底|内|之?前)?/g, m => {
    if (!m[1]) return
    const q = /[一二三四1-4]$/.test(m[1]) ? value(m[1].at(-1)!) - 1 : Math.floor(month / 3) + (m[1].startsWith('下') ? 1 : 0)
    add(near(y => end(y, q * 3 + 2)), false)
  })
  take(/(明年|今年)?(上|下)半年/g, m => { const make = (y: number) => end(y, m[2] === '上' ? 5 : 11); add(near(make, m[1]), false) })
  take(/(明|今)?年?年(?:底|末|内)/g, m => add(end(year + (m[1] === '明' ? 1 : 0), 11), false))
  take(/(下下个?|下个?|本|这个?)?(?:周|星期|礼拜)([一二三四五六日天1-6])(?!个|\d)/g, m => {
    const k = /\d/.test(m[2]) ? Number(m[2]) - 1 : WEEK.indexOf(m[2] === '天' ? '日' : m[2])
    const monday = plus(today, -weekday(today))
    if (m[1]) add(plus(monday, k + (m[1].startsWith('下下') ? 14 : m[1].startsWith('下') ? 7 : 0)))
    else add(plus(today, (k - weekday(today) + 7) % 7))
  })
  take(/(下下个?|下个?|本|这个?)?(?:周末|(?:周|星期|礼拜)(?!年|期|报|会|转))/g, m => {
    if (!m[1] && !m[0].includes('末')) return
    add(plus(today, 6 - weekday(today) + (m[1]?.startsWith('下下') ? 14 : m[1]?.startsWith('下') ? 7 : 0)), false)
  })
  take(/大后天/g, () => add(plus(today, 3)))
  take(/后天/g, () => add(plus(today, 2)))
  take(/明[天日早晚]|明儿/g, () => add(plus(today, 1)))
  take(/今[天日早晚]|当天|当日|会后马上/g, () => add(today))
  take(new RegExp(`(?<![\\d.第]|${NUM})(${NUM})[日号]`, 'g'), m => { const n = value(m[1]); add(on(year, month + (n < today.getDate() ? 1 : 0), n)) })

  take(new RegExp(`\\b(${MONTHS.join('|')})[a-z]*\\.? (\\d{1,2})(?:st|nd|rd|th)?\\b(?:,? (\\d{4}))?`, 'g'), m => { const k = MONTHS.indexOf(m[1]); add(near(y => on(y, k, Number(m[2])), m[3])) })
  take(new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)? (${MONTHS.join('|')})[a-z]*\\b(?: (\\d{4}))?`, 'g'), m => { const k = MONTHS.indexOf(m[2]); add(near(y => on(y, k, Number(m[1])), m[3])) })
  take(new RegExp(`\\b(next |this )?(${DAYS.join('|')})(?:day|sday|nesday|rsday|urday)?\\b`, 'g'), m => { const k = DAYS.indexOf(m[2]); add(m[1] ? plus(today, k - weekday(today) + (m[1] === 'next ' ? 7 : 0)) : plus(today, (k - weekday(today) + 7) % 7)) })
  take(/\b(?:end of (?:the |this )?|this )week\b/g, () => add(plus(today, 6 - weekday(today)), false))
  take(/\bnext week\b/g, () => add(plus(today, 13 - weekday(today)), false))
  take(/\bend of (?:the |this )?month\b|\bthis month\b/g, () => add(end(year, month), false))
  take(/\bnext month\b/g, () => add(end(year, month + 1), false))
  take(new RegExp(`\\b(?:in|within) (\\d+|${COUNTS.join('|')}) (day|week)s?\\b`, 'g'), m => add(plus(today, (/\d/.test(m[1]) ? Number(m[1]) : COUNTS.indexOf(m[1]) + 1) * (m[2] === 'week' ? 7 : 1))))
  take(/\btomorrow\b/g, () => add(plus(today, 1)))
  take(/\b(?:today|tonight)\b/g, () => add(today))
  return found.sort((a, b) => b.day.getTime() - a.day.getTime() || Number(b.exact) - Number(a.exact))[0]
}

export interface Stop { label: string; items: { i: NoteItem; n: number; due?: string }[] }
export const NO_DATE = '没说期限'

export function dayLabel(d: Date, held: Date): string {
  return `${d.getFullYear() === held.getFullYear() ? '' : `${d.getFullYear()}年`}${d.getMonth() + 1}月${d.getDate()}日 周${WEEK[weekday(d)]}`
}

export function timeline(todos: NoteItem[], startedAt: string): Stop[] | undefined {
  const held = new Date(startedAt)
  const stops = new Map<string, Stop & { at: number }>()
  todos.forEach((i, n) => {
    const d = dueOf(i.due, held)
    const label = !d ? NO_DATE : d.exact ? dayLabel(d.day, held) : i.due!.trim()
    const stop = stops.get(label) ?? { label, at: d ? d.day.getTime() + (d.exact ? 0 : 1) : Infinity, items: [] }
    stops.set(label, stop)
    stop.items.push({ i, n, due: i.due && !label.includes(i.due.trim()) ? i.due : undefined })
  })
  const all = [...stops.values()].sort((a, b) => (a.at === b.at ? 0 : a.at - b.at))
  return all.filter(x => x.at < Infinity).length > 1 ? all : undefined
}
