import { sha256 } from '@noble/hashes/sha2.js'
import { bytesToHex } from '@noble/hashes/utils.js'
import { memoryDatabase } from './sqliteMemory'
import { modules } from '../types'

self.onmessage = async ({ data: { operation, source } }) => {
  try {
    if (operation === 'hash') {
      const hash = sha256.create()
      const reader = source.getReader()
      try {
        for (;;) {
          const { done, value } = await reader.read()
          if (done) break
          hash.update(value)
        }
      } finally { reader.releaseLock() }
      self.postMessage({ value: bytesToHex(hash.digest()) })
      return
    }
    const { db, select } = await memoryDatabase(source)
    try {
      db.run('PRAGMA trusted_schema=OFF')
      const suspicious = select("SELECT name FROM sqlite_schema WHERE type IN ('trigger','view') OR (type='table' AND upper(sql) LIKE 'CREATE VIRTUAL%')")
      if (suspicious.length) throw new Error('备份数据库结构无效。')
      const result = select('PRAGMA integrity_check')
      if (result.length !== 1 || Object.values(result[0])[0] !== 'ok') throw new Error('数据库完整性检查失败。')
      const version = Number(select("SELECT value FROM archive_meta WHERE key='schema_version'")[0]?.value)
      const tables = new Set(select("SELECT name FROM sqlite_schema WHERE type='table'").map(row => row.name))
      const records = Object.fromEntries(modules.map(table => [table,
        table === 'essay_record' && !tables.has(table) ? [] : select(`SELECT * FROM "${table}"`)]))
      self.postMessage({ value: { version, records, categories:tables.has('categories') ? select('SELECT * FROM categories') : [],
        initializedCategories:select("SELECT key FROM archive_meta WHERE key LIKE 'category_defaults:%' AND value='1'").map(row=>row.key), photos:select('SELECT * FROM photo_files'), bindings:select('SELECT * FROM sync_binding') } })
    } finally { db.close() }
  } catch (error) {
    self.postMessage({ error: error instanceof Error ? error.message : String(error) })
  }
}
