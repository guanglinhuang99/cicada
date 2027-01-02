import { createServer, request, type Server } from 'node:http'
import { mkdtempSync, readdirSync, readFileSync, statSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, expect, test } from 'vitest'
// @ts-expect-error 没有类型声明的脚本
import { relay, seconds } from '../../scripts/relay.mjs'

const seen: { path?: string; auth?: string; body: string }[] = []
const up = createServer(async (q, r) => { let body = ''; for await (const c of q) body += c; seen.push({ path: q.url, auth: q.headers.authorization, body }); r.setHeader('content-type', 'application/json'); r.end('{"ok":true}') })
let gate: Server
let base = ''
const reports = join(mkdtempSync(join(tmpdir(), 'reports-')), 'in')
const listen = (s: Server) => new Promise<string>(ok => s.listen(0, '127.0.0.1', () => ok(`http://127.0.0.1:${(s.address() as AddressInfo).port}`)))
beforeAll(async () => { const upstream = await listen(up); gate = relay({ upstream, chat: 'chat-1', asr: 'asr-1', speech: upstream, tts: 'tts-1', reports }) as Server; base = await listen(gate) })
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

test('问题报告存成文件，只有自己能读；空的、太大的、别的网站发的不收', async () => {
  const put = (body: string, headers: Record<string, string> = {}) => fetch(`${base}/v1/reports`, { method: 'POST', body, headers })
  const r = await put('喵记问题报告\n说明：没有出纪要')
  const { id } = await r.json() as { id: string }
  const files = readdirSync(reports)
  expect(files).toHaveLength(1)
  expect(files[0]).toMatch(new RegExp(`^\\d{4}-\\d\\d-\\d\\d-\\d{6}-${id}\\.txt$`))
  expect(readFileSync(join(reports, files[0]), 'utf8')).toBe('喵记问题报告\n说明：没有出纪要')
  expect(statSync(join(reports, files[0])).mode & 0o777).toBe(0o600)
  expect((await put('')).status).toBe(400)
  expect((await put('x'.repeat(300 << 10))).status).toBe(413)
  expect((await fetch(`${base}/v1/reports`)).status).toBe(404)
  const cross = await new Promise(ok => request(`${base}/v1/reports`, { method: 'POST', headers: { 'sec-fetch-site': 'cross-site' } }, r => { r.resume(); ok(r.statusCode) }).end('x'))
  expect(cross).toBe(403)
  expect(readdirSync(reports)).toHaveLength(1)
})

test('别的网站不能借用', async () => {
  const status = await new Promise(ok => request(`${base}/v1/chat/completions`, { method: 'POST', headers: { 'sec-fetch-site': 'cross-site' } }, r => { r.resume(); ok(r.statusCode) }).end('{"model":"chat-1"}'))
  expect(status).toBe(403)
})

test('朗读只转要念的内容，不让别人借它读本机文件', async () => {
  const say = (o: object) => fetch(`${base}/v1/audio/speech`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(o) })
  expect((await say({ model: 'tts-1', input: 'Hi.', voice: 'Ryan', ref_audio: '/etc/passwd', ref_text: 'x' })).status).toBe(200)
  expect(seen.at(-1)).toMatchObject({ path: '/v1/audio/speech', body: '{"model":"tts-1","input":"Hi.","voice":"Ryan","max_tokens":29}' })
  expect((await say({ model: 'tts-1', input: '我们这边的预算是三千万元。', max_tokens: 99999 })).status).toBe(200)
  expect(JSON.parse((seen.at(-1) as { body: string }).body).max_tokens, '念多久由字数定，不听网页的').toBe(72)
  const n = seen.length
  expect((await say({ model: 'paid', input: 'Hi.' })).status).toBe(404)
  expect((await say({ model: 'tts-1', input: 'x'.repeat(3000) })).status).toBe(413)
  expect((await say({ model: 'tts-1' })).status).toBe(413)
  expect(seen.length).toBe(n)
})

// 每秒 12.5 步，一段一段返回，每段是完整的 WAV
const wav = (sec: number) => { const n = Math.round(sec * 24000) * 2; const h = Buffer.alloc(44 + n); h.write('RIFF', 0); h.writeUInt32LE(36 + n, 4); h.write('WAVEfmt ', 8); h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22); h.writeUInt32LE(24000, 24); h.writeUInt32LE(48000, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34); h.write('data', 36); h.writeUInt32LE(n, 40); return h }

test('一句念得明显太长就重念，不把怪声送出去；第三次放宽，念成什么样都给', async () => {
  const text = 'Can we receive the contract by next Friday?'
  let takes: number[] = []
  const limits: number[] = []
  const voice = createServer(async (q, r) => {
    let body = ''; for await (const c of q) body += c
    const max = (JSON.parse(body) as { max_tokens: number }).max_tokens
    limits.push(max)
    const sec = Math.min(takes.shift()!, max * 0.08)
    r.setHeader('content-type', 'audio/wav')
    r.end(Buffer.concat([wav(0.4), wav(sec - 0.4)]))
  })
  const speech = await listen(voice)
  const own = relay({ upstream: speech, chat: 'chat-1', asr: 'asr-1', speech, tts: 'tts-1' }) as Server
  const at = await listen(own)
  const length = async (...t: number[]) => {
    takes = t; limits.length = 0
    const r = await fetch(`${at}/v1/audio/speech`, { method: 'POST', body: JSON.stringify({ model: 'tts-1', input: text }) })
    return [Math.round(seconds(Buffer.from(await r.arrayBuffer())) * 10) / 10, limits.length]
  }
  expect(await length(3.8)).toEqual([3.8, 1])
  expect(await length(11.4, 3.5)).toEqual([3.5, 2])
  expect(await length(600, 600, 3.2)).toEqual([3.2, 3])
  const [worst, tries] = await length(600, 600, 600)
  expect(tries).toBe(3)
  expect(worst).toBeLessThan(13)
  own.close(); voice.close()
})
