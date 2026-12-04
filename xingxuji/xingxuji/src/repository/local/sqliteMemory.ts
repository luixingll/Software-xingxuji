import loadSqlite from 'sql.js/dist/sql-wasm-inline.js'

let modulePromise

export async function memoryDatabase(bytes?: Uint8Array) {
  modulePromise ??= loadSqlite()
  const SQL = await modulePromise
  const db = new SQL.Database(bytes)
  function select<T extends Record<string, unknown>>(sql: string, params: (string | number | null)[] = []): T[] {
    const statement = db.prepare(sql, params)
    try {
      const rows: T[] = []
      while (statement.step()) rows.push(statement.getAsObject() as T)
      return rows
    } finally { statement.free() }
  }
  return { db, select }
}
