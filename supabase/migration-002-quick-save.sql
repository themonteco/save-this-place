-- Save This Place: migration 002
-- Adds the Unsorted inbox and hands-free (Siri Shortcut) saving.
-- Paste this whole file into the Supabase SQL Editor and click Run.
-- Safe to run more than once.

-- ============ PLACES: new columns ============
alter table public.places add column if not exists region text;
alter table public.places add column if not exists subtype text;
alter table public.places add column if not exists unsorted boolean not null default false;
alter table public.places add column if not exists source text;

-- ============ QUICK KEYS ============
-- One personal key per account. Only a SHA-256 hash of the key is stored,
-- so the key itself can never be read back out of the database.
create table if not exists public.quick_keys (
  user_id uuid primary key references auth.users(id) on delete cascade,
  key_hash text not null unique,
  created_at timestamptz not null default now(),
  last_used_at timestamptz
);

alter table public.quick_keys enable row level security;

drop policy if exists "quick_keys select own" on public.quick_keys;
create policy "quick_keys select own" on public.quick_keys
  for select using (auth.uid() = user_id);

drop policy if exists "quick_keys insert own" on public.quick_keys;
create policy "quick_keys insert own" on public.quick_keys
  for insert with check (auth.uid() = user_id);

drop policy if exists "quick_keys update own" on public.quick_keys;
create policy "quick_keys update own" on public.quick_keys
  for update using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists "quick_keys delete own" on public.quick_keys;
create policy "quick_keys delete own" on public.quick_keys
  for delete using (auth.uid() = user_id);

-- ============ QUICK SAVE FUNCTION ============
-- Called by /api/quick-save with a personal key instead of a login.
-- Runs with elevated rights, so it does its own checks: the key must match,
-- the coordinates must be real, and each key is limited to 60 saves an hour.
create or replace function public.quick_save_place(
  p_key text,
  p_lat double precision,
  p_lng double precision,
  p_name text default null,
  p_notes text default null,
  p_region text default null,
  p_category text default null,
  p_subtype text default null,
  p_accuracy double precision default null,
  p_unsorted boolean default true
) returns json
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user uuid;
  v_recent integer;
  v_id uuid;
  v_name text;
begin
  if p_key is null or length(p_key) < 32 then
    return json_build_object('ok', false, 'error', 'invalid_key');
  end if;

  if p_lat is null or p_lng is null
     or p_lat < -90 or p_lat > 90 or p_lng < -180 or p_lng > 180 then
    return json_build_object('ok', false, 'error', 'invalid_location');
  end if;

  select user_id into v_user
  from public.quick_keys
  where key_hash = encode(sha256(convert_to(p_key, 'UTF8')), 'hex');

  if v_user is null then
    return json_build_object('ok', false, 'error', 'invalid_key');
  end if;

  select count(*) into v_recent
  from public.places
  where user_id = v_user
    and source = 'shortcut'
    and created_at > now() - interval '1 hour';

  if v_recent >= 60 then
    return json_build_object('ok', false, 'error', 'rate_limited');
  end if;

  v_name := left(coalesce(nullif(btrim(p_name), ''), 'Saved place'), 120);

  insert into public.places
    (user_id, name, notes, lat, lng, accuracy, category, region, subtype, unsorted, source)
  values
    (v_user, v_name, left(coalesce(p_notes, ''), 1000), p_lat, p_lng, p_accuracy,
     nullif(btrim(p_category), ''), nullif(btrim(p_region), ''), nullif(btrim(p_subtype), ''),
     coalesce(p_unsorted, true), 'shortcut')
  returning id into v_id;

  update public.quick_keys set last_used_at = now() where user_id = v_user;

  return json_build_object('ok', true, 'id', v_id, 'name', v_name);
end;
$$;

revoke all on function public.quick_save_place(text, double precision, double precision, text, text, text, text, text, double precision, boolean) from public;
grant execute on function public.quick_save_place(text, double precision, double precision, text, text, text, text, text, double precision, boolean) to anon, authenticated;

-- Make the API pick up the new columns and function right away.
notify pgrst, 'reload schema';
