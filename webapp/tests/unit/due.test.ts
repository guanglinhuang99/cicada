import { expect, test } from 'vitest'
import { dueOf, NO_DATE, timeline } from '../../src/core/due.ts'

const held = new Date(2026, 10, 6, 14)
const read = (t: string, at = held) => { const d = dueOf(t, at); return d && `${d.day.getFullYear()}-${d.day.getMonth() + 1}-${d.day.getDate()}${d.exact ? '' : '~'}` }

test('把会上说的期限换成日期（开会那天是 2026 年 11 月 6 日，周五）', () => {
  const cases: Record<string, string | undefined> = {
    '11月11日': '2026-11-11', '十一月十一号之前': '2026-11-11', '2027-01-08': '2027-1-8', '1月8日前': '2027-1-8', '11/20': '2026-11-20', '10月30日': '2026-10-30', '2026年12月1日': '2026-12-1', '明年3月5日': '2027-3-5',
    下周三: '2026-11-11', '下周三下班前': '2026-11-11', 本周五: '2026-11-6', 周五之前: '2026-11-6', 周一: '2026-11-9', 下下周二: '2026-11-17', 星期天: '2026-11-8', 下个星期一: '2026-11-9', '下 周三': '2026-11-11',
    今天: '2026-11-6', 今晚: '2026-11-6', 明天上午: '2026-11-7', 后天: '2026-11-8', 大后天: '2026-11-9', 三天内: '2026-11-9', 两周内: '2026-11-20', '10天之内': '2026-11-16', 一个月内: '2026-12-6', 三个工作日内: '2026-11-11~',
    '15号': '2026-11-15', 三号: '2026-12-3', 二十五号之前: '2026-11-25', 下个月5号: '2026-12-5', 本月20日: '2026-11-20',
    本周内: '2026-11-8~', 下周: '2026-11-15~', 月底: '2026-11-30~', 月底前: '2026-11-30~', 下月初: '2026-12-10~', 下个月: '2026-12-31~', '1月底': '2027-1-31~', 十二月中旬: '2026-12-20~', '12月份': '2026-12-31~', 年底前: '2026-12-31~', 四季度末: '2026-12-31~', 一季度: '2027-3-31~',
    '11月9日到11月13日': '2026-11-13', '下周三（11月11日）': '2026-11-11',
    尽快: undefined, 上线前: undefined, 每周五: undefined, 春节前: undefined, 下次会议: undefined, 第3号议案通过后: undefined, 周会上: undefined, 上周五: undefined, '2月30日': undefined, '': undefined,
    'by Friday': '2026-11-6', 'next Wednesday': '2026-11-11', 'Jan 8': '2027-1-8', '20 November': '2026-11-20', 'end of month': '2026-11-30~', 'within two weeks': '2026-11-20', tomorrow: '2026-11-7', ASAP: undefined,
  }
  expect(Object.fromEntries(Object.keys(cases).map(k => [k, read(k)]))).toEqual(cases)
  expect(read('1个月内', new Date(2026, 0, 31))).toBe('2026-2-28')
})

test('待办按期限排开：同一天的放一起，大概的时间用原话，没说期限的放最后', () => {
  const item = (text: string, due?: string) => ({ text, due, support: 1 })
  const got = timeline([item('甲', '月底'), item('乙'), item('丙', '下周三'), item('丁', '11月11日'), item('戊', '尽快')], '2026-11-06T06:00:00Z')!
  expect(got.map(s => [s.label, s.items.map(x => [x.n, x.due])])).toEqual([['11月11日 周三', [[2, '下周三'], [3, undefined]]], ['月底', [[0, undefined]]], [NO_DATE, [[1, undefined], [4, '尽快']]]])
  expect(timeline([item('甲', '下周三'), item('乙', '11月11日'), item('丙')], '2026-11-06T06:00:00Z')).toBeUndefined()
})
