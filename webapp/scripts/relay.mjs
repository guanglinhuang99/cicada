import { createServer, request } from 'node:http'
import { pathToFileURL } from 'node:url'

const LIMIT = 64 << 20

// 朗读服务还能按路径读本机文件当参考声音，所以只转这几项
const SAY = ['model', 'input', 'voice', 'lang_code', 'response_format', 'stream', 'streaming_interval']
const LONGEST = 2000

export async function modelOf(path, type, body) {
  if (path !== '/v1/audio/transcriptions') return JSON.parse(body.toString('utf8'))?.model
  const names = (await new Response(body, { headers: { 'content-type': type } }).formData()).getAll('model')
  return names.length === 1 ? names[0] : undefined
}

export function relay({ upstream, chat, asr, speech, tts }) {
  const allowed = { '/v1/chat/completions': chat, '/v1/audio/transcriptions': asr, ...(speech ? { '/v1/audio/speech': tts } : {}) }
  return createServer(async (req, res) => {
    const stop = (status, message) => { res.writeHead(status, { 'content-type': 'application/json', connection: 'close' }); res.end(JSON.stringify({ error: { message } })) }
    const path = req.url
    const site = req.headers['sec-fetch-site']
    if (req.method !== 'POST' || !Object.hasOwn(allowed, path)) return stop(404, '没有这个接口')
    if (site && site !== 'same-origin') return stop(403, '只能从本网站使用')
    const parts = []
    let size = 0
    try { for await (const c of req) { size += c.length; if (size > LIMIT) return stop(413, '内容太大'); parts.push(c) } } catch { return }
    let body = Buffer.concat(parts)
    const type = req.headers['content-type'] ?? ''
    const model = await modelOf(path, type, body).catch(() => undefined)
    if (model !== allowed[path]) return stop(404, `这里只能用 ${allowed[path]}`)
    if (path === '/v1/chat/completions') body = Buffer.from(JSON.stringify(JSON.parse(body.toString('utf8'))))
    if (path === '/v1/audio/speech') {
      const asked = JSON.parse(body.toString('utf8'))
      if (typeof asked.input !== 'string' || asked.input.length > LONGEST) return stop(413, '内容太长')
      body = Buffer.from(JSON.stringify(Object.fromEntries(SAY.filter(k => k in asked).map(k => [k, asked[k]]))))
    }
    const { hostname, port } = new URL(path === '/v1/audio/speech' ? speech : upstream)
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
  const { UPSTREAM: upstream, CHAT_MODEL: chat, ASR_MODEL: asr, TTS_UPSTREAM: speech, TTS_MODEL: tts, PORT } = process.env
  if (!upstream || !chat || !asr || !PORT) throw new Error('需要设置 UPSTREAM、CHAT_MODEL、ASR_MODEL、PORT')
  if (speech && !tts) throw new Error('设了 TTS_UPSTREAM，还需要设置 TTS_MODEL')
  relay({ upstream, chat, asr, speech, tts }).listen(Number(PORT), '127.0.0.1')
}
