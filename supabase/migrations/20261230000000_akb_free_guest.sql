-- Free guests (owner, 2026-12-29): someone Alex trains for free, who isn't a
-- paying member (e.g. a partner). Marked on their record in the coach portal.
--
-- What it means (the portal does all of this; nothing else reads the column):
-- - they aren't counted or listed as a member, or as an active client;
-- - Alex adding them to a class, or confirming a class request, charges nothing.
-- It doesn't cancel a membership or a charge they already have.
--
-- Adds one column with a default. Every existing client stays as they are
-- (false). RLS and grants on akb_clients are unchanged. Safe to run again.
-- Until it is applied the portal works as before, without the option.

begin;

alter table public.akb_clients add column if not exists free_guest boolean not null default false;

notify pgrst, 'reload schema';

commit;
