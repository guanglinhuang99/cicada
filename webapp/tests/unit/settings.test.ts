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

test('存着旧预设的浏览器换成现在的，自己填的别家接口不动', () => {
  const site = { asr: { baseUrl: 'https://a/v1', key: '', model: 'r2' }, ai: { baseUrl: 'https://a/v1', key: '', model: 'm2' }, industry: '' }
  const at = (baseUrl: string, model: string, key = '') => ({ baseUrl, model, key })
  const now = { baseUrl: 'https://a/v1', model: 'm2' }
  expect(restore({ ai: { ...at('https://a/v1', '/old/path'), notesModel: '/old/path' }, asrApi: at('https://a/asr', '/old/asr') }, site)).toMatchObject({ ai: { ...now, notesModel: '' }, asrApi: site.asr })
  expect(restore({ ai: at('http://10.0.0.1:8080/v1', 'x', 'secret') }, site).ai).toMatchObject({ ...now, key: '' })
  expect(restore({ ai: at('', '', 'k') }, site).ai).toMatchObject({ ...now, key: 'k' })
  for (const mine of [at('https://b/v1', 'x', 'k'), at('http://localhost:1234/v1', 'x')]) expect(restore({ ai: mine }, site).ai).toEqual(mine)
  const kept = restore({}, site)
  for (const bad of ['http://10.0.0.1:3425/v1/audio/transcriptions', 'https://100.107.0.1:3425/v1/audio/transcriptions', 'https://192.168.1.2/v1']) expect(restore({ ...kept, ai: at(bad, 'm2') }, site).ai).toMatchObject(now)
  for (const fine of ['https://100.20.0.1/v1', 'https://10.example.com/v1']) expect(restore({ ...kept, ai: at(fine, 'x') }, site).ai.baseUrl).toBe(fine)
  const next = { ...site, ai: { ...site.ai, model: 'm3' } }
  expect(restore(kept, next).ai.model).toBe('m3')
  expect(restore({ ...kept, ai: { ...kept.ai, model: '自己选的' } }, next).ai.model).toBe('自己选的')
})
