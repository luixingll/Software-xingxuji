import { appStore } from '../../stores/appStore.js'
import schema from './migrations/001_archive.sql?raw'
import wanxiangSchema from './migrations/002_wanxiang.sql?raw'
import essaySchema from './migrations/003_essay.sql?raw'
import { archiveFiles, lockBrowserArchive } from './platformFiles'

export const schemaVersion = 1
type Param = string | number | null
type Row = Record<string, unknown>
type Statement = { sql: string, params: Param[] }
type Queries = {
  execute(sql: string, params?: Param[]): Promise<void>
  select<T extends Row = Row>(sql: string, params?: Param[]): Promise<T[]>
}
export type ArchiveDb = Queries & {
  transaction<T>(fn: (connection: Queries) => Promise<T>): Promise<T>
  vacuum(path: string): Promise<void>
  attached(path: string, items: Statement[]): Promise<void>
}
type Backend = Queries & { batch(items: Statement[]): Promise<void>, vacuum(path: string): Promise<void>,
  attached?: (path: string, items: Statement[]) => Promise<void>, access?: <T>(work: () => Promise<T>) => Promise<T> }
const filename = 'xingxuji.db'
const quote = (value: string) => "'" + value.replaceAll("'", "''") + "'"
let implementation: Promise<ArchiveDb>
let sqlModule

export async function memoryDatabase(bytes?: Uint8Array) {
  sqlModule ??= import('sql.js/dist/sql-wasm-inline.js').then(({ default: load }) => load())
  const SQL = await sqlModule
  const db = new SQL.Database(bytes)
  const select = <T extends Row = Row>(sql: string, params: Param[] = []): T[] => {
    const stmt = db.prepare(sql, params)
    try {
      const rows = []
      while (stmt.step()) rows.push(stmt.getAsObject() as T)
      return rows
    } finally { stmt.free() }
  }
  return { db, select }
}

async function portableDb(): Promise<Backend> {
  const files = await archiveFiles()
  const versionKey = 'xingxuji:local-sqlite-revision'
  let currentVersion: string | null = null
  let sqlite: Awaited<ReturnType<typeof memoryDatabase>> | undefined
  const readVersion = () => { try { return localStorage.getItem(versionKey) } catch { return null } }
  async function refresh() {
    const revision = readVersion()
    if (sqlite && revision && currentVersion === revision) return
    const known = await files.read(filename)
    const next = await memoryDatabase(known ? new Uint8Array(await known.arrayBuffer()) : undefined)
    sqlite?.db.close()
    sqlite = next
    currentVersion = revision
    if (!known) {
      sqlite.db.run(schema)
      await flush()
    }
  }
  async function flush() {
    await files.write(filename, new Blob([sqlite!.db.export()]))
    currentVersion = crypto.randomUUID()
    try { localStorage.setItem(versionKey,currentVersion) } catch {}
  }
  return {
    access: work => lockBrowserArchive(async () => { await refresh(); return work() }),
    select: async (sql, params) => sqlite!.select(sql, params),
    execute: async (sql, params) => { await write([{ sql, params: params ?? [] }]) },
    batch: write,
    async vacuum(path) {
      sqlite!.db.run('PRAGMA wal_checkpoint(TRUNCATE)')
      sqlite!.db.run('VACUUM')
      await files.write(path, new Blob([sqlite!.db.export()]))
    },
  }
  async function write(items) {
    const db = sqlite!.db
    const before = db.export()
    db.run('BEGIN IMMEDIATE')
    try {
      for (const item of items) db.run(item.sql, item.params)
      db.run('COMMIT')
      await flush()
    } catch (error) {
      db.close()
      sqlite = await memoryDatabase(before)
      throw error
    }
  }
}

async function desktopDb(): Promise<Backend> {
  const { default: Database } = await import('@tauri-apps/plugin-sql')
  const { invoke } = await import('@tauri-apps/api/core')
  const db = await Database.load('sqlite:' + filename)
  const files = await archiveFiles()
  await db.select('PRAGMA journal_mode=WAL')
  return {
    select: (sql, params = []) => db.select(sql, params),
    async execute(sql, params = []) { await db.execute(sql, params) },
    batch: items => invoke('archive_write_batch', { items }),
    async attached(path, items) { await invoke('archive_write_batch', { items, attached: await files.uri(path) }) },
    async vacuum(path) {
      await files.write(path, new Blob())
      await files.remove(path)
      await invoke('archive_vacuum', { target: await files.uri(path) })
    },
  }
}

async function mobileDb(): Promise<Backend> {
  const { CapacitorSQLite, SQLiteConnection } = await import('@capacitor-community/sqlite')
  const connection = new SQLiteConnection(CapacitorSQLite)
  const name = 'xingxuji'
  const upgrade = schema.replace(/^--.*$/gm, '').split(';').map(sql => sql.trim()).filter(Boolean).map(sql => sql + ';')
  await connection.addUpgradeStatement(name, [{ toVersion: schemaVersion, statements: upgrade }])
  const db = await connection.createConnection(name, false, 'no-encryption', schemaVersion, false)
  await db.open()
  await db.query('PRAGMA journal_mode=WAL')
  const files = await archiveFiles()
  return {
    async select(sql, params = []) { return (await db.query(sql, params)).values ?? [] },
    async execute(sql, params = []) { await db.run(sql, params, false, 'no') },
    async batch(items) {
      await db.executeSet(items.map(({ sql, params }) => ({ statement: sql, values: params })), true, 'no')
    },
    async attached(path, items) {
      await db.execute('ATTACH DATABASE ' + quote(await files.uri(path)) + ' AS snap', false)
      try {
        await db.executeSet(items.map(({ sql, params }) => ({ statement: sql, values: params })), true, 'no')
      } finally { await db.execute('DETACH DATABASE snap', false).catch(() => {}) }
    },
    async vacuum(path) {
      await files.write(path, new Blob())
      await files.remove(path)
      await db.query('PRAGMA wal_checkpoint(TRUNCATE)')
      await db.execute('VACUUM INTO ' + quote(await files.uri(path)), false)
    },
  }
}

export function openArchiveDb(): Promise<ArchiveDb> {
  implementation ??= (async () => {
    const backend = appStore.platform.desktop ? await desktopDb()
      : appStore.platform.native ? await mobileDb()
        : await portableDb()
    const migrate = async () => {
      for (const [key,migration] of [['wanxiang_fields',wanxiangSchema],['essay_table',essaySchema]]) {
        const applied = await backend.select('SELECT value FROM archive_meta WHERE key=?',[key])
        if (!applied.length) await backend.batch(migration.split(';').map(sql=>sql.trim())
          .filter(Boolean).map(sql=>({sql:sql+';',params:[]})))
      }
    }
    await (backend.access ? backend.access(migrate) : migrate())
    let pending = Promise.resolve()
    function enqueue<T>(run: () => Promise<T>): Promise<T> {
      const next = pending.then(() => backend.access ? backend.access(run) : run())
      pending = next.then(() => {}, () => {})
      return next
    }
    return {
      execute: (sql, params) => enqueue(() => backend.execute(sql, params)),
      select: (sql, params) => enqueue(() => backend.select(sql, params)),
      vacuum: path => enqueue(() => backend.vacuum(path)),
      attached: (path, items) => enqueue(() => {
        if (!backend.attached) throw new Error('当前平台使用独立的快照连接。')
        return backend.attached(path, items)
      }),
      transaction: fn => enqueue(async () => {
        const items: Statement[] = []
        const result = await fn({
          execute: async (sql, params = []) => { items.push({ sql, params }) },
          select: (sql, params) => {
            if (items.length) throw new Error('批量事务中的读取必须先于写入。')
            return backend.select(sql, params)
          },
        })
        if (items.length) await backend.batch(items)
        return result
      }),
    }
  })()
  return implementation
}
