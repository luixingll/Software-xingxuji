import { computed, readonly, shallowRef, watch } from 'vue'
import { registerPlugin } from '@capacitor/core'
import { nativeActive } from '../utils/nativeLifecycle.js'
import { nativeOS } from '../utils/platform.ts'
import { activeArchiveId } from '../repository/local/activeArchive.ts'
import { user } from './supabase.js'

const biometrics = registerPlugin('PrivacyBiometric')
export const androidBiometric = nativeOS() === 'android'
export const durations = [[30, '30 秒'], [60, '1 分钟'], [300, '5 分钟']]
const defaults = { diary:true, wish:false, diaryFeed:false, wishFeed:false, seconds:60, fingerprint:false }
const record = shallowRef(defaults)
const open = shallowRef(false)
const key = computed(() => activeArchiveId.value ? 'xingxuji:privacy:archive:' + activeArchiveId.value :
  user.value?.id ? 'xingxuji:privacy:account:' + user.value.id : '')
export const privacy = readonly(record)
export const unlocked = readonly(open)
export const configured = computed(() => !!record.value.pin)
export const protectedKind = kind => ['diary','diary_entry'].includes(kind) ? 'diary' :
  ['wish','wishlist','wishlist_logs','log'].includes(kind) ? 'wish' : ''
export function isLocked(kind) {
  const module = protectedKind(kind)
  return !!module && !open.value && record.value[module]
}
export const lockMask = computed(() => Number(isLocked('diary')) + 2 * Number(isLocked('wish')))
export const lockedNames = computed(() => [isLocked('diary') && '朝夕簿', isLocked('wish') && '星愿罐'].filter(Boolean).join('、'))
export const lockedBackup = computed(() => configured.value && !!lockMask.value)
let timer, deadline = 0, generation = 0
export function lock() {
  generation++
  open.value = false
  clearTimeout(timer)
}
function renew() {
  clearTimeout(timer)
  const delay = record.value.seconds * 1000
  deadline = Date.now() + delay
  timer = setTimeout(lock, delay)
}
function activity(event) {
  if (!open.value) return
  if (Date.now() >= deadline) lock()
  else if (!document.hidden && event.type !== 'visibilitychange' && event.type !== 'pageshow') renew()
}
function grant() {
  renew()
  open.value = true
}
function load() {
  lock()
  try {
    const raw = key.value && localStorage.getItem(key.value)
    const data = raw ? JSON.parse(raw) : defaults
    if (typeof data?.diary !== 'boolean' || typeof data.wish !== 'boolean' ||
        !durations.some(([s]) => s === data.seconds) || (data.pin && (!data.salt || !data.recovery))) throw Error()
    record.value = { ...defaults, ...data }
  } catch {
    record.value = { ...defaults, wish:true, unavailable:true }
  }
}
export function startPrivacy() {
  const stop = watch(key, load, { immediate:true, flush:'sync' })
  const resume = watch(nativeActive, active => {
    if (active && open.value && Date.now() >= deadline) lock()
  }, { flush:'sync' })
  const sync = e => { if (!e.key || e.key === key.value) load() }
  window.addEventListener('storage', sync)
  const events = ['pointerdown','pointermove','keydown','input','wheel','visibilitychange','pageshow']
  for (const event of events) window.addEventListener(event, activity, { capture:true, passive:true })
  return () => {
    stop()
    resume()
    lock()
    window.removeEventListener('storage', sync)
    for (const event of events) window.removeEventListener(event, activity, true)
  }
}
function persist(patch) {
  if (!key.value || record.value.unavailable) throw Error('无法读取本机隐私设置。')
  const data = { ...record.value, ...patch }
  try { localStorage.setItem(key.value, JSON.stringify(data)) }
  catch { throw Error('隐私设置未保存，请检查本机存储权限。') }
  record.value = data
}
function current(epoch) {
  if (generation !== epoch) throw Error('验证已过期，请重新操作。')
}
async function authenticate() {
  if (!androidBiometric) throw Error('请使用四位数密码。')
  const epoch = generation
  try { await biometrics.authenticate() }
  catch { throw Error('生物识别未通过，请重试或使用四位数密码。') }
  current(epoch)
}
export async function fingerprintAvailable() {
  if (!androidBiometric) return false
  try { return (await biometrics.available()).available }
  catch { return false }
}
export async function unlockFingerprint() {
  if (!configured.value || !record.value.fingerprint) throw Error('尚未开启指纹解锁。')
  await authenticate()
  grant()
}
export async function changePrivacy(field, value) {
  if (!Object.hasOwn(defaults, field) || record.value.unavailable || (configured.value && !open.value))
    throw Error('请先验证身份。')
  if (field === 'seconds' ? !durations.some(([s]) => s === value) : typeof value !== 'boolean') throw Error('设置无效。')
  if (field === 'fingerprint' && value) {
    if (!configured.value) throw Error('请先设置备用密码。')
    await authenticate()
  }
  persist({ [field]:value })
  if (open.value) renew()
}

const hex = bytes => Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('')
const random = () => hex(crypto.getRandomValues(new Uint8Array(16)))
async function digest(value, salt) {
  if (!globalThis.crypto?.subtle) throw Error('请在本机应用或 HTTPS 中设置密码。')
  const encoder = new TextEncoder()
  const secret = await crypto.subtle.importKey('raw', encoder.encode(value), 'PBKDF2', false, ['deriveBits'])
  const bits = await crypto.subtle.deriveBits({ name:'PBKDF2', hash:'SHA-256', salt:encoder.encode(salt), iterations:600000 }, secret, 256)
  return hex(new Uint8Array(bits))
}
export async function verify(value, recovery = false) {
  const epoch = generation
  const stored = record.value
  const left = Math.ceil((stored.until - Date.now()) / 1000)
  if (left > 0) throw Error('尝试次数过多，请在 ' + left + ' 秒后重试。')
  if (!stored.pin) throw Error('尚未设置密码。')
  const field = recovery ? 'recovery' : 'pin'
  const hash = await digest(recovery ? value.toLowerCase().replace(/[-\s]/g, '') : value, stored.salt + field)
  current(epoch)
  if (hash !== stored[field]) {
    const fails = (record.value.fails || 0) + 1
    persist({ fails, until:fails >= 5 ? Date.now() + Math.min(30 * 2 ** (fails-5), 300) * 1000 : 0 })
    throw Error(fails >= 5 ? '验证失败，请稍后再试。' : recovery ? '恢复码不正确。' : '密码不正确。')
  }
  if (stored.fails) persist({ fails:0, until:0 })
  if (!recovery) grant()
}
// Commit only after the owner has saved the recovery code. A stale dialog cannot replace credentials.
export async function preparePin(pin, recoveryCode) {
  const epoch = generation
  if (!/^\d{4}$/.test(pin)) throw Error('请输入四位数字。')
  if (configured.value && !open.value) await verify(recoveryCode, true)
  current(epoch)
  const expires = Date.now() + 300000
  const salt = random(), code = random()
  const [pinHash, recovery] = await Promise.all([digest(pin, salt + 'pin'), digest(code, salt + 'recovery')])
  current(epoch)
  return {
    code:code.toUpperCase().match(/.{4}/g).join('-'),
    confirm() {
      current(epoch)
      if (Date.now() >= expires) throw Error('恢复码已过期，请返回并重新设置。')
      persist({ pin:pinHash, salt, recovery, fails:0, until:0, fingerprint:false })
      generation++
      grant()
    },
  }
}
