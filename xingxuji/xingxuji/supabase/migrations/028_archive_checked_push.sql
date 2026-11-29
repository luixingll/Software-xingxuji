begin;

create function public.push_archive_change_checked(
  p_entity text, p_uuid uuid, p_version_at timestamptz, p_deleted_at timestamptz,
  p_payload jsonb, p_base_at timestamptz
) returns jsonb language plpgsql security invoker set search_path='' as $$
declare
  owner_id uuid := auth.uid();
  row_id uuid := case when p_entity='profiles' then owner_id else p_uuid end;
  current_row public.archive_sync_records;
begin
  if owner_id is null then raise exception 'sign in required'; end if;
  if p_version_at is null or jsonb_typeof(p_payload) is distinct from 'object'
      or octet_length(p_payload::text)>250000 then raise exception 'invalid archive change'; end if;
  perform pg_advisory_xact_lock(hashtextextended(owner_id::text,0));
  select * into current_row from public.archive_sync_records
    where user_id=owner_id and entity=p_entity and uuid=row_id;
  if found then
    if current_row.version_at=p_version_at
      and current_row.deleted_at is not distinct from p_deleted_at
      and current_row.payload=p_payload-array['user_id','profile_id','sync_state'] then
      return jsonb_build_object('conflict',false,'record',to_jsonb(current_row));
    end if;
    if current_row.version_at is distinct from p_base_at or p_version_at<=current_row.version_at then
      return jsonb_build_object('conflict',true,'record',to_jsonb(current_row));
    end if;
  elsif p_base_at is not null then
    raise exception 'archive base no longer exists';
  end if;
  return jsonb_build_object('conflict',false,
    'record',to_jsonb(public.push_archive_change(p_entity,p_uuid,p_version_at,p_deleted_at,p_payload,p_base_at)));
end;
$$;
revoke all on function public.push_archive_change_checked(text,uuid,timestamptz,timestamptz,jsonb,timestamptz) from public,anon;
grant execute on function public.push_archive_change_checked(text,uuid,timestamptz,timestamptz,jsonb,timestamptz) to authenticated;

commit;
