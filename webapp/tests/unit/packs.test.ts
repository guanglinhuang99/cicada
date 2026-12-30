import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { expect, test } from 'vitest'
import { COMPANY, key, oldSample, own, parsePack, parseText, Vocabulary, type Term } from '../../src/core/vocabulary.ts'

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
  const read = (f: string) => (existsSync(DIR + f) ? parsePack(readFileSync(DIR + f, 'utf8')).terms : [])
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
  const pack = parsePack('永续债 | perpetual bond\n敞口 | exposure = 长口、场口\n规模\r\n减值 | impairment\r\n')
  expect(pack.terms.map(t => [t.word, t.heard])).toEqual([['永续债', []], ['敞口', ['长口', '场口']], ['规模', []], ['减值', []]])
  expect([...pack.english]).toEqual([['永续债', 'perpetual bond'], ['敞口', 'exposure'], ['减值', 'impairment']])
  const all = new Map<string, string>()
  for (const f of readdirSync(DIR).filter(f => f.endsWith('.txt'))) {
    const { terms, english } = parsePack(readFileSync(DIR + f, 'utf8'))
    for (const t of terms) expect(t.word, `${f} 里「${t.word}」的写法不对，应为“词 | 英文 = 误听写法”`).not.toContain('|')
    for (const [word, en] of english) {
      expect(en, `${f} 里「${word}」的英文写法不对`).toMatch(/^[A-Za-z0-9][\x20-\x7e]*$/)
      expect(all.get(word) ?? en, `「${word}」在不同文件里的英文不一样`).toBe(en)
      all.set(word, en)
    }
  }
  expect(all.size).toBeGreaterThan(400)
})
