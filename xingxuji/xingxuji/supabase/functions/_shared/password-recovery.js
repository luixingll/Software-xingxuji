const message = '如果该邮箱已注册，重置链接已发送，请查收邮件'
const invalid = '请输入有效的邮箱。'
const unavailable = '暂时无法发送，请稍后重试。'
const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/u
const maxBytes = 4096
const encoder = new TextEncoder()

async function readPayload(request) {
  const reader = request.body?.getReader()
  if (!reader) throw new Error('Empty request')
  const decoder = new TextDecoder()
  let raw = '', size = 0
  for (;;) {
    const { value, done } = await reader.read()
    if (done) return JSON.parse(raw + decoder.decode())
    size += value.byteLength
    if (size > maxBytes) {
      await reader.cancel()
      throw new Error('Request body is too large')
    }
    raw += decoder.decode(value, { stream:true })
  }
}

export function recoveryHandler({ baseUrl, extraOrigins = [], rateSecret, reserve, send }) {
  const redirectTo = new URL('/reset-password', baseUrl).href
  const origins = new Set([new URL(baseUrl).origin, ...extraOrigins])
  const key = crypto.subtle.importKey('raw',encoder.encode(rateSecret),{name:'HMAC',hash:'SHA-256'},false,['sign'])
  return async request => {
    const origin = request.headers.get('origin')
    const headers = new Headers({ 'Cache-Control':'no-store', Vary:'Origin' })
    const reply = (status, text) => Response.json({ message:text }, { status,headers })
    if (origin && !origins.has(origin)) return reply(403, unavailable)
    if (origin) {
      headers.set('Access-Control-Allow-Origin',origin)
      headers.set('Access-Control-Allow-Headers','Content-Type')
      headers.set('Access-Control-Allow-Methods','POST, OPTIONS')
      headers.set('Access-Control-Expose-Headers','Retry-After')
    }
    if (request.method === 'OPTIONS') return new Response(null,{status:204,headers})
    if (request.method !== 'POST') {
      headers.set('Allow','POST, OPTIONS')
      return reply(405, unavailable)
    }

    let email
    try {
      const body = await readPayload(request)
      email = typeof body?.email === 'string' ? body.email.trim().toLowerCase() : ''
    } catch { return reply(400, invalid) }
    if (email.length > 254 || !emailPattern.test(email)) return reply(400, invalid)
    try {
      const signature = await crypto.subtle.sign('HMAC',await key,encoder.encode(email))
      const emailKey = Array.from(new Uint8Array(signature),value=>value.toString(16).padStart(2,'0')).join('')
      const retryAfter = await reserve(emailKey)
      if (retryAfter > 0) {
        headers.set('Retry-After',String(retryAfter))
        return reply(429,message)
      }
      await send(email, redirectTo).catch(() => {})
      headers.set('Retry-After','60')
      return reply(202,message)
    } catch { return reply(503,unavailable) }
  }
}
