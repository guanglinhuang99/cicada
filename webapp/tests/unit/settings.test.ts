import { expect, test } from 'vitest'
import { asrConfig, restore } from '../../src/app/settings.ts'

test('默认只在会后写纪要、不翻译，旧设置照样能读', () => {
  expect(restore()).toMatchObject({ notesWhen: 'after', translate: false })
  expect(restore({ autoNotes: true }).notesWhen).toBe('after')
  expect(restore({ autoNotes: false }).notesWhen).toBe('off')
  expect(restore({ autoNotes: false, notesWhen: 'live' }).notesWhen).toBe('live')
  expect(restore({ autoNotes: true })).not.toHaveProperty('autoNotes')
})

test('网站填好识别服务时默认用它，自己选过的不变', () => {
  const site = { asr: { baseUrl: 'https://a/v1', key: '', model: 'r' }, ai: { baseUrl: 'https://a/v1', key: '', model: 'm' }, industry: '' }
  const old = restore({ asr: 'local' }, site)
  expect(old.engine).toBe('server')
  expect(old).not.toHaveProperty('asr')
  expect(asrConfig(old)).toEqual({ baseUrl: 'https://a/v1', key: '', model: 'r' })
  expect(restore({ engine: 'local' }, site).engine).toBe('local')
  expect(restore({ asr: 'local' }, { ...site, asr: { baseUrl: '', key: '', model: '' } }).engine).toBe('local')
})
