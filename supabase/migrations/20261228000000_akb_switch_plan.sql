-- Switching membership plan from the account (owner, 2026-12-28).
--
-- The rules:
-- - A member with an active membership can choose another plan. Nothing changes
--   or is taken on the day: the period they are in keeps its credits, and the
--   new plan, price and credits start with the next period not yet set up.
-- - Its price and credits are kept as agreed when they chose it.
-- - They can undo it until that period is set up (on the day it starts; a Direct
--   Debit's is set up 6 days before). Choosing again replaces the choice.
-- - Cancelling the membership drops the switch, so restarting it is the old plan.
--
-- How it works: next_plan* on the membership hold the choice.
-- akb_membership_ensure_periods, the one place renewals are created, moves the
-- membership onto it just before it makes the next period, so the charge, the
-- credits and the card or Direct Debit collection all follow.
-- Existing memberships are unchanged (the new columns are null).
-- Server only. Safe to run again.

begin;

alter table public.akb_memberships add column if not exists next_plan text check (next_plan in ('starter', 'regular', 'dedicated'));
alter table public.akb_memberships add column if not exists next_plan_name text check (char_length(btrim(next_plan_name)) between 1 and 40);
alter table public.akb_memberships add column if not exists next_price_pence integer check (next_price_pence between 1 and 1000000);
alter table public.akb_memberships add column if not exists next_credits integer check (next_credits between 1 and 60);

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'akb_memberships_next_plan_whole') then
    alter table public.akb_memberships add constraint akb_memberships_next_plan_whole
      check (num_nonnulls(next_plan, next_plan_name, next_price_pence, next_credits) in (0, 4));
  end if;
end $$;

-- However a membership is cancelled (the member, Alex or a refund), a waiting switch goes.
create or replace function public.akb_membership_drop_switch() returns trigger
language plpgsql set search_path = public as $$
begin
  new.next_plan := null;
  new.next_plan_name := null;
  new.next_price_pence := null;
  new.next_credits := null;
  return new;
end $$;
drop trigger if exists akb_memberships_drop_switch on public.akb_memberships;
create trigger akb_memberships_drop_switch before update on public.akb_memberships
  for each row when (new.status = 'cancelled' and new.next_plan is not null)
  execute function public.akb_membership_drop_switch();

-- As before (20261023000000), plus: a waiting switch takes effect with the next period made.
create or replace function public.akb_membership_ensure_periods(p_membership uuid, p_through date)
returns integer language plpgsql set search_path = public as $$
declare
  m record;
  v_start date;
  v_end date;
  chg uuid;
  made integer := 0;
begin
  select * into m from public.akb_memberships where id = p_membership for update;
  if not found then raise exception 'akb:not_found' using errcode = 'P0001'; end if;
  if m.status <> 'active' then return 0; end if;
  v_start := m.next_period_on;
  if m.next_plan is not null and v_start <= p_through then
    insert into public.akb_events (client_id, entity, entity_id, action, detail)
      values (m.client_id, 'membership', m.id, 'plan_switched',
              jsonb_build_object('from', m.plan, 'to', m.next_plan, 'price_pence', m.next_price_pence, 'credits', m.next_credits, 'on', v_start));
    update public.akb_memberships
      set plan = m.next_plan, plan_name = m.next_plan_name, price_pence = m.next_price_pence, credits = m.next_credits,
          next_plan = null, next_plan_name = null, next_price_pence = null, next_credits = null, updated_at = now()
      where id = m.id;
    select * into m from public.akb_memberships where id = p_membership;
  end if;
  while v_start <= p_through loop
    v_end := v_start + m.period_days - 1;
    insert into public.akb_charges (client_id, service, description, amount_pence, due_on)
      values (m.client_id, 'group',
              left(format('%s membership, %s to %s', m.plan_name, to_char(v_start, 'FMDD Mon'), to_char(v_end, 'FMDD Mon YYYY')), 200),
              m.price_pence, v_start)
      returning id into chg;
    insert into public.akb_membership_periods (membership_id, period_start, period_end, credits, charge_id)
      values (m.id, v_start, v_end, m.credits, chg);
    insert into public.akb_events (client_id, entity, entity_id, action, detail)
      values (m.client_id, 'membership', m.id, 'period_started',
              jsonb_build_object('period_start', v_start, 'period_end', v_end, 'credits', m.credits, 'charge_id', chg));
    made := made + 1;
    v_start := v_start + m.period_days;
  end loop;
  update public.akb_memberships set next_period_on = v_start, updated_at = now() where id = m.id and v_start <> m.next_period_on;
  return made;
end $$;

-- Where a member's switch stands: {can_switch, plan, starts_on, next}. next is the plan
-- waiting to start, or null. starts_on is the first day a switch takes effect.
create or replace function public.akb_member_switch_info(p_client uuid)
returns jsonb language plpgsql stable set search_path = public as $$
declare
  m record;
  v_start date;
begin
  select * into m from public.akb_memberships where client_id = p_client and status = 'active' order by created_at desc limit 1;
  if not found then
    return jsonb_build_object('can_switch', false, 'plan', null, 'starts_on', null, 'next', null);
  end if;
  v_start := m.next_period_on;
  -- A renewal due now but not made yet belongs to the plan they agreed before; a new choice is for the one after.
  if m.next_plan is null then
    while v_start <= public.akb_london_today() loop v_start := v_start + m.period_days; end loop;
  end if;
  return jsonb_build_object('can_switch', true, 'plan', m.plan, 'starts_on', v_start,
    'next', case when m.next_plan is null then null else jsonb_build_object(
      'plan', m.next_plan, 'plan_name', m.next_plan_name, 'price_pence', m.next_price_pence, 'credits', m.next_credits) end);
end $$;

-- Chooses the plan the next period starts on. Returns {starts_on, from_name, plan_name,
-- price_pence, credits}. Raises akb:no_active_membership, same_plan.
create or replace function public.akb_member_switch_plan(p_client uuid, p_plan text, p_plan_name text, p_price_pence integer, p_credits integer)
returns jsonb language plpgsql set search_path = public as $$
declare
  m record;
  mid uuid;
begin
  -- One at a time per member (a double tap switches once).
  perform 1 from public.akb_clients where id = p_client for update;
  select id into mid from public.akb_memberships where client_id = p_client and status = 'active' order by created_at desc limit 1;
  if mid is null then raise exception 'akb:no_active_membership' using errcode = 'P0001'; end if;
  -- A renewal that is due today is made first, on the plan already agreed.
  perform public.akb_membership_ensure_periods(mid, public.akb_london_today());
  select * into m from public.akb_memberships where id = mid for update;
  if m.plan = p_plan then raise exception 'akb:same_plan' using errcode = 'P0001'; end if;
  if m.next_plan is distinct from p_plan or m.next_price_pence is distinct from p_price_pence or m.next_credits is distinct from p_credits then
    update public.akb_memberships
      set next_plan = p_plan, next_plan_name = p_plan_name, next_price_pence = p_price_pence, next_credits = p_credits, updated_at = now()
      where id = mid;
    insert into public.akb_events (client_id, entity, entity_id, action, detail)
      values (p_client, 'membership', mid, 'plan_switch_booked',
              jsonb_build_object('from', m.plan, 'to', p_plan, 'price_pence', p_price_pence, 'credits', p_credits, 'on', m.next_period_on));
  end if;
  return jsonb_build_object('starts_on', m.next_period_on, 'from_name', m.plan_name, 'plan_name', p_plan_name, 'price_pence', p_price_pence, 'credits', p_credits);
end $$;

-- Undoes a switch that hasn't started. Returns {plan_name, price_pence, renews_on} (the plan they stay on). Raises akb:no_switch.
create or replace function public.akb_member_switch_undo(p_client uuid)
returns jsonb language plpgsql set search_path = public as $$
declare
  m record;
begin
  perform 1 from public.akb_clients where id = p_client for update;
  select * into m from public.akb_memberships where client_id = p_client and status = 'active' order by created_at desc limit 1 for update;
  if not found or m.next_plan is null or m.next_period_on <= public.akb_london_today() then raise exception 'akb:no_switch' using errcode = 'P0001'; end if;
  update public.akb_memberships
    set next_plan = null, next_plan_name = null, next_price_pence = null, next_credits = null, updated_at = now()
    where id = m.id;
  insert into public.akb_events (client_id, entity, entity_id, action, detail)
    values (p_client, 'membership', m.id, 'plan_switch_undone', jsonb_build_object('plan', m.plan, 'instead_of', m.next_plan));
  return jsonb_build_object('plan_name', m.plan_name, 'price_pence', m.price_pence, 'renews_on', m.next_period_on);
end $$;

-- As before (20261106000000), with the plan and price the renewal will really be.
create or replace function public.akb_renewal_reminders_due(p_today date, p_days integer default 5)
returns jsonb language sql stable set search_path = public as $$
  select coalesce(jsonb_agg(to_jsonb(x) order by x.renews_on), '[]'::jsonb) from (
    select m.client_id, c.email, c.full_name, coalesce(m.next_plan_name, m.plan_name) as plan_name,
           coalesce(m.next_price_pence, m.price_pence) as price_pence, m.next_period_on as renews_on, d.method, d.card_label, d.environment
    from public.akb_memberships m
    join public.akb_clients c on c.id = m.client_id
    join public.akb_stripe_customers d on d.client_id = m.client_id and d.dd_status = 'active' and d.payment_method_id is not null
    where m.status = 'active' and d.method = 'card' and m.next_period_on > p_today and m.next_period_on <= p_today + p_days
      and d.reminded_for is distinct from m.next_period_on and c.email <> ''
    order by m.next_period_on
    limit 100
  ) x;
$$;

do $$
declare
  f record;
begin
  for f in
    select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname in (
      'akb_membership_drop_switch', 'akb_membership_ensure_periods', 'akb_member_switch_info', 'akb_member_switch_plan',
      'akb_member_switch_undo', 'akb_renewal_reminders_due')
  loop
    execute format('revoke all on function %s from public, anon, authenticated', f.sig);
    execute format('grant execute on function %s to service_role', f.sig);
  end loop;
end $$;

notify pgrst, 'reload schema';

commit;
