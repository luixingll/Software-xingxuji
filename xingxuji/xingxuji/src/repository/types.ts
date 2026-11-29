export const entryTables = {
  focus: 'study_record', book: 'book_record', exercise: 'sport_record', movie: 'movie_record',
  trip: 'travel_record', social: 'social_record', essay: 'essay_record', habit: 'habit', checkin: 'habit_checkins',
  task: 'tasks', countdown: 'events', contact: 'contacts',
} as const
export const entryKinds = Object.fromEntries(Object.entries(entryTables).map(([kind, table]) => [table, kind]))
export const modules = [...Object.values(entryTables), 'diary_entry', 'wishlist', 'wishlist_logs', 'profiles', 'conflict_backup'] as const
export type ModuleName = typeof modules[number]
export const cloudModules = modules.filter(name => name !== 'conflict_backup')
export const commonColumns = 'uuid profile_id record_date created_at updated_at deleted_at is_archived sync_state base_version recovered_at parent_uuid duration_sec'.split(' ')
const columnLists = {
  study_record: 'kind title mode planned_sec is_completed end_reason task_id subject notes',
  book_record: 'title status author end_date translator publisher',
  sport_record: 'title distance calories',
  movie_record: 'title rating poster_url status actors',
  travel_record: 'title end_date status expenses packing_list',
  social_record: 'title type people cost contact_ids',
  essay_record: 'title content',
  contacts: 'name birthday relation nickname phone address',
  diary_entry: 'title content mood is_private word_count',
  habit: 'title frequency check_window_start check_window_end',
  habit_checkins: 'status check_time is_on_time',
  tasks: 'title subject status completed_at linked_study_id',
  events: 'title solar_date mode repeat_type',
  wishlist: 'title status category target_month fulfilled_at',
  wishlist_logs: 'kind content',
  profiles: 'label nickname theme is_active',
  conflict_backup: 'entity record_uuid source',
}
export const tableColumns = (table: ModuleName) => [...commonColumns, ...columnLists[table].split(' '), 'data']
export const isModule = (value: unknown): value is ModuleName => typeof value === 'string' && modules.includes(value as ModuleName)
export const uuidPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i
export type SyncState = 'local' | 'dirty' | 'synced'
export type Entity = Record<string, any>
export type StoredRow = Entity & {
  uuid: string, profile_id: string, record_date: string | null, created_at: string, updated_at: string,
  deleted_at: string | null, is_archived: number, sync_state: SyncState, recovered_at: string | null,
  parent_uuid: string | null, duration_sec: number, data: string,
  base_version: string | null,
}
export type StatRange = { from?: string, to?: string }
export type ListOptions = { offset?: number, limit?: number, archived?: boolean }
export type Change = { table: ModuleName, row: StoredRow }
export interface RecordRepository {
  listRecords(module: ModuleName, options?: ListOptions): Promise<Entity[]>
  getRecord(id: string): Promise<Entity | null>
  addRecord(module: ModuleName, data: Entity): Promise<Entity>
  updateRecord(id: string, patch: Entity): Promise<Entity>
  removeRecord(id: string): Promise<void>
  restoreRecord(id: string): Promise<void>
  statSummary(range?: StatRange): Promise<Entity>
}
