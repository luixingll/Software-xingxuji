import { apiError, checked, env, isbnFrom, jsonFetch, normalize, positive, serveMetadata, text, validIsbn }
  from '../_shared/media-core.js'

const source = 'jisu'
const ledger = 'lookup_ledger'
const pending = { candidates: [], pending: true }
const coverHosts = new Set(['api.jisuapi.com', 'pic1.jisuapi.cn'])
const titleCacheMinutes = 7 * 24 * 60
const quotaError = () => apiError(429, '试用图书查询额度已用完，请手动填写。')
const sourceError = () => apiError(503, '图书源暂时不可用，请稍后重试。')

function lookupKey(query) {
  const isbn = isbnFrom(query)
  if (isbn) return { isbn, key: 'isbn:' + isbn }
  if (/^https?:/i.test(query)) throw apiError(400, '请粘贴含 ISBN 的商品链接，或直接输入书名。')
  return { isbn: '', key: 'title:' + normalize(query) }
}

function coverAddress(value) {
  try {
    const url = new URL(text(value, 1600))
    if (!['https:', 'http:'].includes(url.protocol) || url.port || url.username || url.password ||
        !coverHosts.has(url.hostname) || !/^\/isbn\/+upload\/[\w/.%-]+\.(?:jpe?g|png|webp)$/i.test(url.pathname)) return null
    url.protocol = 'https:'
    return url.href
  } catch {
    return null
  }
}

function mapBook(row, details) {
  const base = {
    source,
    isbn: isbnFrom(row.isbn) || isbnFrom(row.isbn10),
    title: text(row.title, 300),
    author: text(row.author, 300),
    publisher: text(row.publisher, 160),
  }
  if (!details) return { ...base, preview: true }
  return {
    ...base,
    subtitle: text(row.subtitle, 300),
    translator: text(row.translator, 160),
    published_date: text(row.pubdate, 40),
    pages: positive(row.page, 100000),
    binding: text(row.binding, 60),
    summary: text(row.summary, 6000),
    cover_source: coverAddress(row.pic),
  }
}

async function latest(db, key) {
  return checked(await db.from(ledger).select('status,result,cached_until,attempted_at')
    .eq('source', source).eq('lookup_key', key).order('attempted_at', { ascending: false }).limit(1).maybeSingle())
}

function freshResult(row) {
  return row?.cached_until > new Date().toISOString() && Array.isArray(row.result) ? row.result : null
}

async function lookupCache(db, query) {
  const row = await latest(db, lookupKey(query).key)
  const candidates = freshResult(row)
  if (candidates) return { candidates }
  if (!row || row.status === 'pending') return pending
  if (row.status === 'quota') throw quotaError()
  throw sourceError()
}

async function getArtwork(db, isbn) {
  if (!validIsbn(isbn)) return null
  const candidates = freshResult(await latest(db, 'isbn:' + isbn))
  return coverAddress(candidates?.[0]?.cover_source)
}

async function supplement(db, input) {
  const isbn = isbnFrom(input?.isbn)
  const title = text(input?.title, 300)
  if (!isbn || !title) throw apiError(400, '提交图书补录需要有效 ISBN 和书名。')
  checked(await db.from('book_meta').upsert({
    isbn, title, author: text(input.author, 300), translator: text(input.translator, 160),
    subtitle: text(input.subtitle, 300), publisher: text(input.publisher, 160),
    published_date: text(input.published_date, 40), pages: positive(input.pages, 100000),
    binding: text(input.binding, 60), summary: text(input.summary, 6000),
    source: 'manual', origin: 'manual',
    expires_at: new Date(Date.now() + 365 * 86_400_000).toISOString(),
  }, { onConflict: 'isbn', ignoreDuplicates: true }))
}

async function loadBook(db, query, returnTitleFirst = false) {
  const { isbn, key } = lookupKey(query)
  const appKey = env('JISU_BOOK_APP_KEY')
  const configuredCap = Number(env('JISU_BOOK_TRIAL_LIMIT'))
  const limit = env('JISU_BOOK_TRIAL_UNTIL') > new Date().toISOString() && appKey &&
    Number.isSafeInteger(configuredCap) && configuredCap > 0 ? configuredCap : 0
  const reservation = checked(await db.rpc('reserve_jisu_book_lookup', { p_key: key, p_trial_limit: limit }))
  if (reservation.status === 'cached') return { candidates: reservation.candidates }
  if (reservation.status === 'busy') return pending
  if (reservation.status === 'quota') throw quotaError()
  if (reservation.status !== 'reserved') throw sourceError()

  let status = 'unknown'
  let candidates = null
  try {
    const endpoint = isbn ? 'query' : 'search'
    const body = new URLSearchParams(isbn ? { appkey: appKey, isbn } : { appkey: appKey, keyword: query, pagenum: '1' })
    const result = await jsonFetch('https://api.jisuapi.com/isbn/' + endpoint, Date.now() + 7500, { method: 'POST', body })
    const code = Number(result.status)
    if (code === 104) throw quotaError()
    if (code !== 0 && code !== 205) throw sourceError()
    const rows = code === 205 ? [] : isbn ? [result.result] : result.result?.list
    if (!Array.isArray(rows)) throw sourceError()
    const seen = new Set()
    candidates = rows.filter(Boolean).map(row => mapBook(row, Boolean(isbn)))
      .filter(item => {
        if (!item.isbn || !item.title || (isbn && item.isbn !== isbn) || seen.has(item.isbn)) return false
        seen.add(item.isbn)
        return true
      }).slice(0, 5)
    status = 'free'
    return { candidates }
  } catch (error) {
    if (error.status === 429) status = 'quota'
    throw error
  } finally {
    const cachedMinutes = candidates?.length ? (isbn ? 60 : titleCacheMinutes) : 15
    const save = Promise.resolve(db.from(ledger).update({
      status, result: candidates, completed_at: new Date().toISOString(),
      billed_units: status === 'free' ? 1 : null,
      cached_until: candidates ? new Date(Date.now() + cachedMinutes * 60_000).toISOString() : null,
    }).eq('id', reservation.id)).then(checked)
    if (returnTitleFirst && candidates && typeof EdgeRuntime !== 'undefined') {
      EdgeRuntime.waitUntil(save.catch(() => console.error('Could not store book title results.')))
    } else {
      await save
    }
  }
}

declare const EdgeRuntime: { waitUntil(task: Promise<void>): void }

async function respondByDeadline(task, deadline) {
  if (typeof EdgeRuntime === 'undefined') return task
  EdgeRuntime.waitUntil(task.then(() => {}, () => {}))
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      task,
      new Promise(resolve => { timer = setTimeout(() => resolve(pending), Math.max(0, deadline - Date.now())) }),
    ])
  } finally {
    clearTimeout(timer)
  }
}

function lookup(db, query, deadline) {
  return respondByDeadline(loadBook(db, query), deadline)
}

function lookupTitle(db, query, deadline) {
  if (lookupKey(query).isbn) throw apiError(400, '请使用 ISBN 查询。')
  return respondByDeadline(loadBook(db, query, true), deadline)
}

serveMetadata({ table: ledger, key: 'isbn', artwork: 'result', lookup, supplement, lookupCache, getArtwork, lookupTitle })
