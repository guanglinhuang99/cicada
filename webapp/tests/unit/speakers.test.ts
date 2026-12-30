import { expect, it } from 'vitest'
import { roster } from '../../src/core/speakers.ts'
import type { Session } from '../../src/core/models.ts'
import { restore } from '../../src/app/settings.ts'

const line = (id: string, t: number, voice: number) => ({ id, t, speaker: 'them' as const, voice, src: '我们看一下这个项目的情况。', srcLang: 'zh-CN', dstLang: 'zh-CN' })
const s = { id: 'x', title: '', startedAt: '', endedAt: '2026-01-01T00:00:00Z', hasAudio: true, lines: [line('a', 0, 0), line('b', 10, 1), line('c', 20, 0), line('d', 60, 2), line('e', 70, 3)], voiceNames: { 0: '张敏' }, voiceProfiles: { 1: { id: 'p', name: '李强', similarity: 0.8 } }, web: { suggested: { 2: { id: 'q', name: '王芳', similarity: 0.6 } } } } as unknown as Session

it('会后列出每个人：说了多久、听哪一段、名字从哪来', () => {
  const r = roster(s, { a: [{ start: 0, end: 3 }], b: [{ start: 10, end: 14 }], c: [{ start: 20, end: 40 }], d: [{ start: 60, end: 62 }], e: [{ start: 70, end: 71 }] })
  expect(r.map(p => [p.number, p.name, p.from, p.seconds])).toEqual([[1, '张敏', 'mine', 23], [2, '李强', 'print', 4], [3, '王芳', 'like', 2], [4, '', undefined, 1]])
  expect(r[0].clip).toEqual([20, 28])
})

it('旧设置沿用：关掉的还是关，热词档位对应新的三档', () => {
  expect(restore({ voices: false, score: 0.8 })).toMatchObject({ speakers: 'off', boost: 1.3 })
  expect(restore({ voices: true, score: 1.3 })).toMatchObject({ speakers: 'after', boost: 2 })
  expect(restore({ speakers: 'live', boost: 2.5 })).toMatchObject({ speakers: 'live', boost: 2.5 })
})
