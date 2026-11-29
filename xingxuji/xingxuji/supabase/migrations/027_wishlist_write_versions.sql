begin;
alter table public.wishlist add column updated_at timestamptz;
alter table public.wishlist_logs add column updated_at timestamptz;
update public.wishlist set updated_at=created_at;
update public.wishlist_logs set updated_at=created_at;
alter table public.wishlist alter column updated_at set default now(),alter column updated_at set not null;
alter table public.wishlist_logs alter column updated_at set default now(),alter column updated_at set not null;
create function public.touch_wish_version() returns trigger
language plpgsql set search_path='' as $$
begin
  new.updated_at := greatest(clock_timestamp(),old.updated_at + interval '1 microsecond');
  return new;
end;
$$;
create trigger wishlist_version before update on public.wishlist for each row execute function public.touch_wish_version();
create trigger wishlist_logs_version before update on public.wishlist_logs for each row execute function public.touch_wish_version();
commit;
