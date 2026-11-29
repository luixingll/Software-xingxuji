const endpoint = 'https://qyapi.weixin.qq.com/cgi-bin/webhook/send'
const invalidAddress = '这不是有效的机器人地址'
const utf8 = new TextEncoder()

export function robotKey(input) {
  let value = typeof input === 'string' ? input.trim() : ''
  if (value.includes('://')) {
    let url
    try { url = new URL(value) } catch { throw Error(invalidAddress) }
    if (url.origin + url.pathname !== endpoint || url.username || url.password || url.hash || url.searchParams.getAll('key').length !== 1)
      throw Error(invalidAddress)
    value = url.searchParams.get('key') || ''
  }
  if (!/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(value)) throw Error(invalidAddress)
  return value.toLowerCase()
}

const base64 = data => btoa(String.fromCharCode(...new Uint8Array(data)))
const unbase64 = data => Uint8Array.from(atob(data), char => char.charCodeAt(0))

function aesKey(secret) {
  const bytes = unbase64(secret ?? '')
  if (bytes.length !== 32) throw Error('encryption configuration unavailable')
  return crypto.subtle.importKey('raw',bytes,'AES-GCM',false,['encrypt','decrypt'])
}

export async function encryptRobot(key, owner, secret) {
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const encrypted = await crypto.subtle.encrypt({ name:'AES-GCM',iv,additionalData:utf8.encode(owner) },await aesKey(secret),utf8.encode(key))
  const fingerprint = await crypto.subtle.digest('SHA-256',utf8.encode(key))
  return { webhook_key: `${base64(iv)}.${base64(encrypted)}`, key_hash: base64(fingerprint), key_tail: key.slice(-6) }
}

export async function decryptRobot(ciphertext, owner, secret) {
  const [iv, data] = ciphertext.split('.').map(unbase64)
  const plain = await crypto.subtle.decrypt({ name:'AES-GCM',iv,additionalData:utf8.encode(owner) },await aesKey(secret),data)
  return robotKey(new TextDecoder().decode(plain))
}

export async function sendRobot(key, message, now, fetcher = fetch) {
  const failed = (message, code = null, retryable = false) => ({ state:'failed',code,message,retryable })
  try {
    const response = await fetcher(endpoint + '?key=' + encodeURIComponent(key), { method:'POST', redirect:'error',
      signal:AbortSignal.timeout(8000),headers:{ 'Content-Type':'application/json' },body:JSON.stringify(message) })
    const result = await response.json().catch(() => null)
    const code = Number.isInteger(result?.errcode) ? result.errcode : null
    if (response.ok && code === 0) return { state:'sent',code:0,message:null,retryable:false }
    if (response.status === 429 || [45009,45011,45033,45047,90200].includes(code) || /频率|频繁|rate limit/i.test(result?.errmsg ?? '')) {
      const minutes = Math.min(30, Math.max(5, Math.ceil(Number(response.headers.get('Retry-After')) / 60) || 5))
      return { state:'skipped',code,message:'机器人限频，稍后合并重试',retryable:true,retryAt:new Date(now + minutes * 60_000).toISOString() }
    }
    if (code >= 91000 && code <= 93000) return failed('Webhook 地址无效或机器人已被移除',code,true)
    if (code !== null && code !== 0) return failed('企业微信拒绝了这条消息',code,true)
    return failed('送达结果未知，未重复发送')
  } catch {
    return failed('无法确认送达结果，未重复发送')
  }
}
