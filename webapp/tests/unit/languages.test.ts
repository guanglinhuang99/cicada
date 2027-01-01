import { expect, it, test } from 'vitest'
import { abroad, DEFAULTS, targetFor } from '../../src/app/settings.ts'
import { Hotwords } from '../../src/asr/hotwords.ts'
import { place, RemoteFile, RemoteLive, type Hear } from '../../src/asr/remote.ts'
import type { AsrEvent } from '../../src/asr/types.ts'
import { SENTENCE, TURNS, type Speech, type Vad } from '../../src/asr/vad.ts'
import { grams } from '../../src/core/ask.ts'
import { figures } from '../../src/core/checks.ts'
import { told } from '../../src/core/correction.ts'
import { Fixes } from '../../src/core/fixes.ts'
import { byLanguage, languageOf } from '../../src/core/languages.ts'
import { LineBuilder, wordsText } from '../../src/core/lines.ts'
import type { Line, Session } from '../../src/core/models.ts'
import { abroadSums } from '../../src/core/notes.ts'
import { worth } from '../../src/core/review.ts'
import { inScript, writtenIn } from '../../src/core/text.ts'
import { keptWords } from '../../src/core/translate.ts'
import { parseText, Vocabulary } from '../../src/core/vocabulary.ts'

const quiet = new Float32Array(16000 * 8).fill(0.1)
const JA = '本日の会議では来年度の投資計画について話し合います。予算は3億円で、IAMCの田中さんが担当します。'
const KO = '오늘 회의에서는 내년 투자 계획을 논의하겠습니다. 예산은 3억 원이고 김민수 씨가 담당합니다.'
const DE = 'Heute besprechen wir den Investitionsplan für das nächste Jahr. Das Budget beträgt 3 Mio. Euro, d. h. 5 % mehr.'
const FR = "Aujourd'hui, nous allons discuter du plan d'investissement. Il a dit « oui » : d'accord ?"
const line = (src: string, srcLang: string): Line => ({ id: src, t: 0, speaker: 'them', src, srcLang, dstLang: '' })

test('认出每句是哪种语言', () => {
  expect([[JA, 'Japanese'], [KO, 'Korean'], [DE, 'German'], [FR, 'French'], ['投資予算三億円。', 'Japanese'], ['はい。', 'Japanese'], ['네.', 'Korean'], ['Okay, gut.', 'German'], ['好的。', 'Chinese'], ['好的。', 'Cantonese'], ['Привет', 'Russian']].map(([t, l]) => languageOf(t, l)))
    .toEqual(['ja', 'ko', 'de', 'fr', 'ja', 'ja', 'ko', 'de', 'zh-CN', 'zh-CN', 'ru'])
  expect(languageOf(DE, 'English'), '服务把语言名说错时按常用词认').toBe('de')
  expect([languageOf('看一下 NAV 的表现'), languageOf('Look at the NAV'), languageOf('看一下 portfolio performance attribution report', 'Chinese')]).toEqual(['zh-CN', 'en', 'en'])
})

test('一段声音里有两种语言时按句分开', () => {
  expect(byLanguage(`今天讨论预算，共三千万元。${JA}`, 'English').map(p => p.lang)).toEqual(['zh-CN', 'ja'])
  expect(byLanguage('予算は3億円です。好的。中方的预算是三千万元，由张敏负责。投資予算三億円。', 'Japanese').map(p => p.lang)).toEqual(['ja', 'zh-CN', 'ja'])
  expect(byLanguage('Today we will discuss the plan.本日の会議です。', 'English').map(p => p.lang)).toEqual(['en', 'ja'])
  const pieces = new LineBuilder()
  const ws = place(`今天讨论预算。${KO}`, quiet, 'Korean')
  const lines = [...pieces.push(ws), ...pieces.flush()]
  expect(lines.map(p => p.words.find(w => w.lang)?.lang)).toEqual([undefined, 'ko', 'ko'])
})

test.each([[JA, 'Japanese'], [KO, 'Korean'], [DE, 'German'], [FR, 'French'], ['「はい」と言いました。', 'Japanese']])('外语原文的空格和标点一个不改：%s', (text, label) => {
  const ws = place(text, quiet, label)
  expect(wordsText(ws)).toBe(text)
  expect(ws.every(w => w.end > w.start)).toBe(true)
})

const vad = (n: number): Vad => { const s: Speech[] = Array.from({ length: n }, (_, i) => ({ at: i * 2, pcm: new Float32Array(16000).fill(0.1) })); return { cut: SENTENCE, push: async () => s.splice(0), finish: () => [], current: undefined } as unknown as Vad }
const none = new Hotwords([], 0, [])

it('中文的数字写法不套到日语上', async () => {
  const hear: Hear = async () => ({ text: '第二十三回、三十五人。', lang: 'Japanese' })
  expect(wordsText(await new RemoteFile(hear, vad(1), none, []).push(quiet))).toBe('第二十三回、三十五人。')
})

it('选了日语却认成别的外语，就按日语再听一遍；中文和英文照收', async () => {
  const asked: (string | undefined)[] = []
  const said = [{ text: '네.', lang: 'Korean' }, { text: 'はい。', lang: 'Japanese' }, { text: '好的。', lang: 'Chinese' }]
  const hear: Hear = async (_, words, force) => { expect(words).toEqual([]); asked.push(force); return said.shift()! }
  const v = vad(2)
  const f = new RemoteFile(hear, v, none, ['敞口'])
  f.speak('ja')
  expect(v.cut).toBe(TURNS)
  expect(wordsText(await f.push(quiet))).toBe('はい。好的。')
  expect(asked).toEqual([undefined, 'ja', undefined])
})

it('开会中途改成自动识别，之后不再发整张中文热词表', async () => {
  const sent: string[][] = []
  const out: AsrEvent[] = []
  const s = new RemoteLive(async (_, words) => { sent.push(words); return { text: 'はい。', lang: 'Japanese' } }, vad(1), none, ['敞口'], 0, e => out.push(...e), () => {}, 1)
  s.speak('auto')
  await s.push(quiet)
  await s.finish()
  expect(sent).toEqual([[]])
  expect(out.flatMap(e => (e.type === 'commit' ? e.words.map(w => w.lang) : []))).toContain('ja')
})

it('听出外语时在停顿处拆开再听，紧挨着的中文不会丢', async () => {
  const pcm = new Float32Array(16000 * 4)
  pcm.fill(0.3, 0, 16000 * 1.5); pcm.fill(0.3, 16000 * 2, 16000 * 4)
  const heard: number[] = []
  const hear: Hear = async x => { heard.push(x.length / 16000); return [{ text: '本日の会議です。', lang: 'Japanese' }, { text: '好的，中方同意。', lang: 'Chinese' }, { text: '本日の会議です。', lang: 'Japanese' }][heard.length - 1] }
  const v = { cut: SENTENCE, push: async () => [{ at: 10, pcm }], finish: () => [], current: undefined } as unknown as Vad
  const ws = await new RemoteFile(hear, v, none, []).push(quiet)
  expect(heard).toEqual([4, 1.74, 2.26])
  expect(wordsText(ws)).toBe('好的，中方同意。本日の会議です。')
  expect(ws.find(w => w.lang)!.start).toBeGreaterThan(11.9)
})

test('中文的纠错和复查不碰外语句子', () => {
  const f = new Fixes(new Vocabulary(parseText('敞口 = 投資')), () => [])
  expect(f.settle(line(JA, 'ja')).fixes).toBeUndefined()
  expect(f.settle(line('看投資', 'zh-CN')).fixes).toHaveLength(1)
  expect(f.heard(line(JA, 'ja'), [{ from: '担当', to: '单当', confidence: 1 }]).fixes).toBeUndefined()
  expect(worth(line(JA, 'ja'), JA.replace('会議', '会费'), [])).toEqual([])
})

test('外语里的金额、比例也列出来核对', () => {
  const found = (t: string, l: string) => figures(t, l).map(([a, b]) => t.slice(a, b).trim())
  expect([found(JA, 'ja'), found(KO, 'ko'), found(DE, 'de'), found('予算は三億円、比率は12.5%', 'ja')]).toEqual([['3億円'], ['3억 원'], ['3 Mio.', '5 %'], ['三億円', '12.5%']])
})

test('中文译成会上的外语，外语译成中文', () => {
  const at = (language: string | undefined, langs: string[]) => ({ web: { language }, lines: langs.map(l => line('x', l)) }) as unknown as Session
  expect(targetFor(DEFAULTS, 'zh-CN')).toBe('en')
  expect(targetFor(DEFAULTS, 'zh-CN', at('ja', ['en', 'en']))).toBe('ja')
  expect(targetFor(DEFAULTS, 'zh-CN', at('auto', ['zh-CN', 'ko', 'ko', 'en']))).toBe('ko')
  expect(targetFor(DEFAULTS, 'de', at('de', []))).toBe('zh-CN')
  expect(targetFor({ ...DEFAULTS, target: 'fr' }, 'ja')).toBe('fr')
  expect(abroad('auto')).toBe('en')
})

test('译文和纪要没有照抄外语原文', () => {
  expect([inScript(JA, 'zh-CN'), inScript('今天讨论明年的投资计划', 'zh-CN'), inScript(JA, 'ja'), inScript(KO, 'ja'), inScript(KO, 'ko'), inScript('今天开会', 'ko'), inScript(DE, 'de')]).toEqual([false, true, true, false, true, false, true])
  expect([writtenIn(JA, 'Simplified Chinese'), writtenIn(KO, 'Simplified Chinese'), writtenIn('讨论了预算', 'Simplified Chinese')]).toEqual([false, false, true])
  const pairs = [{ word: '净值', english: 'NAV' }]
  expect(keptWords('NAVは', pairs, 'zh-CN').map(k => k.to)).toEqual(['净值'])
  expect(keptWords('看 NAV', pairs, 'ja'), '译成日语时不能塞进中文术语').toEqual([])
})

test('日文、韩文也能按词找到原话', () => {
  expect(grams('投資計画について')).toContain('計画')
  expect(grams('회의에서는')).toContain('회의')
})

test('外语说的金额点名交给模型，免得只记中文说的那个', () => {
  const line = (srcLang: string, src: string) => ({ id: src, t: 0, speaker: 'them', src, srcLang, dstLang: '' }) as Line
  const zh = line('zh-CN', '好的，中方的预算是3000万元。')
  for (const [lang, src] of [['ja', '予算は三億円です。'], ['ko', '예산은 삼억 원입니다.'], ['de', 'Das Budget beträgt drei Millionen Euro.'], ['fr', "Le budget est de trois millions d'euros."], ['en', 'Our budget is 3 million euros.'], ['de', 'Die Rendite liegt bei 3,5 %.']])
    expect(abroadSums([zh, line(lang, src)], 0), src).toContain('Lines L2 give')
  for (const [lang, src] of [['ja', '本日はよろしくお願いします。'], ['ko', '하지만 다시 만들겠습니다.'], ['de', 'Herr Müller schickt den Vertrag.'], ['en', 'Thank you very much.']])
    expect(abroadSums([zh, line(lang, src)], 0), src).toBe('')
  expect(abroadSums([line('en', 'Our budget is 3 million euros.')], 0)).toBe('')
  expect(abroadSums([line('en', 'Our budget is 3 million euros.'), zh], 1)).toBe('')
})

test('交给模型的日元、韩元写明币种，不会被当成人民币', () => {
  expect(told(line('予算は三億円です。円高です。', 'ja'))).toBe('予算は三億日元です。円高です。')
  expect(told(line('예산은 삼억 원입니다. 원칙은 같습니다.', 'ko'))).toBe('예산은 삼억韩元입니다. 원칙은 같습니다.')
  expect(told(line('预算3000万元。', 'zh-CN'))).toBe('预算3000万元。')
})
