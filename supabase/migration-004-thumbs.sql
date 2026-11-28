-- Save This Place: migration 004
-- Keeps the lists fast as your library grows. Each place gets a tiny
-- preview picture for lists and the map; the full photo is only loaded
-- when you open that place.
-- Paste this whole file into the Supabase SQL Editor and click Run.
-- Safe to run more than once.

alter table public.places add column if not exists thumb text;
alter table public.places add column if not exists has_photo boolean generated always as (photo is not null) stored;

-- Make the API pick up the new columns right away.
notify pgrst, 'reload schema';
