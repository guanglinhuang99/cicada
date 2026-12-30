import { describe, expect, it } from 'vitest'
import { Hotwords, readTokens, spoken } from '../../src/asr/hotwords.ts'
import { toWords } from '../../src/asr/words.ts'
import { wordsText } from '../../src/core/lines.ts'

const names = ['<blk>', '▁大', '▁横', '▁琴', '▁恒', '▁生', '▁勤', '▁三', '▁十', '▁二', '▁O', 'O', '▁', 'i', '▁Ri', 'sk', '▁I', 'A', '▁AM', '▁P', '▁，', '▁CM', '▁B', '▁S', '▁abs', 'olute', '▁the', 'j', 'our']
const tokens = readTokens(names.map((t, i) => `${t} ${i}`).join('\n'))
const ids = (...t: string[]) => t.map(x => names.indexOf(x))
const hot = (words: string[], score = 2) => new Hotwords(words, score, tokens)
const gain = (h: Hotwords, path: number[]) => {
  let at = h.root
  let sum = 0
  for (const id of path) { const s = h.steps(at).get(id); sum += s?.bonus ?? h.leave(at); at = s?.to ?? h.root }
  return sum
}
const say = (h: Hotwords, ...t: string[]) => wordsText(toWords(ids(...t).map((id, i) => ({ id, at: i * 0.2 })), tokens, h, 99))

describe('热词', () => {
  it('说全了才加分，说到一半换成别的就收回', () => {
    const h = hot(['大横琴'])
    expect(gain(h, ids('▁大', '▁横', '▁琴', '▁生'))).toBeCloseTo(6)
    expect(gain(h, ids('▁大', '▁横', '▁生'))).toBeCloseTo(0)
    expect(gain(h, ids('▁大', '▁大', '▁横', '▁琴'))).toBeCloseTo(6)
  })
  it('怎么拆成字母都能对上', () => {
    const h = hot(['iRisk'])
    expect(gain(h, ids('▁', 'i', '▁Ri', 'sk'))).toBe(0)
    expect(gain(h, ids('▁I', '▁Ri', 'sk'))).toBeCloseTo(10)
  })
  it('短词加分延续到更长的词，不重复扣', () => {
    const h = hot(['恒生', '恒生O32'])
    expect(gain(h, ids('▁恒', '▁生', '▁勤'))).toBeCloseTo(4)
    expect(gain(h, ids('▁恒', '▁生', '▁O', '▁勤'))).toBeCloseTo(4)
  })
  it('英文热词不从单词中间开始', () => { const h = hot(['OO']); expect(gain(h, ids('O', 'O'))).toBeCloseTo(0); expect(gain(h, ids('▁O', 'O'))).toBeCloseTo(4) })
  it('数字按念法认，按词库里的写法写', () => {
    expect(spoken('恒生O32')).toEqual(['恒生O32', '恒生O三十二', '恒生O三二'])
    expect(say(hot(['恒生O32']), '▁恒', '▁生', '▁O', '▁三', '▁十', '▁二', '▁，', '▁大')).toBe('恒生O32，大')
    expect(say(hot(['恒生O32']), '▁恒', '▁生', '▁，', '▁O', '▁三', '▁十', '▁二', '▁大')).toMatch(/^恒生O32 ?大$/)
    expect(say(hot(['iRisk']), '▁大', '▁I', '▁Ri', 'sk', '▁生')).toMatch(/大 ?iRisk ?生/)
  })
  it('只写对整个词', () => { expect(say(hot(['ABS']), '▁abs', 'olute')).toBe('absolute') })
  it('没有热词时，拆开的字母缩写也连起来，“I I”不连', () => {
    expect(say(hot([]), '▁CM', '▁B', '▁S', '▁大')).toMatch(/^CMBS ?大$/)
    expect(say(hot([]), '▁I', '▁I')).toBe('I I')
  })
  it('单独的空格记号分开单词', () => { expect(say(hot([]), '▁the', '▁', 'j', 'our')).toBe('the jour') })
})
