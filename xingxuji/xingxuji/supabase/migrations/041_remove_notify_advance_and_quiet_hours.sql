-- Older clients submit preferences through notify-dispatch, which ignores retired fields.
alter table public.notify_settings
  drop column if exists advance_min,
  drop column if exists quiet_start,
  drop column if exists quiet_end;
