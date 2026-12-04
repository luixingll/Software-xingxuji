begin;

create or replace function public.push_archive_batch_v1(p_changes jsonb)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare
  item jsonb;
  result jsonb := '[]'::jsonb;
begin
  if auth.uid() is null then raise exception 'sign in required' using errcode='28000'; end if;
  if jsonb_typeof(p_changes) is distinct from 'array' or jsonb_array_length(p_changes)>25
     or octet_length(p_changes::text)>1500000 then
    raise exception 'invalid archive batch' using errcode='22023';
  end if;
  for item in select value from jsonb_array_elements(p_changes) loop
    begin
      result := result || jsonb_build_array(jsonb_build_object('data',public.push_archive_change_checked(
        item->>'p_entity',(item->>'p_uuid')::uuid,(item->>'p_version_at')::timestamptz,
        (item->>'p_deleted_at')::timestamptz,item->'p_payload',(item->>'p_base_at')::timestamptz)));
    exception when data_exception or integrity_constraint_violation or raise_exception then
      result := result || jsonb_build_array(jsonb_build_object('error',jsonb_build_object('code',sqlstate)));
    end;
  end loop;
  return result;
end;
$$;

revoke all on function public.push_archive_batch_v1(jsonb) from public,anon;
grant execute on function public.push_archive_batch_v1(jsonb) to authenticated;
notify pgrst, 'reload schema';

commit;
