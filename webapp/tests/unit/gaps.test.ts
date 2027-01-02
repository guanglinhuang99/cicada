import 'fake-indexeddb/auto'
import { expect, test } from 'vitest'
import { addGap, gapSeconds, gapText, sameGap } from '../../src/core/gaps.ts'
import type { Gap } from '../../src/core/models.ts'
import { mergedTerms, type Term } from '../../src/core/vocabulary.ts'
import { Db } from '../../src/store/db.ts'

const mic = (from: number, to: number): Gap => ({ track: 'mic', from, to })
const term = (word: string, heard: string[] = []): Term => ({ word, heard, source: 'user', fixes: 0 })

test('挨着的空缺合成一段，太短的不记，两路分开记', () => {
  let g = addGap(undefined, mic(10, 12))
  g = addGap(g, mic(13, 15))
  g = addGap(g, mic(30, 30.5))
  g = addGap(g, { track: 'remote', from: 11, to: 14 })
  expect(g).toEqual([mic(10, 15), { track: 'remote', from: 11, to: 14 }])
  expect(addGap(g, mic(5, 40)).filter(x => x.track === 'mic')).toEqual([mic(5, 40)])
  expect(sameGap(g[0], mic(10, 15))).toBe(true)
})

test('两路同时缺的时间只算一次', () => {
  expect(gapSeconds([mic(0, 40), { track: 'remote', from: 20, to: 50 }])).toBe(50)
  expect(gapText([mic(0, 40)])).toBe('40 秒')
  expect(gapText([mic(0, 130)])).toBe('2 分钟')
})

test('两个标签页改词库，各自加的、改的、删的都留下', () => {
  const before = [term('大横琴'), term('信用债'), term('旧词')]
  const saved = [term('大横琴', ['大很勤']), term('信用债'), term('旧词'), term('别处加的')]
  const now = [term('大横琴'), term('信用债', ['信用在']), term('这边加的')]
  expect(mergedTerms(saved, before, now)).toEqual([term('大横琴', ['大很勤']), term('信用债', ['信用在']), term('别处加的'), term('这边加的')])
  expect(mergedTerms(before, before, now)).toBe(now)
})

test('读改写在同一次操作里，同时写也不会互相冲掉', async () => {
  const [a, b] = [await Db.open('merge'), await Db.open('merge')]
  const put = (db: Db, part: object) => db.change<object>('settings', old => ({ ...old, ...part }))
  await Promise.all([put(a, { x: 1 }), put(b, { y: 2 }), put(a, { z: 3 })])
  expect(await a.get('settings')).toEqual({ x: 1, y: 2, z: 3 })
})
