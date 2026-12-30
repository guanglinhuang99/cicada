export interface AiConfig { baseUrl: string; key: string; model: string; notesModel?: string }
export type AiErrorKind = 'config' | 'key' | 'model' | 'rate' | 'cors' | 'unreachable' | 'timeout' | 'reply' | 'aborted'

export class AiError extends Error {
  kind: AiErrorKind
  status?: number
  constructor(kind: AiErrorKind, message: string, status?: number) { super(message); this.kind = kind; this.status = status }
}

export const configured = (c: AiConfig): boolean => !!c.baseUrl.trim() && !!c.model.trim()

export function endpoint(base: string): string {
  const b = base.trim().replace(/\/+$/, '').replace(/\/audio\/transcriptions$/, '')
  return b.endsWith('/chat/completions') ? b : /\/(?:v\d+\w*|openai|compatible-mode\/v\d+)$/.test(b) ? `${b}/chat/completions` : `${b}/v1/chat/completions`
}

export interface ChatOptions { json?: boolean; maxTokens?: number; timeout?: number; signal?: AbortSignal; model?: string; patient?: boolean }

const noJson = new Set<string>()
const sleep = (ms: number, signal?: AbortSignal) => new Promise<void>((ok, no) => {
  const t = setTimeout(ok, ms)
  signal?.addEventListener('abort', () => { clearTimeout(t); no(new AiError('aborted', '已取消')) }, { once: true })
})

async function reachable(url: string): Promise<boolean> {
  try { await fetch(url, { mode: 'no-cors', method: 'GET', credentials: 'omit', signal: AbortSignal.timeout(8000) }); return true } catch { return false }
}

async function explain(url: string): Promise<AiError> {
  if (typeof location !== 'undefined' && location.protocol === 'https:' && /^http:\/\/(?!localhost|127\.|\[::1\])/.test(url)) return new AiError('unreachable', '浏览器不允许这个网页连接 http:// 开头的接口，请换成 https:// 开头的地址。')
  if (await reachable(url)) return new AiError('cors', `这个接口不允许网页直接访问（跨域限制，CORS）。请联系接口的管理员放行来源 ${typeof location === 'undefined' ? '' : location.origin}，或换一个支持网页访问的接口地址。`)
  return new AiError('unreachable', '连不上这个接口。请检查地址和网络。')
}

function scrub(text: string, key: string): string {
  const t = key ? text.replaceAll(key, '***') : text
  return t.replace(/\b(sk|key)-[\w-]{6,}/gi, '***').slice(0, 200)
}

async function failure(r: Response, key: string): Promise<AiError> {
  const body = await r.text().catch(() => '')
  let detail = ''
  try { const o = JSON.parse(body); detail = String(o?.error?.message ?? o?.message ?? '') } catch { detail = body.startsWith('<') ? '' : body }
  detail = scrub(detail, key)
  const tail = detail ? `（${detail}）` : ''
  if (r.status === 401 || r.status === 403) return new AiError('key', `API Key 无效或没有权限${tail}`, r.status)
  if (r.status === 404) return new AiError('model', `找不到这个接口或模型，请检查地址和模型名${tail}`, r.status)
  if (r.status === 429) return new AiError('rate', `请求太频繁或额度用完了${tail}`, r.status)
  return new AiError('reply', `接口返回错误 ${r.status}${tail}`, r.status)
}

export async function chat(c: AiConfig, system: string, user: string, o: ChatOptions = {}): Promise<string> {
  if (!configured(c)) throw new AiError('config', '还没有设置 AI 接口')
  const url = endpoint(c.baseUrl)
  const model = o.model?.trim() || c.model.trim()
  const memo = url + '\n' + model
  let json = !!o.json && !noJson.has(memo)
  for (let attempt = 0; ; attempt++) {
    const limit = AbortSignal.timeout((o.timeout ?? 60) * 1000)
    const signal = o.signal ? AbortSignal.any([o.signal, limit]) : limit
    let r: Response
    try {
      r = await fetch(url, {
        method: 'POST', credentials: 'omit', referrerPolicy: 'no-referrer', signal,
        headers: { 'content-type': 'application/json', ...(c.key.trim() ? { authorization: `Bearer ${c.key.trim()}` } : {}) },
        body: JSON.stringify({
          model, messages: [{ role: 'system', content: system }, { role: 'user', content: user }], temperature: 0.2, stream: false,
          ...(o.maxTokens ? { max_tokens: o.maxTokens } : {}), ...(json ? { response_format: { type: 'json_object' } } : {}),
        }),
      })
      if (r.ok) {
        const body = await r.json().catch(() => undefined) as { choices?: { message?: { content?: unknown } }[] } | undefined
        const content = body?.choices?.[0]?.message?.content
        const text = Array.isArray(content) ? content.map(x => (x as { text?: string }).text ?? '').join('') : typeof content === 'string' ? content : ''
        const answer = text.split('</think>').at(-1)!.trim()
        if (!answer) throw new AiError('reply', '接口没有返回内容，可能不是 OpenAI 兼容接口')
        return answer
      }
    } catch (e) {
      if (e instanceof AiError) throw e
      if (o.signal?.aborted) throw new AiError('aborted', '已取消')
      if (limit.aborted) throw new AiError('timeout', 'AI 接口超时没有回应')
      throw await explain(url)
    }
    if (json && (r.status === 400 || r.status === 422)) { json = false; noJson.add(memo); continue }
    if ((r.status === 429 || r.status >= 500) && attempt < (o.patient ? 3 : 1)) {
      const after = Number(r.headers.get('retry-after'))
      await sleep(Math.min(20, after > 0 ? after : 2 ** (attempt + 1)) * 1000, o.signal)
      continue
    }
    throw await failure(r, c.key.trim())
  }
}
