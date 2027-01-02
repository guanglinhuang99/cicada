import { bool, num, objs, str, strs, writeJson } from './json.ts'
import { isTranslation } from './correction.ts'
import { iso } from './models.ts'

// english 只记用户自己填的；没填过时用热词文件里的，清空后存成空字符串
export interface Term { word: string; english?: string; heard: string[]; source: string; fixes: number; used?: string; category?: string; enabled?: boolean }

export const key = (s: string): string => s.normalize('NFKC').toLowerCase().split(/\s+/).filter(Boolean).join(' ')
export const active = (t: Term): boolean => t.enabled !== false

export const COMPANY = '本公司'
export const own = (t: Term): boolean => t.source !== 'pack'
export const oldSample = (t: Term): boolean => t.category === '金融示例' && !t.heard.length && !t.fixes

export function learnable(heard: string, word: string): [string, string] | undefined {
  const edge = /^[\s\p{P}\p{S}]+|[\s\p{P}\p{S}]+$/gu
  const h = heard.replace(edge, '')
  const w = word.replace(edge, '')
  if (!h || !w || h.length > 20 || w.length > 40 || key(h) === key(w) || w.includes(h) || h.includes(w) || /\p{P}/u.test(h) || /[^\P{P}.-]/u.test(w)) return undefined
  return [h, w]
}

// 另一个标签页也改过词库时，只把这边加的、改的、删的合进去
export function mergedTerms(saved: Term[], before: Term[], now: Term[]): Term[] {
  if (JSON.stringify(saved) === JSON.stringify(before)) return now
  const was = new Map(before.map(t => [key(t.word), t]))
  const is = new Map(now.map(t => [key(t.word), t]))
  const changed = (k: string) => is.has(k) && JSON.stringify(is.get(k)) !== JSON.stringify(was.get(k))
  const there = new Set(saved.map(t => key(t.word)))
  return [
    ...saved.filter(t => { const k = key(t.word); return is.has(k) || !was.has(k) }).map(t => { const k = key(t.word); return changed(k) ? is.get(k)! : t }),
    ...now.filter(t => { const k = key(t.word); return !there.has(k) && changed(k) }),
  ]
}

export const readTerms = (v: unknown): Term[] => objs(v).flatMap(o => {
  const word = str(o.word)?.trim()
  return word ? [{ word, english: o.english === '' || (typeof o.english === 'string' && goodEnglish(o.english)) ? o.english : undefined, heard: strs(o.heard), source: str(o.source) ?? 'user', fixes: num(o.fixes) ?? 0, used: str(o.used), category: str(o.category), enabled: bool(o.enabled) }] : []
})

export const writeTerms = (terms: Term[]): string => writeJson(terms).replaceAll('\\/', '/')

const heardList = (s: string): string[] => s.split(/[、,，;；]/).map(x => x.trim()).filter(Boolean)

export const chinese = (s: string): boolean => /\p{Script=Han}/u.test(s)
export const goodEnglish = (s: string): boolean => /[A-Za-z]/.test(s) && !chinese(s) && !/[=|｜\n]/.test(s) && s.length <= 80

export function parseText(text: string): Term[] {
  return text.split(/\r?\n/).flatMap(raw => {
    const line = raw.trim()
    if (!line) return []
    const at = line.indexOf('=')
    const [word, english] = (at >= 0 ? line.slice(0, at) : line).split(/[|｜]/)
    if (at >= 0 || english !== undefined) return make(word, at >= 0 ? heardList(line.slice(at + 1)) : [], undefined, undefined, english)
    return line.split(/[、；;，]/).flatMap(w => make(w, []))
  })
}

function make(word: string, heard: string[], category?: string, enabled?: boolean, english?: string): Term[] {
  const w = word.trim()
  const en = english?.trim()
  return w && w.length <= 40 ? [{ word: w, english: chinese(w) && (en === '' || (en && goodEnglish(en))) ? en : undefined, heard, source: 'user', fixes: 0, category: category || undefined, enabled }] : []
}

function csvRows(text: string): string[][] {
  const rows: string[][] = [[]]
  let cell = ''
  let quoted = false
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i++ } else if (c === '"') quoted = false
      else cell += c
    } else if (c === '"') quoted = true
    else if (c === ',') { rows.at(-1)!.push(cell); cell = '' } else if (c === '\n') { rows.at(-1)!.push(cell); cell = ''; rows.push([]) } else if (c !== '\r') cell += c
  }
  rows.at(-1)!.push(cell)
  return rows.filter(r => r.some(c => c.trim()))
}

export function parseFile(name: string, text: string): Term[] {
  const t = text.replace(/^\ufeff/, '')
  if (/\.json$/i.test(name)) {
    const v: unknown = JSON.parse(t)
    return Array.isArray(v) && v.every(x => typeof x === 'string') ? (v as string[]).flatMap(w => make(w, [])) : readTerms(v)
  }
  if (/\.csv$/i.test(name)) {
    const rows = csvRows(t)
    if (/^(词语?|热词|word)$/i.test(rows[0]?.[0]?.trim() ?? '')) rows.shift()
    return rows.flatMap(([w, heard = '', category = '', on = '', english]) => make(w, heardList(heard), category.trim(), /^(否|停用|0|false|no)$/i.test(on.trim()) ? false : undefined, english))
  }
  return parseText(t)
}

export function writeCsv(terms: Term[]): string {
  const q = (s: string) => (/[",\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s)
  return '\ufeff' + ['词,误听写法,分类,启用,英文', ...terms.map(t => [t.word, t.heard.join('、'), t.category ?? '', active(t) ? '是' : '否', t.english ?? ''].map(q).join(','))].join('\r\n') + '\r\n'
}

export const writeTxt = (terms: Term[]): string => terms.map(t => t.word + (t.english === undefined ? '' : ` | ${t.english}`.trimEnd()) + (t.heard.length ? ` = ${t.heard.join('、')}` : '')).join('\n') + '\n'

export class Vocabulary {
  terms: Term[]
  onChange?: () => void
  constructor(terms: Term[]) { this.terms = terms }

  find(word: string): Term | undefined { const k = key(word); return this.terms.find(t => key(t.word) === k) }

  private set(terms: Term[]): void { this.terms = terms; this.onChange?.() }

  update(word: string, change: Partial<Term>): void { const k = key(word); this.set(this.terms.map(t => (key(t.word) === k ? { ...t, ...change } : t))) }

  updateAll(match: (t: Term) => boolean, change: Partial<Term>): void { this.set(this.terms.map(t => (match(t) ? { ...t, ...change } : t))) }

  rename(word: string, to: string): boolean {
    const n = to.trim()
    const other = this.find(n)
    if (!n || n.length > 40 || (other && key(n) !== key(word))) return false
    this.update(word, { word: n })
    return true
  }

  remove(words: string[]): void { const ks = new Set(words.map(key)); this.set(this.terms.filter(t => !ks.has(key(t.word)))) }

  restore(terms: Term[]): void { this.set(terms) }

  // 恢复备份：自己的词以这个浏览器里的为准，再用备份里自己的词；行业词只留一组，备份里有就用备份的
  merge(saved: Term[]): void {
    const industry = saved.some(t => !own(t) && t.category !== COMPANY)
    const theirs = new Set(saved.filter(own).map(t => key(t.word)))
    const mine = this.terms.filter(t => own(t) || (!theirs.has(key(t.word)) && (t.category === COMPANY || !industry)))
    const has = new Set(mine.map(t => key(t.word)))
    this.set([...mine, ...saved.filter(t => !has.has(key(t.word)))])
  }

  add(list: Term[]): { added: number; updated: number } {
    const terms = [...this.terms]
    let added = 0
    let updated = 0
    for (const t of list) {
      const i = terms.findIndex(x => key(x.word) === key(t.word))
      if (i < 0) { terms.push(t); added++; continue }
      const heard = [...terms[i].heard, ...t.heard.filter(h => !terms[i].heard.some(x => key(x) === key(h)))]
      const english = t.english ?? terms[i].english
      const taken = !own(terms[i]) && (english !== terms[i].english || heard.length > terms[i].heard.length || t.category !== terms[i].category)
      terms[i] = { ...terms[i], english, heard, ...(taken ? { source: t.source, category: t.category } : { category: t.category ?? terms[i].category }), enabled: t.enabled ?? terms[i].enabled }
      updated++
    }
    this.set(terms)
    return { added, updated }
  }

  pack(category: string, words: Term[], drop: (t: Term) => boolean = t => !own(t) && t.category === category): void {
    const old = new Map(this.terms.filter(drop).map(t => [key(t.word), t]))
    const terms = this.terms.filter(t => !drop(t))
    const seen = new Set(terms.map(t => key(t.word)))
    for (const { word, heard } of words) {
      const k = key(word)
      if (seen.has(k)) continue
      seen.add(k)
      const was = old.get(k)
      terms.push({ word, heard, source: 'pack', fixes: was?.fixes ?? 0, used: was?.used, category, enabled: was?.enabled })
    }
    this.set(terms)
  }

  knows(heard: string, word: string): boolean { return !!this.find(word)?.heard.some(h => key(h) === key(heard)) }

  confirm(heard: string, word: string, source = 'live'): void {
    const pair = learnable(heard, word)
    if (!pair || (source !== 'user' && isTranslation(...pair))) return
    if (source === 'user') {
      const h = key(pair[0])
      const wrong = (t: Term) => key(t.word) !== key(pair[1]) && t.heard.some(x => key(x) === h)
      if (this.terms.some(wrong)) this.set(this.terms.map(t => (wrong(t) ? { ...t, heard: t.heard.filter(x => key(x) !== h) } : t)))
    }
    this.add([{ word: pair[1], heard: [pair[0]], source, fixes: 0, enabled: source === 'user' ? true : undefined }])
  }

  forget(heard: string, word: string): void {
    const t = this.find(word)
    if (t) this.update(word, { heard: t.heard.filter(h => key(h) !== key(heard)) })
  }

  used(word: string): void {
    const t = this.find(word)
    if (t) this.update(word, { fixes: t.fixes + 1, used: iso(new Date()) })
  }

  promptLines(): string[] {
    return this.terms.filter(active).sort((a, b) => (b.used ?? '').localeCompare(a.used ?? '')).slice(0, 300)
      .map(t => (t.heard.length ? `${t.word} (heard as ${t.heard.join(', ')})` : t.word))
  }
}

const SURNAMES = '赵钱孙李周吴郑王冯陈褚卫蒋沈韩杨朱秦尤许何吕施张孔曹严华金魏陶姜戚谢邹喻柏水窦章云苏潘葛奚范彭郎鲁韦昌马苗凤花方俞任袁柳史唐费廉岑薛雷贺倪汤滕殷罗毕郝邬安常乐于时傅皮卞齐康伍余元卜顾孟平黄和穆萧尹姚邵湛汪祁毛禹狄米贝明臧计伏成戴谈宋茅庞熊纪舒屈项祝董梁杜阮蓝闵席季麻强贾路娄危江童颜郭梅盛林刁钟徐邱骆高夏蔡田樊胡凌霍虞万支柯管卢莫房丁邓郁单杭洪包诸左石崔吉龚程邢裴陆荣翁荀羊惠曲封储靳段富焦巴牧谷车侯全班仰秋仲伊宫宁仇栾甘厉祖武符刘景詹束龙叶幸司黎薄印宿白怀蒲邰从鄂索赖卓蔺屠蒙池乔阴胥能苍双闻莘党翟谭贡劳逄姬申扶堵冉宰雍桑桂牛寿通边扈燕冀尚农温别庄晏柴瞿阎充慕连茹习艾鱼容向古易慎戈廖庾终暨居衡步都耿满弘匡国文寇广禄阙东欧殳沃利蔚越夔隆师巩厍聂晁勾敖融冷訾辛阚那简饶空曾毋沙乜养鞠须丰巢关蒯相查后荆红游竺权逯盖益桓公肖涂'

export function candidates(ctx: { title?: string; attendees?: string; agenda?: string; background?: string }): string[] {
  const out: string[] = []
  const add = (w: string) => { const s = w.trim(); if (s.length >= 2 && s.length <= 20 && !out.some(x => key(x) === key(s))) out.push(s) }
  for (const p of (ctx.attendees ?? '').split(/[、,，;；\n]+|\s+(?![A-Za-z])|(?<![A-Za-z.])\s+/)) add(p.replace(/[（(].*$/, '').replace(/(先生|女士|老师|经理|总监|总经理|总|主任|博士)$/, m => (p.length - m.length >= 2 ? '' : m)))
  const text = [ctx.title, ctx.agenda, ctx.background].filter(Boolean).join('\n')
  for (const m of text.matchAll(/[《“"「【]([^》”"」】\n]{2,20})[》”"」】]/g)) add(m[1])
  for (const m of text.matchAll(/[A-Za-z][A-Za-z0-9]*(?:[-.][A-Za-z0-9]+)*(?: (?:[IVX]+|[0-9]+)\b)?/g)) if (/[A-Z].*[A-Z0-9]|[a-z][A-Z]|[A-Z][a-z]{3,}/.test(m[0])) add(m[0])
  for (const m of text.matchAll(/[\u4e00-\u9fff]{2,12}?(?:有限公司|公司|集团|银行|证券|基金|保险|信托|资管|计划|项目|系统|平台|办法|指引|协议)/g)) add(m[0].replace(/^(关于|讨论|审议|汇报|研究|听取|以及|对于|针对|和|与|及|的|对)+/, ''))
  for (const line of text.split(/[\n，,。；;、：:]/)) {
    const s = line.trim().replace(/^[\d一二三四五六七八九十]+[.、)）]\s*/, '')
    if (/^[\u4e00-\u9fff]{2,3}$/.test(s) && SURNAMES.includes(s[0])) add(s)
  }
  return out.slice(0, 60)
}
