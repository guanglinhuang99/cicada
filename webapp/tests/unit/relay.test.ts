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
beforeAll(async () => { gate = relay({ upstream: await listen(up), chat: 'chat-1', asr: 'asr-1' }) as Server; base = await listen(gate) })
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
