import { memoryDatabase } from './sqliteMemory'

let connection: Awaited<ReturnType<typeof memoryDatabase>>
let rollback: Uint8Array | undefined

self.onmessage = async ({ data: { id, operation, args } }) => {
  try {
    let value
    switch (operation) {
      case 'open': {
        const [snapshot, schema] = args
        const next = await memoryDatabase(snapshot ? new Uint8Array(await snapshot.arrayBuffer()) : undefined)
        try { if (!snapshot) next.db.run(schema) }
        catch (error) { next.db.close(); throw error }
        connection?.db.close()
        connection = next
        rollback = undefined
        break
      }
      case 'select': value = connection.select(args[0], args[1]); break
      case 'batch': {
        const { db } = connection
        rollback = db.export()
        try {
          db.run('BEGIN IMMEDIATE')
          for (const { sql, params } of args[0]) db.run(sql, params)
          db.run('COMMIT')
        } catch (error) {
          db.run('ROLLBACK')
          rollback = undefined
          throw error
        }
        break
      }
      case 'checkpoint': rollback = undefined; break
      case 'rollback': {
        if (rollback) {
          const next = await memoryDatabase(rollback)
          connection.db.close()
          connection = next
          rollback = undefined
        }
        break
      }
      case 'vacuum':
        connection.db.run('VACUUM')
        value = new Blob([connection.db.export()])
        break
      case 'export': value = new Blob([connection.db.export()]); break
      default: throw new Error('未知的档案数据库操作。')
    }
    self.postMessage({ id, value })
  } catch (error) {
    self.postMessage({ id, error: error instanceof Error ? error.message : String(error) })
  }
}
