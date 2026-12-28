-- Moving the payment date from the account (owner, 2026-12-28).
--
-- The rules (here, so they can be changed in one place):
-- - A member with an active membership can move their next renewal 1 to 14 days
--   later. The payment and the new credits move with it, and every period after
--   is counted from the new date. Prices don't change and nothing is taken today.
-- - The credits they have still end when their period ends, so there are none
--   between then and the new date.
-- - Once every 3 months, counted from the day they moved it.
-- - It moves the next period not yet set up (a Direct Debit's is set up 6 days
--   before it starts; after that the move is for the one after). Not on the day
--   a renewal is due.
-- - They can undo it until the date it would have been (for a Direct Debit,
--   until 6 days before, so the collection isn't late). Undone, it doesn't count.
-- - Not together with a pause: not while one is booked or running, and no pause
--   while a moved date is still to come.
--
-- How it works: next_period_on, which the renewals, collections and reminders
-- all follow, moves on. renewal_moved_* record it; the move is waiting while
-- next_period_on is still the date it was moved to.
-- Existing memberships are unchanged (the new columns are null).
-- Needs 20261122000000 and 20261228000000. Server only. Safe to run again.

begin;

alter table public.akb_memberships add column if not exists renewal_moved_from date;
alter table public.akb_memberships add column if not exists renewal_moved_to date;
alter table public.akb_memberships add column if not exists renewal_moved_on date;

-- Where a member's payment date stands: {state: none | moved, can_move, reason, renews_on, latest,
-- next_allowed_on, moved_from, moved_to, can_undo}. If they can't move it, reason is one of
-- no_membership, move_active, pause_active, too_late (due today), too_soon (next_allowed_on says when).
create or replace function public.akb_member_move_info(p_client uuid)
returns jsonb language plpgsql stable set search_path = public as $$
declare
  m record;
  today date := public.akb_london_today();
  lead integer := 0;
begin
  select * into m from public.akb_memberships where client_id = p_client and status = 'active' order by created_at desc limit 1;
  if not found then
    return jsonb_build_object('state', 'none', 'can_move', false, 'reason', 'no_membership');
  end if;
  if m.renewal_moved_to = m.next_period_on and m.renewal_moved_to > today then
    if exists (select 1 from public.akb_stripe_customers d where d.client_id = p_client and d.dd_status = 'active' and d.method = 'bacs') then
      lead := 6;
    end if;
    return jsonb_build_object('state', 'moved', 'can_move', false, 'reason', 'move_active',
      'moved_from', m.renewal_moved_from, 'moved_to', m.renewal_moved_to, 'can_undo', m.renewal_moved_from > today + lead);
  end if;
  if m.pause_until > today then
    return jsonb_build_object('state', 'none', 'can_move', false, 'reason', 'pause_active');
  end if;
  if m.next_period_on <= today then
    return jsonb_build_object('state', 'none', 'can_move', false, 'reason', 'too_late');
  end if;
  if today < (m.renewal_moved_on + interval '3 months')::date then
    return jsonb_build_object('state', 'none', 'can_move', false, 'reason', 'too_soon',
      'next_allowed_on', (m.renewal_moved_on + interval '3 months')::date);
  end if;
  return jsonb_build_object('state', 'none', 'can_move', true, 'renews_on', m.next_period_on, 'latest', m.next_period_on + 14);
end $$;

-- Moves the next renewal to p_to. Returns {moved_from, moved_to, plan_name}. Raises
-- akb:no_active_membership, move_active, move_paused, move_too_late, move_too_soon, move_date.
create or replace function public.akb_member_move_renewal(p_client uuid, p_to date)
returns jsonb language plpgsql set search_path = public as $$
declare
  m record;
  info jsonb;
begin
  -- One at a time per member.
  perform 1 from public.akb_clients where id = p_client for update;
  select * into m from public.akb_memberships where client_id = p_client and status = 'active' order by created_at desc limit 1 for update;
  if not found then raise exception 'akb:no_active_membership' using errcode = 'P0001'; end if;
  info := public.akb_member_move_info(p_client);
  -- A double tap moves it once.
  if info->>'state' = 'moved' and m.renewal_moved_to = p_to then
    return jsonb_build_object('moved_from', m.renewal_moved_from, 'moved_to', m.renewal_moved_to, 'plan_name', m.plan_name);
  end if;
  if not (info->>'can_move')::boolean then
    raise exception 'akb:%', case info->>'reason'
      when 'move_active' then 'move_active' when 'pause_active' then 'move_paused' when 'too_late' then 'move_too_late'
      when 'too_soon' then 'move_too_soon' else 'no_active_membership' end
      using errcode = 'P0001';
  end if;
  if p_to is null or p_to <= m.next_period_on or p_to > (info->>'latest')::date then
    raise exception 'akb:move_date' using errcode = 'P0001';
  end if;
  update public.akb_memberships
    set renewal_moved_from = m.next_period_on, renewal_moved_to = p_to, renewal_moved_on = public.akb_london_today(),
        next_period_on = p_to, updated_at = now()
    where id = m.id;
  insert into public.akb_events (client_id, entity, entity_id, action, detail)
    values (p_client, 'membership', m.id, 'renewal_moved', jsonb_build_object('from', m.next_period_on, 'to', p_to));
  return jsonb_build_object('moved_from', m.next_period_on, 'moved_to', p_to, 'plan_name', m.plan_name);
end $$;

-- Puts the date back. Returns {renews_on, plan_name}. Raises akb:no_move, move_undo_late.
create or replace function public.akb_member_move_undo(p_client uuid)
returns jsonb language plpgsql set search_path = public as $$
declare
  m record;
  info jsonb;
begin
  perform 1 from public.akb_clients where id = p_client for update;
  select * into m from public.akb_memberships where client_id = p_client and status = 'active' order by created_at desc limit 1 for update;
  info := public.akb_member_move_info(p_client);
  if info->>'state' <> 'moved' then raise exception 'akb:no_move' using errcode = 'P0001'; end if;
  if not (info->>'can_undo')::boolean then raise exception 'akb:move_undo_late' using errcode = 'P0001'; end if;
  update public.akb_memberships
    set next_period_on = m.renewal_moved_from, renewal_moved_from = null, renewal_moved_to = null, renewal_moved_on = null, updated_at = now()
    where id = m.id;
  insert into public.akb_events (client_id, entity, entity_id, action, detail)
    values (p_client, 'membership', m.id, 'renewal_move_undone', jsonb_build_object('renews_on', m.renewal_moved_from));
  return jsonb_build_object('renews_on', m.renewal_moved_from, 'plan_name', m.plan_name);
end $$;

-- As before (20261122000000), plus: no pause while a moved date is still to come (reason date_moved).
create or replace function public.akb_member_pause_info(p_client uuid)
returns jsonb language plpgsql stable set search_path = public as $$
declare
  m record;
  today date := public.akb_london_today();
  start_on date;
begin
  select * into m from public.akb_memberships where client_id = p_client and status = 'active' order by created_at desc limit 1;
  if not found then
    return jsonb_build_object('state', 'none', 'can_pause', false, 'reason', 'no_membership');
  end if;
  if m.pause_from is not null and m.pause_until > today then
    return jsonb_build_object('state', case when today < m.pause_from then 'scheduled' else 'paused' end,
      'can_pause', false, 'reason', 'pause_active', 'pause_from', m.pause_from, 'pause_until', m.pause_until);
  end if;
  start_on := m.next_period_on;
  if m.renewal_moved_to = start_on and start_on > today then
    return jsonb_build_object('state', 'none', 'can_pause', false, 'reason', 'date_moved');
  end if;
  if start_on <= today or exists (select 1 from public.akb_membership_periods p where p.membership_id = m.id and p.period_start > today) then
    return jsonb_build_object('state', 'none', 'can_pause', false, 'reason', 'too_late');
  end if;
  if m.pause_from is not null and start_on < (m.pause_from + interval '6 months')::date then
    return jsonb_build_object('state', 'none', 'can_pause', false, 'reason', 'too_soon',
      'next_allowed_on', (m.pause_from + interval '6 months')::date);
  end if;
  return jsonb_build_object('state', 'none', 'can_pause', true, 'pause_from', start_on, 'pause_until', start_on + m.period_days);
end $$;

-- As before (20261122000000), plus: raises akb:pause_date_moved.
create or replace function public.akb_member_pause(p_client uuid)
returns jsonb language plpgsql set search_path = public as $$
declare
  m record;
  info jsonb;
begin
  -- One at a time per member (a double tap pauses once).
  perform 1 from public.akb_clients where id = p_client for update;
  select * into m from public.akb_memberships where client_id = p_client and status = 'active' order by created_at desc limit 1 for update;
  if not found then raise exception 'akb:no_membership' using errcode = 'P0001'; end if;
  info := public.akb_member_pause_info(p_client);
  if not (info->>'can_pause')::boolean then
    raise exception 'akb:%', case info->>'reason'
      when 'pause_active' then 'pause_active' when 'too_late' then 'pause_too_late' when 'too_soon' then 'pause_too_soon'
      when 'date_moved' then 'pause_date_moved' else 'no_membership' end
      using errcode = 'P0001';
  end if;
  update public.akb_memberships
    set pause_from = (info->>'pause_from')::date, pause_until = (info->>'pause_until')::date,
        next_period_on = (info->>'pause_until')::date, updated_at = now()
    where id = m.id;
  insert into public.akb_events (client_id, entity, entity_id, action, detail)
    values (p_client, 'membership', m.id, 'pause_scheduled', jsonb_build_object('pause_from', info->>'pause_from', 'pause_until', info->>'pause_until'));
  return jsonb_build_object('pause_from', info->>'pause_from', 'pause_until', info->>'pause_until', 'plan_name', m.plan_name);
end $$;

do $$
declare
  f record;
begin
  for f in
    select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname in (
      'akb_member_move_info', 'akb_member_move_renewal', 'akb_member_move_undo', 'akb_member_pause_info', 'akb_member_pause')
  loop
    execute format('revoke all on function %s from public, anon, authenticated', f.sig);
    execute format('grant execute on function %s to service_role', f.sig);
  end loop;
end $$;

notify pgrst, 'reload schema';

commit;
