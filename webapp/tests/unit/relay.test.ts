import { createServer, request, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterAll, beforeAll, expect, test } from 'vitest'
// @ts-expect-error 没有类型声明的脚本
import { relay } from '../../scripts/relay.mjs'

const seen: { path?: string; auth?: string; body: string }[] = []
const up = createServer(async (q, r) => { let body = ''; for await (const c of q) body += c; seen.push({ path: q.url, auth: q.headers.authorization, body }); r.setHeader('content-type', 'application/json'); r.end('{"ok":true}') })
let gate: Server
let base = ''
const listen = (s: Server) => new Promise<string>(ok => s.listen(0, '127.0.0.1', () => ok(`http://127.0.0.1:${(s.address() as AddressInfo).port}`)))
beforeAll(async () => { const upstream = await listen(up); gate = relay({ upstream, chat: 'chat-1', asr: 'asr-1', speech: upstream, tts: 'tts-1' }) as Server; base = await listen(gate) })
afterAll(() => { gate.close(); up.close() })

const chat = (body: string, headers: Record<string, string> = {}) => fetch(`${base}/v1/chat/completions`, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body })
const form = (...models: string[]) => { const f = new FormData(); f.append('file', new Blob(['x']), 'a.wav'); for (const m of models) f.append('model', m); return fetch(`${base}/v1/audio/transcriptions`, { method: 'POST', body: f }) }

test('只放行指定的两个模型，不把网页带来的 Key 传下去', async () => {
  expect((await chat('{"model":"chat-1"}', { authorization: 'Bearer x' })).status).toBe(200)
  expect(seen.at(-1)).toEqual({ path: '/v1/chat/completions', auth: undefined, body: '{"model":"chat-1"}' })
  expect((await form('asr-1')).status).toBe(200)
  const n = seen.length
  for (const r of [await chat('{"model":"paid"}'), await chat('{}'), await chat('坏的'), await form('chat-1'), await form('asr-1', 'paid'), await form(), await fetch(`${base}/v1/models`), await fetch(`${base}/v1/messages`, { method: 'POST', body: '{"model":"chat-1"}' })]) expect(r.status).toBe(404)
  expect(seen.length).toBe(n)
})

test('同一个字段写两遍，传下去的就是检查过的那个', async () => {
  await chat(String.raw`{"model":"paid","\u006dodel":"chat-1"}`)
  expect(seen.at(-1)?.body).toBe('{"model":"chat-1"}')
})

test('别的网站不能借用', async () => {
  const status = await new Promise(ok => request(`${base}/v1/chat/completions`, { method: 'POST', headers: { 'sec-fetch-site': 'cross-site' } }, r => { r.resume(); ok(r.statusCode) }).end('{"model":"chat-1"}'))
  expect(status).toBe(403)
})

test('朗读只转要念的内容，不让别人借它读本机文件', async () => {
  const say = (o: object) => fetch(`${base}/v1/audio/speech`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(o) })
  expect((await say({ model: 'tts-1', input: 'Hi.', voice: 'Ryan', ref_audio: '/etc/passwd', ref_text: 'x' })).status).toBe(200)
  expect(seen.at(-1)).toMatchObject({ path: '/v1/audio/speech', body: '{"model":"tts-1","input":"Hi.","voice":"Ryan","max_tokens":58}' })
  expect((await say({ model: 'tts-1', input: '我们这边的预算是三千万元。', max_tokens: 99999 })).status).toBe(200)
  expect(JSON.parse((seen.at(-1) as { body: string }).body).max_tokens, '念多久由字数定，不听网页的').toBe(128)
  const n = seen.length
  expect((await say({ model: 'paid', input: 'Hi.' })).status).toBe(404)
  expect((await say({ model: 'tts-1', input: 'x'.repeat(3000) })).status).toBe(413)
  expect((await say({ model: 'tts-1' })).status).toBe(413)
  expect(seen.length).toBe(n)
})
