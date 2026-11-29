import { isNativeApp } from '../utils/platform.ts'
import { cloudSite, supabaseUrl } from './supabase.js'

export const recoveryMessage = '如果该邮箱已注册，重置链接已发送，请查收邮件'
export const passwordIsValid = password => password.length >= 8 && /[A-Za-z]/.test(password) && /[0-9]/.test(password)

export async function requestRecovery(email) {
  if (!supabaseUrl) throw new Error('当前版本尚未配置找回密码服务。')
  const url = new URL('functions/v1/auth-recover',supabaseUrl.replace(/\/?$/,'/'))
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: email.trim() }),
  })
  if (!response.ok && response.status !== 429) throw new Error('暂时无法发送，请稍后重试。')
  return Math.max(60, Number(response.headers.get('Retry-After')) || 0)
}

export async function openWebAccountFromApp() {
  if (!isNativeApp()) return
  const url = new URL('/login', cloudSite)
  if (url.protocol !== 'https:') throw new Error('网页版账号地址须使用 HTTPS。')
  const { Browser } = await import('@capacitor/browser')
  await Browser.open({ url: url.href })
}

export function takeRecoveryToken() {
  const url = new URL(window.location.href)
  const fragment = new URLSearchParams(url.hash.slice(1))
  const token = fragment.get('token_hash') || url.searchParams.get('token_hash')
  if (!url.hash && !url.search) return null
  window.history.replaceState(window.history.state, '', url.pathname)
  return token && /^[A-Za-z0-9_-]{32,256}$/.test(token) ? token : null
}
