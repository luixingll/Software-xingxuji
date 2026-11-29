begin;

alter table public.social_record
  add column custom_type text,
  add constraint social_record_custom_type_check check (
    custom_type is null or (type = 'other' and char_length(custom_type) between 1 and 20)
  );

create function public.normalize_social_custom_type() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  new.custom_type := case when new.type = 'other' then
    nullif(regexp_replace(new.custom_type, '^[[:space:]]+|[[:space:]]+$', '', 'g'), '')
  end;
  return new;
end;
$$;

revoke execute on function public.normalize_social_custom_type() from public, anon, authenticated;
create trigger social_custom_type before insert or update of type, custom_type on public.social_record
  for each row execute function public.normalize_social_custom_type();

-- The export and overview already serialize the complete social row.
-- During import, an omitted field preserves the current label and explicit null clears it.
create or replace function public.import_records_backup(p_backup jsonb) returns integer
language plpgsql security invoker set search_path = '' as $$
declare
  owner_id uuid := auth.uid();
  groups jsonb;
  life jsonb;
  social_rows jsonb := '[]';
  item jsonb;
  incoming public.social_record;
  target public.social_record;
  kept_images jsonb;
  seen uuid[] := '{}';
  changed integer;
begin
  if owner_id is null then raise exception '请先登录'; end if;
  if p_backup->'version' = '2'::jsonb and jsonb_typeof(p_backup->'modules') = 'object' then
    groups := p_backup->'modules';
    if groups ?| array['wanxiang','liuyin'] then
      life := coalesce(groups->'wanxiang', groups->'liuyin');
      if (groups ? 'wanxiang' and groups ? 'liuyin') or jsonb_typeof(life) is distinct from 'object'
        or (life - array['book','sport','movie','travel','social']) <> '{}'::jsonb
        or groups ?| array['book','sport','movie','travel','social'] then
        raise exception '备份中的留痕分组无效';
      end if;
      groups := (groups - array['wanxiang','liuyin']) || life;
    end if;
    social_rows := coalesce(groups->'social', '[]');
    p_backup := jsonb_set(p_backup, '{modules}', groups - 'social');
  elsif p_backup->'version' = '1'::jsonb and jsonb_typeof(p_backup->'entries') = 'array' then
    select coalesce(jsonb_agg(value order by position) filter (where value->>'kind' = 'social'), '[]'),
      jsonb_set(p_backup, '{entries}', coalesce(jsonb_agg(value order by position)
        filter (where value->>'kind' is distinct from 'social'), '[]'))
    into social_rows, p_backup
    from jsonb_array_elements(p_backup->'entries') with ordinality r(value, position);
  end if;
  if jsonb_typeof(social_rows) is distinct from 'array' then raise exception '情谊备份格式无效'; end if;
  changed := public.import_without_social_records(p_backup);

  for item in select value from jsonb_array_elements(social_rows) loop
    if jsonb_typeof(item) is distinct from 'object' or item->>'kind' is distinct from 'social'
      or jsonb_typeof(item->'id') is distinct from 'string'
      or jsonb_typeof(item->'title') is distinct from 'string'
      or jsonb_typeof(item->'record_date') is distinct from 'string'
      or jsonb_typeof(item->'created_at') is distinct from 'string'
      or jsonb_typeof(item->'updated_at') is distinct from 'string'
      or jsonb_typeof(item->'type') is distinct from 'string'
      or coalesce(jsonb_typeof(item->'custom_type'), 'null') not in ('null','string')
      or jsonb_typeof(item->'is_archived') is distinct from 'boolean'
      or coalesce(jsonb_typeof(item->'cost'), 'null') not in ('null','number')
      or exists (select 1 from unnest(array['location','feeling','content']) k
        where coalesce(jsonb_typeof(item->k), 'string') <> 'string')
      or coalesce(jsonb_typeof(item->'people'), 'array') <> 'array'
      or coalesce(jsonb_typeof(item->'tags'), 'array') <> 'array'
      or coalesce(jsonb_typeof(item->'images'), 'array') <> 'array' then
      raise exception '情谊备份字段格式无效';
    end if;
    if exists (select 1 from jsonb_array_elements(coalesce(item->'people','[]') || coalesce(item->'tags','[]'))
        where jsonb_typeof(value) <> 'string')
      or jsonb_array_length(coalesce(item->'images','[]')) > 9 then
      raise exception '情谊备份的参与人、标签或照片格式无效';
    end if;
    select * into incoming from jsonb_populate_record(null::public.social_record, item - 'user_id');
    if incoming.id = any(seen) then raise exception '备份内有重复的情谊记录标识'; end if;
    seen := array_append(seen, incoming.id);
    select s.* into target from public.social_record s where s.user_id = owner_id and (
      s.id = incoming.id or (s.record_date = incoming.record_date and s.created_at = incoming.created_at
        and s.type = incoming.type and lower(s.title) = lower(btrim(incoming.title)))
    ) order by (s.id = incoming.id) desc, s.id limit 1 for update;
    if target.id is not null and target.updated_at >= incoming.updated_at then continue; end if;
    kept_images := case when incoming.images is null then coalesce(target.images, '[]'::jsonb)
      else public.restore_record_photo_references(incoming.images, owner_id, coalesce(target.id, incoming.id), 'social', target.images) end;
    if target.id is null then
      insert into public.social_record
        (id,user_id,title,type,custom_type,people,record_date,location,cost,feeling,content,images,tags,is_archived,created_at,updated_at)
      values (incoming.id,owner_id,incoming.title,incoming.type,incoming.custom_type,coalesce(incoming.people,'{}'),incoming.record_date,
        coalesce(incoming.location,''),incoming.cost,coalesce(incoming.feeling,''),coalesce(incoming.content,''),
        kept_images,coalesce(incoming.tags,'{}'),incoming.is_archived,incoming.created_at,incoming.updated_at)
      on conflict (id) do nothing returning id into target.id;
      if target.id is null then
        insert into public.social_record
          (user_id,title,type,custom_type,people,record_date,location,cost,feeling,content,images,tags,is_archived,created_at,updated_at)
        values (owner_id,incoming.title,incoming.type,incoming.custom_type,coalesce(incoming.people,'{}'),incoming.record_date,
          coalesce(incoming.location,''),incoming.cost,coalesce(incoming.feeling,''),coalesce(incoming.content,''),
          public.restore_record_photo_references(coalesce(incoming.images, '[]'),owner_id,null,'social','[]'),
          coalesce(incoming.tags,'{}'),incoming.is_archived,incoming.created_at,incoming.updated_at);
      end if;
    else
      update public.social_record set title = incoming.title, type = incoming.type,
        custom_type = case when item ? 'custom_type' then incoming.custom_type else target.custom_type end,
        people = coalesce(incoming.people,'{}'),
        record_date = incoming.record_date, location = coalesce(incoming.location,''), cost = incoming.cost,
        feeling = coalesce(incoming.feeling,''), content = coalesce(incoming.content,''), images = kept_images,
        tags = coalesce(incoming.tags,'{}'), is_archived = incoming.is_archived, updated_at = incoming.updated_at
      where id = target.id and user_id = owner_id;
    end if;
    changed := changed + 1;
  end loop;
  return changed;
end;
$$;

commit;
