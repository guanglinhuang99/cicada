import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { expect, test } from 'vitest'
import { COMPANY, key, oldSample, own, parseFile, parseText, readTerms, Vocabulary, writeCsv, writeTerms, writeTxt, type Term } from '../../src/core/vocabulary.ts'

const DIR = 'public/words/'
const names = JSON.parse(readFileSync(`${DIR}packs.json`, 'utf8')) as string[]
const industry = (t: Term) => !own(t) && names.includes(t.category ?? '')
const words = (v: Vocabulary) => v.terms.map(t => t.word)

test('换行业只换行业词，自己的词、改过的词和公司词都在', () => {
  const v = new Vocabulary(parseText('敞口 = 长口'))
  v.pack(COMPANY, parseText('甲系统'))
  v.pack('保险资产管理', parseText('敞口、偿二代、久期'))
  v.confirm('旧期', '久期', 'user')
  v.pack('公募基金', parseText('申购、偿付'), industry)
  expect(words(v)).toEqual(['敞口', '甲系统', '久期', '申购', '偿付'])
  expect(v.find('敞口')).toMatchObject({ heard: ['长口'], source: 'user' })
  v.pack('', [], industry)
  expect(words(v)).toEqual(['敞口', '甲系统', '久期'])
})

test('导出再导入，行业词仍能跟着行业换', () => {
  const v = new Vocabulary([])
  v.pack('证券', parseText('两融'))
  v.add([{ word: '两融', heard: [], source: 'user', fixes: 0, category: '证券' }])
  expect(own(v.terms[0])).toBe(false)
})

test('旧的示例词换成行业词，停用过的仍停用，填过误听的留下', () => {
  const old = (word: string, o: Partial<Term> = {}): Term => ({ word, heard: [], source: 'user', fixes: 0, category: '金融示例', ...o })
  const v = new Vocabulary([old('偿付能力', { enabled: false }), old('没用的'), old('REITs', { heard: ['瑞茨'] })])
  v.pack('保险资产管理', parseText('偿付能力、偿二代'), oldSample)
  expect(words(v)).toEqual(['REITs', '偿付能力', '偿二代'])
  expect(v.find('偿付能力')?.enabled).toBe(false)
})

test('热词文件：不重复、写法合规、加上公司词不超过 200 个', () => {
  expect(readdirSync(DIR).filter(f => f.endsWith('.txt') && f !== 'company.txt').sort()).toEqual(names.map(n => `${n}.txt`).sort())
  const read = (f: string) => (existsSync(DIR + f) ? parseText(readFileSync(DIR + f, 'utf8')) : [])
  const company = read('company.txt')
  const all = [...names.flatMap(n => read(`${n}.txt`)), ...company]
  const right = new Set(all.map(t => key(t.word)))
  for (const t of all) for (const h of t.heard) expect(right.has(key(h)), `「${t.word}」的误听写法「${h}」本身是另一个热词，请去掉`).toBe(false)
  for (const n of names) {
    const list = read(`${n}.txt`)
    expect(new Set(list.map(t => key(t.word))).size, `${n} 里有重复的词`).toBe(list.length)
    expect(list.length).toBeGreaterThan(50)
    expect(list.length + company.length, `${n} 加上公司词超过识别服务的上限`).toBeLessThanOrEqual(200)
  }
})

test('热词文件里的英文：读得出来，不混进词里，同一个词各处译法一样', () => {
  expect(parseText('永续债 | perpetual bond\n敞口 ｜ exposure = 长口、场口\n规模\r\n减值 | impairment\r\n久期 | 中文\n双录 | audio, video').map(t => [t.word, t.english, t.heard])).toEqual([['永续债', 'perpetual bond', []], ['敞口', 'exposure', ['长口', '场口']], ['规模', undefined, []], ['减值', 'impairment', []], ['久期', undefined, []], ['双录', 'audio, video', []]])
  const all = new Map<string, string>()
  for (const f of readdirSync(DIR).filter(f => f.endsWith('.txt'))) {
    const text = readFileSync(DIR + f, 'utf8')
    const list = parseText(text).filter(t => t.english)
    expect(list.length, `${f} 里有的英文读不出来，写法应为“词 | 英文 = 误听写法”`).toBe(text.split('|').length - 1)
    for (const { word, english: en = '' } of list) {
      expect(all.get(word) ?? en, `「${word}」在不同文件里的英文不一样`).toBe(en)
      all.set(word, en)
    }
  }
  expect(all.size).toBeGreaterThan(400)
})

test('自己填的英文：换行业、重复添加都不丢，导出再导入一样', () => {
  const v = new Vocabulary([])
  v.pack('证券', parseText('两融 | margin trading\n敞口 | exposure'))
  expect(v.terms.every(t => t.english === undefined)).toBe(true)
  expect(v.add(parseText('两融 | margin financing\n甲系统 | System A'))).toEqual({ added: 1, updated: 1 })
  v.add(parseText('甲系统 = 假系统'))
  v.pack('信托', parseText('刚兑'), industry)
  expect(v.terms.map(t => [t.word, t.english])).toEqual([['两融', 'margin financing'], ['甲系统', 'System A'], ['刚兑', undefined]])
  v.update('两融', { english: '' })
  const all = v.terms.map(t => [t.word, t.english, t.heard])
  expect(parseFile('a.txt', writeTxt(v.terms)).map(t => [t.word, t.english, t.heard]), '清空过的英文也要带走').toEqual(all)
  expect(parseFile('a.csv', writeCsv(v.terms)).map(t => [t.word, t.english, t.heard])).toEqual(all.map(([w, en, h]) => [w, en ?? '', h]))
  expect(parseFile('a.csv', '词,误听写法\n两融,').map(t => t.english)).toEqual([undefined])
  expect(readTerms(JSON.parse(writeTerms(v.terms))).map(t => t.english)).toEqual(['', 'System A', undefined])
})

test('恢复备份：自己改过英文的行业词和公司词不会被自带的盖掉，这个浏览器里自己的词优先', () => {
  const old = new Vocabulary([])
  old.pack(COMPANY, parseText('乙系统 | System B'))
  old.pack('证券', parseText('两融 | margin trading\n敞口 | exposure'))
  old.add(parseText('乙系统 | Platform B\n两融 | margin financing\n丙系统 | System C'))
  const saved = readTerms(JSON.parse(writeTerms(old.terms)))
  const now = new Vocabulary([])
  now.pack(COMPANY, parseText('乙系统'))
  now.pack('信托', parseText('两融\n刚兑'))
  now.add(parseText('丙系统 | Core C'))
  now.merge(saved)
  expect(Object.fromEntries(now.terms.map(t => [t.word, t.english]))).toEqual({ 乙系统: 'Platform B', 两融: 'margin financing', 敞口: undefined, 丙系统: 'Core C' })
  expect(now.terms).toHaveLength(4)
})
