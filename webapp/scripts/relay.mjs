import { createServer, request } from 'node:http'
import { pathToFileURL } from 'node:url'

const LIMIT = 64 << 20

export async function modelOf(path, type, body) {
  if (path === '/v1/chat/completions') return JSON.parse(body.toString('utf8'))?.model
  const names = (await new Response(body, { headers: { 'content-type': type } }).formData()).getAll('model')
  return names.length === 1 ? names[0] : undefined
}

export function relay({ upstream, chat, asr }) {
  const allowed = { '/v1/chat/completions': chat, '/v1/audio/transcriptions': asr }
  const { hostname, port } = new URL(upstream)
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
  const { UPSTREAM: upstream, CHAT_MODEL: chat, ASR_MODEL: asr, PORT } = process.env
  if (!upstream || !chat || !asr || !PORT) throw new Error('需要设置 UPSTREAM、CHAT_MODEL、ASR_MODEL、PORT')
  relay({ upstream, chat, asr }).listen(Number(PORT), '127.0.0.1')
}
