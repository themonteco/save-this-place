-- Save This Place: migration 003
-- Adds folders. A folder is just a name stored on each place, so there is
-- nothing else to create or keep in sync.
-- Paste this whole file into the Supabase SQL Editor and click Run.
-- Safe to run more than once.

alter table public.places add column if not exists folder text;

create index if not exists places_user_folder_idx
  on public.places (user_id, folder);

-- Make the API pick up the new column right away.
notify pgrst, 'reload schema';
