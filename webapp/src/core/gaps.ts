import type { Gap } from './models.ts'

const NEAR = 2
const SHORT = 1

// 还没有转成文字的时间段。挨着的合成一段，免得会后补的时候切得太碎
export function addGap(gaps: Gap[] = [], g: Gap): Gap[] {
  if (g.to - g.from < SHORT) return gaps
  const near = gaps.filter(x => x.track === g.track && x.from <= g.to + NEAR && x.to >= g.from - NEAR)
  const one = { track: g.track, from: Math.min(g.from, ...near.map(x => x.from)), to: Math.max(g.to, ...near.map(x => x.to)) }
  return [...gaps.filter(x => !near.includes(x)), one].sort((a, b) => a.from - b.from)
}

export const sameGap = (a: Gap, b: Gap): boolean => a.track === b.track && a.from === b.from && a.to === b.to

// 两路同时缺的只算一次
export function gapSeconds(gaps: Gap[] = []): number {
  let sum = 0
  let end = 0
  for (const g of [...gaps].sort((a, b) => a.from - b.from)) { sum += Math.max(0, g.to - Math.max(end, g.from)); end = Math.max(end, g.to) }
  return sum
}

export const gapText = (gaps?: Gap[]): string => { const n = gapSeconds(gaps); return n < 60 ? `${Math.max(1, Math.round(n))} 秒` : `${Math.round(n / 60)} 分钟` }
