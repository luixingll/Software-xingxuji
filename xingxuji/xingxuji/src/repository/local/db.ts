import { appStore } from '../../stores/appStore.js'
import schema from './migrations/001_archive.sql?raw'
import wanxiangSchema from './migrations/002_wanxiang.sql?raw'
import essaySchema from './migrations/003_essay.sql?raw'
import performanceSchema from './migrations/004_performance.sql?raw'
import categorySchema from './migrations/005_categories.sql?raw'
import movieStatusMigration from './migrations/006_movie_status.sql?raw'
import metadataCacheMigration from './migrations/007_media_metadata.sql?raw'
import { archiveFiles, lockBrowserArchive } from './platformFiles'
export async function memoryDatabase(bytes?: Uint8Array) {
  return (await import('./sqliteMemory')).memoryDatabase(bytes)
}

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

async function portableDb(): Promise<Backend> {
  const files = await archiveFiles()
  const { default: SQLiteWorker } = await import('./sqlite.worker.ts?worker&inline')
  const worker = new SQLiteWorker()
  let serial = 0
  let failure: Error | undefined
  const jobs = new Map<number,{ resolve: (value: any) => void, reject: (error: Error) => void }>()
  worker.onmessage = ({ data: { id, value, error } }) => {
    const job = jobs.get(id)
    jobs.delete(id)
    if (error) job?.reject(new Error(error))
    else job?.resolve(value)
  }
  worker.onerror = () => {
    failure = new Error('本地数据库后台进程已停止，请重新打开星序集。')
    for (const job of jobs.values()) job.reject(failure)
    jobs.clear()
    worker.terminate()
  }
  function request<T = void>(operation: string, ...args: unknown[]) {
    if (failure) return Promise.reject<T>(failure)
    return new Promise<T>((resolve, reject) => {
      const id = ++serial
      worker.postMessage({ id, operation, args })
      jobs.set(id,{ resolve,reject })
    })
  }
  const versionKey = 'xingxuji:local-sqlite-revision'
  let currentVersion: string | null = null
  const readVersion = () => { try { return localStorage.getItem(versionKey) } catch { return null } }
  async function refresh() {
    const revision = readVersion()
    if (revision && currentVersion === revision) return
    const known = await files.read(filename)
    await request('open', known, schema)
    currentVersion = revision
    if (!known) await flush()
  }
  async function flush() {
    await files.write(filename, await request<Blob>('export'))
    currentVersion = crypto.randomUUID()
    try { localStorage.setItem(versionKey,currentVersion) } catch {}
  }
  return {
    access: work => lockBrowserArchive(async () => { await refresh(); return work() }),
    select: (sql, params) => request('select', sql, params),
    execute: async (sql, params) => { await write([{ sql, params: params ?? [] }]) },
    batch: write,
    async vacuum(path) {
      await files.write(path, await request<Blob>('vacuum'))
    },
  }
  async function write(items) {
    await request('batch', items)
    try {
      await flush()
      await request('checkpoint')
    } catch (error) {
      await request('rollback').catch(() => {})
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
      for (const [key,migration] of [['wanxiang_fields',wanxiangSchema],['essay_table',essaySchema],['performance_indexes',performanceSchema],['category_catalog',categorySchema],['movie_status_cleanup',movieStatusMigration],['media_metadata_cache',metadataCacheMigration]]) {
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
