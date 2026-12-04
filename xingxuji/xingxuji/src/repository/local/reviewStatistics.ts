import { moveMonth, totals } from '../../lib/review.js'
import { daysApart } from '../../components/habits/progress.js'
import { activeArchiveId } from './index'
import { openArchiveDb } from './db'

const scope = 'profile_id=(select profile from bounds) and deleted_at is null and is_archived=0'
const within = "record_date >= (select start from bounds) and record_date < (select finish from bounds)"
const ownerRows = table => `select * from ${table} where ${scope} and ${within}`
const byKind = [['book','book_record'],['exercise','sport_record'],['movie','movie_record'],
  ['trip','travel_record'],['social','social_record'],['focus','study_record'],['checkin','habit_checkins']]
const percent = (num, den) => `cast(round(100.0*(${num})/nullif((${den}),0)) as integer)`
const ctes = `WITH RECURSIVE bounds(profile,start,finish) AS (VALUES(?,?,?)),
  days(day) AS (SELECT start FROM bounds UNION ALL SELECT date(day,'+1 day') FROM days WHERE date(day,'+1 day') < (select finish from bounds)),
  focus AS (${ownerRows('study_record')}),
  diary AS (${ownerRows('diary_entry')}),
  book AS (${ownerRows('book_record')}),
  movie AS (${ownerRows('movie_record')}),
  sport AS (${ownerRows('sport_record')}),
  trips AS (${ownerRows('travel_record')}),
  social AS (${ownerRows('social_record')}),
  habits AS (SELECT * FROM habit WHERE ${scope} AND record_date < (select finish from bounds)),
  checks AS (SELECT * FROM habit_checkins WHERE ${scope} AND ${within} AND parent_uuid IN (SELECT uuid FROM habits)),
  wishes AS (SELECT *, record_date AS made_day,date(fulfilled_at,'+8 hours') AS done_day
    FROM wishlist WHERE ${scope}),
  scoped_wishes AS (SELECT *,
    made_day >= (select start from bounds) AND made_day < (select finish from bounds) AS made,
    coalesce(done_day >= (select start from bounds) AND done_day < (select finish from bounds),0) AS done FROM wishes),
  life_events AS (${byKind.map(([kind, table]) => `select '${kind}' AS kind,record_date,data FROM
    ${kind === 'focus' ? 'focus' : kind === 'checkin' ? 'checks' : '(' + ownerRows(table) + ')'}`).join(' UNION ALL ')}),
  activity AS (
    SELECT record_date AS day FROM life_events UNION ALL SELECT record_date FROM diary
    UNION ALL SELECT made_day FROM scoped_wishes WHERE made UNION ALL SELECT done_day FROM scoped_wishes WHERE done
  ),
  expectancy AS (
    SELECT uuid,sum((days_in_group*frequency+6)/7) AS goal FROM (
      SELECT habits.uuid, min(max(coalesce(habits.frequency,7),1),7) AS frequency,count(*) AS days_in_group
      FROM habits JOIN days ON days.day>=habits.record_date
      GROUP BY habits.uuid,substr(day,1,7),date(day,'-'||((strftime('%w',day)+6)%7)||' days')
    ) GROUP BY uuid
  ), habit_rates AS (
    SELECT h.uuid,h.title,${percent('count(c.uuid)','max(e.goal)')} AS rate
    FROM habits h LEFT JOIN expectancy e ON e.uuid=h.uuid LEFT JOIN checks c ON c.parent_uuid=h.uuid
    GROUP BY h.uuid,h.title
  ),
  checks_runs AS (
    SELECT parent_uuid,date(record_date,'-'||row_number() over(partition by parent_uuid order by record_date)||' days') AS grp FROM checks
  ),
  diary_runs AS (
    SELECT date(record_date,'-'||row_number() over(order by record_date)||' days') AS grp FROM diary
  ),
  cities AS (
    SELECT coalesce(nullif(trim(json_extract(data,'$.payload.city')),''),
      trim(CASE WHEN instr(title,'·')>0 THEN substr(title,1,instr(title,'·')-1) ELSE title END)) AS city
    FROM trips
  ),
  subjects AS (
    SELECT coalesce(nullif(trim(subject),''),json_extract(data,'$.tags[0]')) AS name,duration_sec FROM focus
  )
  `

export async function sqliteReview(start: string, annual: boolean) {
  const [current, previous] = await Promise.all([
    period(start, annual),
    period(moveMonth(start, annual ? -12 : -1), annual),
  ])
  return { current, previous: totals(previous) }
}

async function period(start, annual) {
  const end = moveMonth(start, annual ? 12 : 1)
  const db = await openArchiveDb()
  const args = [activeArchiveId.value, start, end]
  const groupKey = annual ? "cast(substr(record_date,6,2) as integer)-1" : "cast(substr(record_date,9,2) as integer)-1"
  const query = (sql, params = args) => db.select(ctes + sql, params)
  const [[header], [focus], [habit], [life], [diary], [wish], seriesRows, moodRows, wishRows, tags] = await Promise.all([
    query('SELECT count(*) AS activity,(SELECT day FROM activity GROUP BY day ORDER BY count(*) DESC, day LIMIT 1) AS activeDate FROM activity'),
    query(`SELECT count(*) AS count,coalesce(sum(duration_sec),0) AS sec,count(distinct record_date) AS days,
      cast(round(1.0*sum(duration_sec)/nullif(count(distinct record_date),0)) as integer) AS average,max(duration_sec) AS longest,
      ${percent('count(case when is_completed=1 and planned_sec>0 then 1 end)','count(case when planned_sec>0 then 1 end)')} AS rate,
      (SELECT name FROM subjects WHERE name IS NOT NULL GROUP BY name ORDER BY sum(duration_sec) DESC,name LIMIT 1) AS subject FROM focus`),
    query(`SELECT count(*) AS count,(SELECT cast(round(avg(coalesce(rate,0))) AS integer) FROM habit_rates) AS rate,
      ${percent('count(case when is_on_time=1 then 1 end)','count(*)')} AS onTime,
      (SELECT max(run) FROM (SELECT count(*) AS run FROM checks_runs GROUP BY parent_uuid,grp)) AS streak,
      (SELECT title FROM habit_rates ORDER BY coalesce(rate,0) DESC,title LIMIT 1) AS best,
      (SELECT title FROM habit_rates ORDER BY coalesce(rate,0),title LIMIT 1) AS least FROM checks`),
    query(`SELECT (SELECT count(*) FROM book) AS book,(SELECT count(*) FROM book WHERE status='finished') AS finishedBooks,
      (SELECT count(*) FROM sport) AS exercise,(SELECT coalesce(sum(duration_sec),0) FROM sport) AS exerciseSec,
      (SELECT count(*) FROM movie) AS movie,(SELECT round(avg(rating),1) FROM movie WHERE rating BETWEEN 1 AND 5) AS rating,
      (SELECT count(*) FROM trips) AS trip,(SELECT count(distinct city) FROM cities WHERE city<>'') AS cities,
      (SELECT count(*) FROM social) AS social,(SELECT round(sum(cost),2) FROM social) AS cost,
      (SELECT trim(j.value) FROM social,json_each(social.people) j WHERE trim(j.value)<>'' GROUP BY j.value ORDER BY count(*) DESC,j.value LIMIT 1) AS person,
      (SELECT title FROM book WHERE status='finished' GROUP BY title ORDER BY count(*) DESC,title LIMIT 1) AS topBook,
      (SELECT title FROM movie WHERE rating BETWEEN 1 AND 5 ORDER BY rating DESC,title LIMIT 1) AS topMovie,
      (SELECT city FROM cities WHERE city<>'' GROUP BY city ORDER BY count(*) DESC,city LIMIT 1) AS topCity`),
    query(`SELECT count(*) AS count,coalesce(sum(word_count),0) AS words,cast(round(avg(coalesce(word_count,0))) AS integer) AS average,
      (SELECT max(run) FROM (SELECT count(*) AS run FROM diary_runs GROUP BY grp)) AS streak FROM diary`),
    query(`SELECT count(case when made or done then 1 end) AS count,coalesce(sum(made),0) AS made,coalesce(sum(done),0) AS fulfilled,
      ${percent('count(case when made and done then 1 end)','sum(made)')} AS rate FROM scoped_wishes`),
    query(`SELECT ${groupKey} AS bucket,sum(duration_sec) AS seconds FROM focus GROUP BY bucket`),
    query("SELECT mood,count(*) AS count FROM diary WHERE mood IS NOT NULL AND mood<>'' GROUP BY mood"),
    query('SELECT title FROM scoped_wishes WHERE done ORDER BY fulfilled_at DESC,uuid LIMIT 5'),
    query(`SELECT trim(j.value) AS name,count(*) AS count FROM life_events,json_each(life_events.data,'$.tags') j
      WHERE j.type='text' AND trim(j.value)<>'' GROUP BY name ORDER BY count DESC,name LIMIT ?`, [...args, annual ? 10 : 5]),
  ])
  const series = Array(annual ? 12 : daysApart(start,end)).fill(0)
  for (const row of seriesRows) series[row.bucket] = row.seconds
  return { ...header, series, focus, habit, life, diary: { ...diary, moods: Object.fromEntries(moodRows.map(row => [row.mood,row.count])) },
    wish: { ...wish, titles: wishRows.map(row => row.title) }, tags }
}
