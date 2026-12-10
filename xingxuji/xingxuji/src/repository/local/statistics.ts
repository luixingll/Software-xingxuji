import { PAGE_SIZE } from '../../lib/paging.js'
import { localDate, monthStart, parseDate, shiftDays, weekStart } from '../../lib/dates.js'
import { entryKinds, entryTables, type StoredRow } from '../types'
import { openArchiveDb } from './db'
import { activeArchiveId } from './index'
import { toEntity } from './model'
import { wishCategories, wishGroups } from '../../lib/wishlist.js'
import { shanghaiClock } from '../../lib/habits.js'

const visible = 'profile_id=? AND deleted_at IS NULL AND is_archived=0'
const size = PAGE_SIZE
const stateFor = {book:"case json_extract(data,'$.status') when 'finished' then 'finished' when 'paused' then 'onhold' when 'onhold' then 'onhold' else 'reading' end",
  movie:"case when json_extract(data,'$.status') in ('wishlist','watching') then 'wishlist' else 'watched' end",
  trip:"case when json_extract(data,'$.status')='planned' then 'planned' else 'visited' end"}

export async function sqliteRecordModuleOverview(kind, filters, monthly, archived) {
  const table=entryTables[kind]
  if (!Object.hasOwn(stateFor,kind) && kind!=='exercise') throw new Error('未知记录模块。')
  const db=await openArchiveDb()
  const { rules, params } = entryFilter({...filters,archived},[kind])
  const predicate=rules.join(' AND ')
  if (kind!=='exercise') {
    const states=await db.select(`SELECT ${stateFor[kind]} AS state,count(*) AS count FROM ${table} WHERE ${predicate} GROUP BY state`,params)
    return {counts:Object.fromEntries(states.map(row=>[row.state,row.count]))}
  }
  const [[totals], buckets]=await Promise.all([
    db.select(`SELECT count(*) AS count,coalesce(sum(duration_sec),0) AS durationSec,
      round(coalesce(sum(distance),0),2) AS distance,coalesce(sum(calories),0) AS calories FROM sport_record WHERE ${predicate}`,params),
    db.select(`SELECT substr(record_date,1,${monthly?7:10}) AS label,sum(duration_sec) AS seconds FROM sport_record
      WHERE ${predicate} GROUP BY label ORDER BY label`,params),
  ])
  return {...totals,buckets}
}
const total = (name: string, filter: string) => `coalesce(sum(case when ${filter} then duration_sec else 0 end),0) as ${name}`
const dayList = (day: string, length: number, points: Map<string, number>) => Array.from({ length }, (_, index) => {
  const date = localDate(shiftDays(parseDate(day), index))
  return { date, durationSec: points.get(date) ?? 0 }
})
export async function sqliteFocusStatistics() {
  const db = await openArchiveDb()
  const profile = activeArchiveId.value
  const today = localDate()
  const current = parseDate(today)
  const week = localDate(weekStart(current))
  const month = localDate(monthStart(current))
  const weekTrend = localDate(shiftDays(current, -6))
  const periodFilter = { today: 'record_date=b.today', week: 'record_date BETWEEN b.week AND b.today',
    month: 'record_date BETWEEN b.month AND b.today', all: '1=1' }
  const aliases = Object.entries(periodFilter).flatMap(([name, filter]) =>
    [total(name + '_all', filter), total(name + '_up', `(${filter}) and mode='countup'`),
      total(name + '_down', `(${filter}) and mode is not 'countup'`)])
  const [[counts], group] = await Promise.all([
    db.select<Record<string, number>>(`WITH b(today,week,month) AS (VALUES (?,?,?)) SELECT ${aliases.join(',')},
      COUNT(CASE WHEN planned_sec>0 THEN 1 END) planned,
      COUNT(CASE WHEN planned_sec>0 AND is_completed=1 THEN 1 END) completed FROM study_record,b WHERE ${visible}`,
    [today, week, month, profile]),
    db.select<{ date: string, total: number }>(`SELECT record_date AS date,sum(duration_sec) AS total FROM study_record
      WHERE ${visible} AND record_date BETWEEN ? AND ? GROUP BY record_date`, [profile, [weekTrend, month].sort()[0], today]),
  ])
  const points = new Map(group.map(row => [row.date, row.total]))
  return {
    today,
    periods: Object.fromEntries(Object.keys(periodFilter).map(key => [key, {
      totalSec: counts[key + '_all'], countupSec: counts[key + '_up'], countdownSec: counts[key + '_down'],
    }])),
    pomodoro: { planned: counts.planned, completed: counts.completed, rate: counts.planned ? counts.completed / counts.planned : 0 },
    weekTrend: dayList(weekTrend, 7, points),
    monthTrend: dayList(month, current.getUTCDate(), points),
  }
}

function dashboardDay(profile: string, today: string) {
  const tables = Object.entries(entryKinds).filter(([table]) => table !== 'contacts')
  const daily = (table, kind) => `SELECT uuid AS id,'${kind}' AS kind,${table === 'habit_checkins' ?
    "coalesce(json_extract(data,'$.title'),'习惯打卡')" : 'title'} AS title,created_at,record_date,data FROM ${table}
    WHERE ${visible} AND record_date=?`
  const activity = `WITH day AS (${tables.map(([table, kind]) => daily(table, kind)).join(' UNION ALL ')} UNION ALL
      SELECT uuid,'diary','写了一篇日记',created_at,record_date,'{}' FROM diary_entry
      WHERE ${visible} AND is_private=0 AND record_date=? )`
  const bindings = [...tables, null].flatMap(() => [profile, today])
  return {activity, bindings}
}

export async function sqliteDashboardActivity(page = 1) {
  const {activity, bindings} = dashboardDay(activeArchiveId.value, localDate())
  const db = await openArchiveDb()
  return db.select(activity + `SELECT id,kind,title,created_at,json_extract(data,'$.status') AS status,
    json_extract(data,'$.duration_sec') AS duration_sec FROM day ORDER BY created_at DESC,id DESC LIMIT ? OFFSET ?`,
    [...bindings, size, (page - 1) * size])
}

export async function sqliteDashboardSummary(page = 1) {
  const today = localDate()
  const profile = activeArchiveId.value
  const {activity, bindings} = dashboardDay(profile, today)
  const db = await openArchiveDb()
  const [focus, [counts], rows, [checks]] = await Promise.all([
    sqliteFocusStatistics(),
    db.select<{ total: number, life: number }>(activity + "SELECT count(*) AS total,count(CASE WHEN kind IN ('book','exercise','movie','trip','social','essay') THEN 1 END) AS life FROM day", bindings),
    db.select(activity + 'SELECT * FROM day ORDER BY created_at DESC,id DESC LIMIT ? OFFSET ?', [...bindings, size, (Math.max(1, page) - 1)*size]),
    db.select<{ count: number }>(`SELECT count(*) AS count FROM habit_checkins WHERE ${visible} AND record_date=?`, [profile, today]),
  ])
  return { focus, recent: rows.map(({ data, ...row }) => ({ ...JSON.parse(String(data)), ...row, created_record_date: today })),
    recentTotal: counts.total, newRecords: counts.life, checkinCount: checks.count }
}

export async function sqliteBookStatistics() {
  const [row] = await (await openArchiveDb()).select(`SELECT count(*) AS finishedCount FROM book_record WHERE ${visible} AND status='finished'`, [activeArchiveId.value])
  return row
}

export async function sqliteExerciseStatistics(month: string) {
  const first = month.slice(0,7) + '-01'
  const date = parseDate(first)
  const last = new Date(Date.UTC(date.getUTCFullYear(),date.getUTCMonth()+1,0,12)).getUTCDate()
  const query = await (await openArchiveDb()).select<{ week: number, count: number, seconds: number, distance: number }>(
    `SELECT (cast(substr(record_date,9,2) as integer)-1)/7 AS week,count(*) AS count,
       coalesce(sum(duration_sec),0) AS seconds,coalesce(sum(distance),0) AS distance
       FROM sport_record WHERE ${visible} AND record_date BETWEEN ? AND ? GROUP BY week`, [activeArchiveId.value, first, first.slice(0,8)+last])
  const result = query.reduce((sum, row) => ({ count: sum.count+row.count, durationSec: sum.durationSec+row.seconds, distance: sum.distance + row.distance }),
    { count: 0, durationSec: 0, distance: 0 })
  result.distance = Number(result.distance.toFixed(2))
  return { ...result, buckets: Array.from({ length: Math.ceil(last/7) }, (_, index) => ({
    from: localDate(shiftDays(date, index*7)), to: localDate(shiftDays(date, Math.min(index*7+6,last-1))),
    durationSec: query.find(row => row.week === index)?.seconds ?? 0,
  })) }
}

export async function sqliteTaskSummary(day: string) {
  const db = await openArchiveDb()
  const profile = activeArchiveId.value
  const [[tasks], [focus]] = await Promise.all([
    db.select<{ total: number, done: number }>(`SELECT count(*) AS total,count(CASE WHEN status='done' THEN 1 END) AS done
      FROM tasks WHERE ${visible} AND record_date=?`, [profile, day]),
    db.select<{ focus: number }>(`SELECT coalesce(sum(duration_sec),0) AS focus FROM study_record
      WHERE ${visible} AND record_date=?`, [profile, day]),
  ])
  return { ...tasks, ...focus }
}

function entryFilter(options, selected) {
  const params = [activeArchiveId.value, +options.archived]
  const rules = ['profile_id=?','deleted_at IS NULL','is_archived=?']
  if (options.dateFrom) { rules.push('record_date>=?'); params.push(options.dateFrom) }
  if (options.dateTo) { rules.push('record_date<=?'); params.push(options.dateTo) }
  if (options.status) {
    rules.push(`(${selected.length===1 && stateFor[selected[0]] ? stateFor[selected[0]] : "json_extract(data,'$.status')"})=?`)
    params.push(options.status)
  }
  if (options.categoryId) {rules.push("json_extract(data,'$.category_id')=?");params.push(options.categoryId)}
  return { rules, params }
}

export async function sqliteEntryPage(options, start, size) {
  const db = await openArchiveDb()
  const kinds = options.kind ? [].concat(options.kind) : Object.keys(entryTables)
  const selected = kinds.filter(kind => Object.hasOwn(entryTables, kind))
  if (!selected.length) return { data: [], count: 0 }
  const { rules, params } = entryFilter(options,selected)
  const term = options.search?.trim().toLowerCase()
  if (options.parentId) { rules.push('parent_uuid=?'); params.push(options.parentId) }
  if (term) { rules.push("instr(lower(coalesce(json_extract(data,'$.title'),'')||' '||coalesce(json_extract(data,'$.notes'),'')||' '||coalesce(json_extract(data,'$.payload'),'')),?)>0"); params.push(term) }
  const columns = 'uuid,profile_id,record_date,created_at,updated_at,deleted_at,is_archived,sync_state,recovered_at,parent_uuid,duration_sec,data'
  const sql = 'WITH rows AS (' + selected.map(kind =>
    `SELECT ${columns},'${entryTables[kind]}' AS table_name FROM ${entryTables[kind]} WHERE ${rules.join(' AND ')}`).join(' UNION ALL ') + ') '
  const binds = selected.flatMap(() => params)
  const sort = options.ascending ? 'ASC' : 'DESC'
  const [[{ count }], page] = await Promise.all([
    db.select<{ count: number }>(sql + 'SELECT count(*) AS count FROM rows', binds),
    db.select<StoredRow>(sql + `SELECT * FROM rows ORDER BY record_date ${sort} NULLS LAST,uuid ${sort} LIMIT ? OFFSET ?`, [...binds,size,start]),
  ])
  return { data: page.map(row => toEntity(row.table_name,row)), count }
}

export async function sqliteFocusGroups({ dateFrom, dateTo, search, archived, page, size }) {
  const db = await openArchiveDb()
  const filters = 'profile_id=? AND deleted_at IS NULL AND is_archived=? AND (? IS NULL OR record_date>=?) AND (? IS NULL OR record_date<=?)'
  const bindings = [activeArchiveId.value, +archived, dateFrom || null, dateFrom || null, dateTo || null, dateTo || null]
  const normalized = `WITH staged AS (
    SELECT trim(title) AS name,record_date,created_at,uuid,duration_sec,notes,
      (SELECT json_group_array(tag) FROM (SELECT DISTINCT trim(j.value) AS tag FROM json_each(s.data,'$.tags') j
        WHERE j.type='text' AND trim(j.value)<>'' ORDER BY tag)) AS tags,trim(coalesce(subject,'')) AS subject
    FROM study_record s WHERE ${filters}
  ), scoped AS (
    SELECT *,CASE WHEN tags='[]' AND subject<>'' THEN json_array(subject) ELSE tags END AS group_tags FROM staged
  ), grouped AS (
    SELECT name,group_tags,max(record_date) AS record_date,max(created_at) AS latest,sum(duration_sec) AS duration_sec
    FROM scoped GROUP BY name,group_tags
    HAVING max(instr(lower(name||' '||group_tags||' '||coalesce(notes,'')),?))>0 OR ?=''
  ) `
  const term = search.trim().toLowerCase()
  const args = [...bindings,term,term]
  const [[{ total }], rows] = await Promise.all([
    db.select<{ total: number }>(normalized + 'SELECT count(*) AS total FROM grouped',args),
    db.select(normalized + `SELECT g.*,
      (SELECT json_group_array(json_object('id',uuid,'record_date',record_date,'created_at',created_at,'notes',coalesce(notes,'')))
       FROM (SELECT * FROM scoped WHERE name=g.name AND group_tags=g.group_tags ORDER BY record_date,created_at,uuid)) AS sessions
      FROM grouped g ORDER BY record_date DESC,latest DESC,name,group_tags LIMIT ? OFFSET ?`, [...args,size,(page-1)*size]),
  ])
  return { total, rows: rows.map(row => ({ title: row.name, tags: JSON.parse(String(row.group_tags)), is_archived: archived,
    duration_sec: row.duration_sec, record_date: row.record_date, sessions: JSON.parse(String(row.sessions)) })) }
}

export async function sqliteDiaryOverview({ today, month, term, filter, page, archivePage, categoryId=null,dateFrom=null,dateTo=null }) {
  const db = await openArchiveDb()
  const profile = activeArchiveId.value
  const query = term.toLowerCase()
  const model = "profile_id=? AND deleted_at IS NULL"
  const predicate = `${model} AND is_archived=? AND record_date BETWEEN ? AND ? AND (? IS NULL OR json_extract(data,'$.category_id')=?) AND (
    ?='all' OR (?='photos' AND json_array_length(data,'$.images')>0) OR (?='tags' AND json_array_length(data,'$.tags')>0)
  ) AND (?='' OR instr(lower(coalesce(title,'')),?)>0 OR instr(lower(coalesce(content,'')),?)>0)`
  const selected = async (archived, index) => {
    const args = [profile,+archived,dateFrom||'0001-01-01',dateTo||'9999-12-31',categoryId,categoryId,filter,filter,filter,query,query,query]
    const [[{ total }], rows] = await Promise.all([
      db.select<{ total: number }>('SELECT count(*) AS total FROM diary_entry WHERE ' + predicate,args),
      index ? db.select<StoredRow>(`WITH chosen AS (
        SELECT uuid,is_archived,created_at,updated_at,record_date,recovered_at,
          json_remove(data,'$.content') AS data,coalesce(content,'') AS body,
          CASE WHEN ?='' THEN 1 ELSE max(instr(lower(coalesce(content,'')),?)-20,1) END AS start
        FROM diary_entry WHERE ${predicate} ORDER BY record_date DESC LIMIT ? OFFSET ?
      ) SELECT uuid,is_archived,created_at,updated_at,record_date,recovered_at,data,
        CASE WHEN start>1 THEN '…' ELSE '' END || substr(body,start,58) ||
        CASE WHEN length(body)>=start+58 THEN '…' ELSE '' END AS excerpt FROM chosen ORDER BY record_date DESC`,
      [query,query,...args,size,(index-1)*size]) : [],
    ])
    return { total, rows: rows.map(row => {
      return { ...toEntity('diary_entry',row), excerpt:row.excerpt }
    }) }
  }
  const [[stats], [date], dates, active, archived] = await Promise.all([
    db.select(`WITH RECURSIVE streak(day,n) AS (
      SELECT ?,0 UNION ALL SELECT date(day,'-1 day'),n+1 FROM streak
      WHERE EXISTS(SELECT 1 FROM diary_entry WHERE ${visible} AND record_date=streak.day)
    ) SELECT count(*) AS total,coalesce(sum(word_count),0) AS words,count(CASE WHEN substr(record_date,1,7)=? THEN 1 END) AS monthly,
      (SELECT max(n) FROM streak) AS streak FROM diary_entry WHERE ${visible}`, [today,profile,today.slice(0,7),profile]),
    db.select(`SELECT uuid AS id,word_count,is_archived FROM diary_entry WHERE ${model} AND record_date=?`, [profile,today]),
    db.select(`SELECT record_date FROM diary_entry WHERE ${visible} AND substr(record_date,1,7)=? ORDER BY record_date`, [profile,month.slice(0,7)]),
    selected(false,page), selected(true,archivePage),
  ])
  return { stats, today: date ? { ...date, is_archived: Boolean(date.is_archived) } : null,
    dates: dates.map(row => row.record_date), active, archived }
}

export async function sqliteWishOverview(today: string, category: string, pages: Record<string, number>, {categoryId=null,dateFrom=null,dateTo=null,archived=null,status=null}={}) {
  const db = await openArchiveDb()
  const profile = activeArchiveId.value
  const categories = Object.fromEntries(wishCategories.map(value => [value,0]))
  const groups = {}
  const scope = "profile_id=? AND deleted_at IS NULL"
  const statsQuery = `SELECT count(*) AS total,count(CASE WHEN status='fulfilled' THEN 1 END) AS fulfilled,
    count(CASE WHEN status='pending' AND coalesce(json_extract(data,'$.time_type'),'someday')='someday' AND is_archived=0 THEN 1 END) AS randomCount,
    min(CASE WHEN status='pending' AND coalesce(json_extract(data,'$.time_type'),'someday')='someday' AND is_archived=0 THEN uuid END) AS candidate
    FROM wishlist WHERE ${scope}`
  const cte = `WITH wishes AS (SELECT *,CASE WHEN is_archived=1 THEN 'archived' WHEN status='fulfilled' THEN 'fulfilled'
    WHEN target_month IS NULL THEN 'someday' WHEN coalesce(json_extract(data,'$.local_details.targetDay'),target_month||'-31')<? THEN 'past' ELSE 'upcoming' END AS grp
    FROM wishlist WHERE ${scope} AND (?='' OR category=?) AND (? IS NULL OR json_extract(data,'$.category_id')=?) AND (? IS NULL OR is_archived=?) AND (? IS NULL OR status=?) AND substr(created_at,1,10) BETWEEN ? AND ?) `
  const args = [today,profile,category,category,categoryId,categoryId,archived==null?null:Number(archived),Number(archived),status,status,dateFrom||'0001-01-01',dateTo||'9999-12-31']
  const [[totals], counts, grouped] = await Promise.all([
    db.select(statsQuery,[profile]),
    db.select(`SELECT category,count(*) AS total FROM wishlist WHERE ${scope} GROUP BY category`,[profile]),
    db.select(cte + 'SELECT grp,count(*) AS total FROM wishes GROUP BY grp',args),
  ])
  for (const row of counts) categories[row.category] = row.total
  for (const { grp, total } of grouped) {
    if (typeof grp !== 'string' || !Object.hasOwn(wishGroups,grp)) continue
    const page = +pages[grp] || 0
    const order = grp==='upcoming' ? 'target_month ASC,' : grp==='past' ? 'target_month DESC,' : grp==='fulfilled' ? 'fulfilled_at DESC,' : ''
    const rows = page ? await db.select<StoredRow>(cte + `SELECT w.*,
      (SELECT content FROM wishlist_logs l WHERE l.parent_uuid=w.uuid AND l.profile_id=w.profile_id AND l.deleted_at IS NULL
        AND l.content<>'' ORDER BY l.created_at DESC,l.uuid DESC LIMIT 1) AS latest_content,
      (SELECT json_extract(data,'$.image_urls') FROM wishlist_logs l WHERE l.parent_uuid=w.uuid AND l.profile_id=w.profile_id AND l.deleted_at IS NULL
        AND json_array_length(data,'$.image_urls')>0 ORDER BY l.created_at DESC,l.uuid DESC LIMIT 1) AS latest_photos
      FROM wishes w WHERE grp=? ORDER BY ${order}created_at DESC,uuid DESC LIMIT ? OFFSET ?`,[...args,grp,size,(page-1)*size]) : []
    groups[grp] = { total,rows: rows.map(row => ({ ...toEntity('wishlist',row),latestContent: row.latest_content ?? undefined,
      latestPhotos: JSON.parse(row.latest_photos ?? '[]') })) }
  }
  return { groups, stats: { total:totals.total,fulfilled:totals.fulfilled,categories,
    randomCount:totals.randomCount,onlyRandomId:totals.randomCount===1?totals.candidate:null } }
}

export async function sqliteHabitStats(month: string, day: string, ids: string[]) {
  const db = await openArchiveDb()
  const profile = activeArchiveId.value
  const today = localDate()
  const first = month.slice(0,7)+'-01'
  const sql = `WITH RECURSIVE
    scope(profile,today,month,selected) AS (VALUES (?,?,?,?)),
    days(d) AS (SELECT month FROM scope UNION ALL SELECT date(d,'+1 day') FROM days WHERE date(d,'+1 day') <
      (SELECT date(month,'+1 month') FROM scope)),
    habits AS (SELECT * FROM habit WHERE ${visible} AND uuid IN (${ids.map(() => '?').join(',')})),
    checks AS (SELECT hc.* FROM habit_checkins hc WHERE profile_id=(SELECT profile FROM scope) AND deleted_at IS NULL
      AND is_archived=0 AND parent_uuid IN (SELECT uuid FROM habits)),
    periods AS (SELECT h.uuid, count(*) AS span,coalesce(h.frequency,7) AS frequency FROM habits h JOIN days ON days.d>=h.record_date
      GROUP BY h.uuid,date(days.d,'-'||((strftime('%w',days.d)+6)%7)||' days')),
    goals AS (SELECT uuid,sum((span*frequency+6)/7) AS goal FROM periods GROUP BY uuid),
    runs AS (SELECT parent_uuid,record_date, date(record_date,'-'||
      row_number() over(partition by parent_uuid order by record_date)||' days') AS grp FROM checks WHERE record_date<=(SELECT today FROM scope)),
    streaks AS (SELECT parent_uuid,count(*) AS run,max(record_date) AS last FROM runs GROUP BY parent_uuid,grp)
    SELECT h.uuid,coalesce(h.frequency,7) AS frequency,coalesce((SELECT goal FROM goals WHERE uuid=h.uuid),0) AS goal,
      (SELECT count(*) FROM checks WHERE parent_uuid=h.uuid) AS total,
      (SELECT count(*) FROM checks WHERE parent_uuid=h.uuid AND is_on_time=1) AS ontime,
      (SELECT count(*) FROM checks WHERE parent_uuid=h.uuid AND is_on_time=0) AS late,
      (SELECT count(*) FROM checks WHERE parent_uuid=h.uuid AND substr(record_date,1,7)=substr((SELECT month FROM scope),1,7)) AS monthly,
      (SELECT count(*) FROM checks WHERE parent_uuid=h.uuid AND is_on_time=1 AND substr(record_date,1,7)=substr((SELECT month FROM scope),1,7)) AS monthly_on,
      (SELECT count(*) FROM checks WHERE parent_uuid=h.uuid AND is_on_time=0 AND substr(record_date,1,7)=substr((SELECT month FROM scope),1,7)) AS monthly_late,
      coalesce((SELECT run FROM streaks WHERE parent_uuid=h.uuid AND last >= (SELECT date(today,'-1 day') FROM scope) ORDER BY last DESC LIMIT 1),0) AS streak,
      coalesce((SELECT max(run) FROM streaks WHERE parent_uuid=h.uuid),0) AS longest,
      (SELECT data FROM checks WHERE parent_uuid=h.uuid AND record_date=(SELECT selected FROM scope)) AS checkin,
      (SELECT json_group_array(record_date) FROM checks WHERE parent_uuid=h.uuid AND record_date IN (SELECT d FROM days)) AS month_dates,
      (SELECT month FROM scope) AS month FROM habits h`
  const rows = await db.select<Record<string, any>>(sql,[profile,today,first,day,profile,...ids])
  return Object.fromEntries(rows.map(row => {
    const check = row.checkin ? JSON.parse(row.checkin) : null
    return [row.uuid,{frequency:row.frequency,month:row.month,monthDates:JSON.parse(row.month_dates),progress:{completed:row.monthly,goal:row.goal,days:row.monthly,expected:row.goal,
      ontimeDays:row.monthly_on,lateDays:row.monthly_late,percent:row.goal?Math.round(row.monthly*100/row.goal):0},
      streak:row.streak,longestStreak:row.longest,onTimeRate:row.total?Math.round(row.ontime*100/row.total):0,
      punctuality:{onTime:row.ontime,late:row.late,total:row.total},checkinId:check?.id ?? null,
      checkin:check ? Object.fromEntries(['id','notes','check_time','is_on_time','status','check_window_start','check_window_end']
        .map(key => [key,check[key] ?? null])) : null }]
  }))
}

export async function sqliteTaskPage(group: string, date: string, page: number) {
  const filters = { day: 'record_date=?', today: "status='pending' AND record_date=?",
    overdue: "status='pending' AND record_date<?", future: "status='pending' AND (record_date>? OR record_date IS NULL)", archived: '1=1' }
  if (!Object.hasOwn(filters,group)) return { total:0, rows:[] }
  const db = await openArchiveDb()
  const profile = activeArchiveId.value
  const predicate = `profile_id=? AND deleted_at IS NULL AND is_archived=? AND ${filters[group]}`
  const params = group==='archived' ? [profile,1] : [profile,0,date]
  const priority = group==='day' ? '' : ",case json_extract(t.data,'$.priority') when 'high' then 0 when 'low' then 2 else 1 end"
  const [[count], rows] = await Promise.all([
    db.select<{ count:number }>(`SELECT count(*) AS count FROM tasks WHERE ${predicate}`,params),
    db.select<StoredRow>(`SELECT t.*,coalesce((SELECT sum(s.duration_sec) FROM study_record s WHERE s.task_id=t.uuid AND
      s.profile_id=t.profile_id AND s.deleted_at IS NULL AND s.is_archived=0),0) AS focus
      FROM tasks t WHERE ${predicate} ORDER BY record_date NULLS LAST,status='done'${priority},created_at,uuid LIMIT ? OFFSET ?`,
    [...params,size,(page-1)*size]),
  ])
  return { total:count.count,rows:rows.map(row=>({ ...toEntity('tasks',row),focus_sec:row.focus })) }
}

export async function sqliteTaskMarks(from:string,to:string) {
  return (await openArchiveDb()).select(`SELECT record_date AS date,count(*) AS total,
    count(CASE WHEN status='pending' THEN 1 END) AS pending,count(CASE WHEN status='done' THEN 1 END) AS done
    FROM tasks WHERE ${visible} AND record_date BETWEEN ? AND ? GROUP BY record_date ORDER BY record_date`,
  [activeArchiveId.value,from,to])
}

export async function sqliteSocialTypeCounts({ person,archived,dateFrom,dateTo }) {
  return (await openArchiveDb()).select<{type:string,count:number}>(`SELECT type,count(*) AS count
    FROM social_record s WHERE profile_id=? AND is_archived=? AND deleted_at IS NULL AND record_date BETWEEN ? AND ?
    AND (?='' OR EXISTS(SELECT 1 FROM json_each(s.people) WHERE value=?)) GROUP BY type`,
  [activeArchiveId.value,+archived,dateFrom??'0001-01-01',dateTo??'9999-12-31',person,person])
}

export async function sqliteSocialOverview({ date,type,person,archived,monthOnly,dateFrom,dateTo,page,categoryId=null }) {
  const db = await openArchiveDb()
  const cte = `WITH people_scope AS (SELECT * FROM social_record s WHERE profile_id=? AND is_archived=? AND deleted_at IS NULL
    AND (?='' OR EXISTS(SELECT 1 FROM json_each(s.people) WHERE value=?))),
    filtered AS (SELECT * FROM people_scope WHERE (?='' OR type=?)),
    monthly AS (SELECT * FROM filtered WHERE substr(record_date,1,7)=?),
    yearly AS (SELECT * FROM filtered WHERE substr(record_date,1,4)=?),
    meetings AS (SELECT * FROM people_scope WHERE ?<>'' AND type IN ('meal','meet') AND substr(record_date,1,4)=?) `
  const binds = [activeArchiveId.value,+archived,person,person,type,type,date.slice(0,7),date.slice(0,4),person,date.slice(0,4)]
  const listing = (monthOnly ? 'monthly' : 'filtered')  + " WHERE record_date BETWEEN ? AND ? AND (? IS NULL OR json_extract(data,'$.category_id')=?)"
  const listingBinds = [...binds,dateFrom??'0001-01-01',dateTo??'9999-12-31',categoryId,categoryId]
  const [[stats], topPeople, rows] = await Promise.all([
    db.select(cte + `SELECT (SELECT count(*) FROM ${listing}) AS total,(SELECT count(*) FROM monthly) AS monthlyCount,
      (SELECT round(sum(cost),2) FROM monthly) AS monthlyCost,(SELECT round(sum(cost),2) FROM yearly) AS yearlyCost,
      (SELECT count(*) FROM meetings) AS meetingCount,(SELECT max(record_date) FROM meetings) AS lastMeeting`,listingBinds),
    db.select(cte + "SELECT person.value AS name,count(*) AS count FROM yearly,json_each(yearly.people) person GROUP BY person.value ORDER BY count DESC,name LIMIT 3",binds),
    db.select<StoredRow>(cte + `SELECT * FROM ${listing} ORDER BY record_date DESC,created_at DESC,uuid DESC LIMIT ? OFFSET ?`,[...listingBinds,size,(page-1)*size]),
  ])
  return { ...stats,topPeople,rows:rows.map(row=>toEntity('social_record',row)) }
}

const calendarTables = ['study_record','habit','habit_checkins','book_record','sport_record','movie_record','travel_record','social_record','essay_record']
function calendarSql(directOnly: boolean) {
  const tables = directOnly ? calendarTables.filter(table => !['study_record','habit'].includes(table)) : calendarTables
  const columns = 'uuid,is_archived,record_date,created_at,updated_at,recovered_at,data'
  const points = tables.map(table => `SELECT ${columns},'${table}' AS module,'${entryKinds[table]}' AS kind,record_date AS day FROM ${table}
    WHERE ${visible} AND record_date BETWEEN ? AND ?`)
  if (!directOnly) for (const [table, field, kind] of [['events','solar_date','countdown'],['book_record','end_date','bookFinished'],['travel_record','end_date','tripEnded']]) {
    points.push(`SELECT ${columns},'${table}' AS module,'${kind}' AS kind,${field} AS day FROM ${table} WHERE ${visible}
      AND ${field} BETWEEN ? AND ?${table==='events'?'':` AND ${field}<>record_date`}`)
  }
  return { sql: 'WITH points AS ('+points.join(' UNION ALL ')+') ', count:points.length }
}

export async function sqliteCalendarStatistics(from:string,to:string) {
  const db = await openArchiveDb()
  const profile = activeArchiveId.value
  const day = localDate()
  const { sql,count } = calendarSql(false)
  const ranges = Array.from({length:count},()=>[profile,from,to]).flat()
  const rows = await db.select<Record<string, any>>(sql + `SELECT day AS date,count(*) AS total,
    count(CASE WHEN kind='checkin' AND json_extract(data,'$.status')='on_time' THEN 1 END) AS on_time,
    count(CASE WHEN kind='checkin' AND json_extract(data,'$.status')='late' THEN 1 END) AS late,
    count(CASE WHEN kind='checkin' AND coalesce(json_extract(data,'$.status'),'') NOT IN ('on_time','late') THEN 1 END) AS ordinary
    FROM points GROUP BY day ORDER BY day`,ranges)
  const mapped = rows.map(row=>({date:row.date,count:row.total,checkins:{ onTime:row.on_time,late:row.late,ordinary:row.ordinary,missed:0 }}))
  if (day >= from && day <= to) {
    const [{ missed }] = await db.select<{missed:number}>(`SELECT count(*) AS missed FROM habit h WHERE ${visible}
      AND h.record_date<=? AND check_window_end IS NOT NULL AND julianday('2000-01-01T'||check_window_end) < julianday('2000-01-01T'||?)
      AND NOT EXISTS(SELECT 1 FROM habit_checkins c WHERE c.profile_id=h.profile_id AND c.deleted_at IS NULL AND c.parent_uuid=h.uuid AND c.record_date=?)`,
    [profile,day,shanghaiClock(),day])
    if (missed) {
      let current = mapped.find(item=>item.date===day)
      if (!current) {
        current={date:day,count:0,checkins:{onTime:0,late:0,ordinary:0,missed:0}}
        mapped.push(current)
        mapped.sort((a,b)=>a.date.localeCompare(b.date))
      }
      current.checkins.missed=missed
    }
  }
  return mapped
}

export async function sqliteCalendarDay(date:string,page:number,directOnly=false,kinds:string[]|null=null) {
  const db = await openArchiveDb()
  const { sql,count } = calendarSql(directOnly)
  const params = Array.from({length:count},()=>[activeArchiveId.value,date,date]).flat()
  const order = directOnly ? "kind<>'checkin',created_at,uuid" : 'created_at DESC,uuid DESC'
  const filter = kinds?.length ? ' WHERE kind IN (' + kinds.map(() => '?').join(',') + ')' : ''
  const bindings = [...params,...(kinds?.length ? kinds : [])]
  const [[{total}], rows] = await Promise.all([
    db.select<{total:number}>(sql+'SELECT count(*) AS total FROM points'+filter,bindings),
    db.select<StoredRow>(sql+`SELECT uuid,record_date,created_at,updated_at,is_archived,recovered_at,data,kind,day,module FROM points${filter} ORDER BY ${order} LIMIT ? OFFSET ?`,[...bindings,size,(page-1)*size]),
  ])
  return {total,rows:rows.map(row=>({
    ...toEntity(row.module,row),...(directOnly?{}:{calendarDate:row.day,calendarKind:row.kind}),
  }))}
}
