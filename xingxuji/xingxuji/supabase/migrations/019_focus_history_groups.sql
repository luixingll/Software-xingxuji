begin;

create or replace function public.focus_history_groups(
  p_from date, p_to date, p_query text, p_archived boolean, p_page integer default 1
)
returns jsonb
language sql stable security invoker
set search_path = ''
as $$
  with sessions as (
    select e.id, btrim(e.title) as title, e.record_date, e.created_at, e.duration_sec, e.notes,
      coalesce(labels.tags, array_remove(array[nullif(btrim(e.payload->>'subject'), '')], null)) as tags
    from public.entries e
    left join lateral (
      select array_agg(label order by label collate "C") as tags
      from (
        select distinct btrim(tag) as label
        from unnest(e.tags) as t(tag)
        where btrim(tag) <> ''
      ) normalized_labels
    ) labels on true
    where e.user_id = (select auth.uid()) and e.kind = 'focus'
      and e.is_archived = coalesce(p_archived, false)
      and (p_from is null or e.record_date >= p_from)
      and (p_to is null or e.record_date <= p_to)
  ), groups as (
    select title, tags, sum(duration_sec) as duration_sec,
      max(record_date) as record_date, max(created_at) as latest_created_at
    from sessions
    group by title, tags
    having coalesce(btrim(p_query), '') = ''
      or bool_or(strpos(lower(concat_ws(' ', title, array_to_string(tags, ' '), notes)), lower(btrim(p_query))) > 0)
  ), page as (
    select * from groups
    order by record_date desc, latest_created_at desc, title collate "C", tags collate "C"
    limit 30 offset (greatest(coalesce(p_page, 1), 1)::bigint - 1) * 30
  )
  select jsonb_build_object(
    'total', (select count(*) from groups),
    'rows', coalesce((
      select jsonb_agg(jsonb_build_object(
        'title', g.title, 'tags', g.tags, 'duration_sec', g.duration_sec, 'record_date', g.record_date,
        'is_archived', coalesce(p_archived, false), 'sessions', details.sessions
      ) order by g.record_date desc, g.latest_created_at desc, g.title collate "C", g.tags collate "C")
      from page g
      cross join lateral (
        select jsonb_agg(jsonb_build_object(
          'id', s.id, 'notes', s.notes, 'record_date', s.record_date, 'created_at', s.created_at
        ) order by s.record_date, s.created_at, s.id) as sessions
        from sessions s
        where s.title = g.title and s.tags = g.tags
      ) details
    ), '[]'::jsonb)
  );
$$;

revoke execute on function public.focus_history_groups(date,date,text,boolean,integer) from public, anon, authenticated;
grant execute on function public.focus_history_groups(date,date,text,boolean,integer) to authenticated;
commit;
