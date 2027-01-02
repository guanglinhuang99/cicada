import { randomInt } from 'node:crypto'
import { mkdir, writeFile } from 'node:fs/promises'
import { createServer, request } from 'node:http'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const LIMIT = 64 << 20
const REPORT_LIMIT = 256 << 10
const LETTERS = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ'

async function keep(dir, body) {
  const id = Array.from({ length: 5 }, () => LETTERS[randomInt(LETTERS.length)]).join('')
  const d = new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 19).replace('T', '-').replaceAll(':', '')
  await mkdir(dir, { recursive: true, mode: 0o700 })
  await writeFile(join(dir, `${d}-${id}.txt`), body, { mode: 0o600, flag: 'wx' })
  return id
}

// 朗读服务还能按路径读本机文件当参考声音，所以只转这几项
const SAY = ['model', 'input', 'voice', 'lang_code', 'response_format', 'stream', 'streaming_interval']
const LONGEST = 2000

// 朗读模型约 3% 的句子会多念出怪声、编出没有的话，甚至停不下来，改取样设置治不好。多念的都明显偏长，所以先按字数定一个正常最多念几秒，念到顶就重念；最后一次放宽一倍，念成什么样都给
export const usual = text => {
  const count = re => (text.match(re) ?? []).length
  const han = count(/\p{Script=Han}/gu), digits = count(/\d/g)
  return 2 + 0.3 * han + 0.5 * digits + 0.095 * (text.length - han - digits)
}
const TRIES = [1, 1, 2]
// 模型每秒念 12.5 步
const STEP = 0.08

// 返回的是一个接一个完整的 WAV
export function seconds(body) {
  let sum = 0
  for (let at = 0; at + 12 <= body.length && body.toString('latin1', at, at + 4) === 'RIFF';) {
    let i = at + 12, rate = 0
    while (i + 8 <= body.length && body.toString('latin1', i, i + 4) !== 'data') {
      if (body.toString('latin1', i, i + 4) === 'fmt ') rate = body.readUInt32LE(i + 16)
      const n = body.readUInt32LE(i + 4)
      i += 8 + n + (n & 1)
    }
    if (i + 8 > body.length || !rate) break
    const n = body.readUInt32LE(i + 4)
    sum += n / rate
    at = i + 8 + n
  }
  return sum
}

async function say(speech, asked, signal) {
  for (const [i, room] of TRIES.entries()) {
    const max = Math.ceil(usual(asked.input) * room / STEP)
    const r = await fetch(new URL('/v1/audio/speech', speech), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...asked, max_tokens: max }), signal })
    const body = Buffer.from(await r.arrayBuffer())
    if (!r.ok || i === TRIES.length - 1 || seconds(body) < (max - 2) * STEP) return { status: r.status, type: r.headers.get('content-type') ?? 'application/json', body }
  }
}

export async function modelOf(path, type, body) {
  if (path !== '/v1/audio/transcriptions') return JSON.parse(body.toString('utf8'))?.model
  const names = (await new Response(body, { headers: { 'content-type': type } }).formData()).getAll('model')
  return names.length === 1 ? names[0] : undefined
}

export function relay({ upstream, chat, asr, speech, tts, reports }) {
  const allowed = { '/v1/chat/completions': chat, '/v1/audio/transcriptions': asr, ...(speech ? { '/v1/audio/speech': tts } : {}) }
  return createServer(async (req, res) => {
    const stop = (status, message) => { res.writeHead(status, { 'content-type': 'application/json', connection: 'close' }); res.end(JSON.stringify({ error: { message } })) }
    const path = req.url
    const site = req.headers['sec-fetch-site']
    if (req.method !== 'POST' || !(Object.hasOwn(allowed, path) || (reports && path === '/v1/reports'))) return stop(404, '没有这个接口')
    if (site && site !== 'same-origin') return stop(403, '只能从本网站使用')
    const limit = path === '/v1/reports' ? REPORT_LIMIT : LIMIT
    const parts = []
    let size = 0
    try { for await (const c of req) { size += c.length; if (size > limit) return stop(413, '内容太大'); parts.push(c) } } catch { return }
    let body = Buffer.concat(parts)
    if (path === '/v1/reports') {
      if (!body.length) return stop(400, '报告是空的')
      try {
        const id = await keep(reports, body)
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ id }))
      } catch (e) { console.error(e); stop(500, '报告没有存下来') }
      return
    }
    const type = req.headers['content-type'] ?? ''
    const model = await modelOf(path, type, body).catch(() => undefined)
    if (model !== allowed[path]) return stop(404, `这里只能用 ${allowed[path]}`)
    if (path === '/v1/chat/completions') body = Buffer.from(JSON.stringify(JSON.parse(body.toString('utf8'))))
    if (path === '/v1/audio/speech') {
      const asked = JSON.parse(body.toString('utf8'))
      if (typeof asked.input !== 'string' || asked.input.length > LONGEST) return stop(413, '内容太长')
      const gone = new AbortController()
      res.on('close', () => gone.abort())
      try {
        const said = await say(speech, Object.fromEntries(SAY.filter(k => k in asked).map(k => [k, asked[k]])), gone.signal)
        res.writeHead(said.status, { 'content-type': said.type })
        res.end(said.body)
      } catch { if (!gone.signal.aborted) stop(502, '模型服务没有响应') }
      return
    }
    const { hostname, port } = new URL(upstream)
    const up = request({ hostname, port, path, method: 'POST', headers: { 'content-type': type, 'content-length': body.length } }, r => {
      res.writeHead(r.statusCode, { 'content-type': r.headers['content-type'] ?? 'application/json' })
      r.pipe(res)
      r.on('error', () => res.destroy())
    })
    up.on('error', () => (res.headersSent ? res.destroy() : stop(502, '模型服务没有响应')))
    res.on('close', () => up.destroy())
    up.end(body)
  })
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { UPSTREAM: upstream, CHAT_MODEL: chat, ASR_MODEL: asr, TTS_UPSTREAM: speech, TTS_MODEL: tts, REPORTS: reports, PORT } = process.env
  if (!upstream || !chat || !asr || !PORT) throw new Error('需要设置 UPSTREAM、CHAT_MODEL、ASR_MODEL、PORT')
  if (speech && !tts) throw new Error('设了 TTS_UPSTREAM，还需要设置 TTS_MODEL')
  relay({ upstream, chat, asr, speech, tts, reports }).listen(Number(PORT), '127.0.0.1')
}
