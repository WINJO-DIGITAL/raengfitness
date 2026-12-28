import { readFileSync } from "node:fs";
import { beforeAll, describe, expect, it } from "vitest";
import { memberMoveInfo, MOVE_MAX_DAYS, moveErrorCode, moveOwnRenewal, undoOwnMove } from "../membership-move";
import { memberPauseInfo, pauseErrorCode, pauseOwnMembership } from "../membership-pause";
import { memberSwitchInfo, switchOwnPlan } from "../membership-switch";
import { rpc, type Db } from "./db";
import { testDb } from "./test-support";
import { addDays, londonToday } from "./time";

/** A member moving their payment date (owner, 2026-12-28; migration 20261229000000) against the real schema. */

let db: Db;
let sql: (q: string, p?: unknown[]) => Promise<Record<string, unknown>[]>;
let exec: (script: string) => Promise<void>;
let n = 0;
const today = londonToday();

beforeAll(async () => {
  ({ db, sql, exec } = await testDb());
}, 60_000);

/** A member whose current period began `daysAgo` days ago; with 10, the next is on +18. */
async function member(daysAgo = 10, method?: "bacs" | "card") {
  n += 1;
  const [c] = await sql("insert into akb_clients (full_name, email, status) values ($1, $2, 'active') returning id", [`Move ${n}`, `move${n}@example.com`]);
  const [m] = await sql("select akb_start_membership($1, 'starter', 'Starter', 4000, 4, $2::date) as id", [c.id, addDays(today, -daysAgo)]);
  if (method) await sql("insert into akb_stripe_customers (client_id, environment, customer_id) values ($1, 'production', $2)", [c.id, `cus_move${n}`]);
  if (method === "bacs") await sql("select akb_dd_set_method($1, 'production', $2, $3, $4)", [c.id, `cus_move${n}`, `pm_move${n}`, `mandate_move${n}`]);
  if (method === "card") await sql("select akb_card_set_method($1, 'production', $2, $3, 'Visa ending 4242', true)", [c.id, `cus_move${n}`, `pm_move${n}`]);
  return { client: String(c.id), membership: String(m.id) };
}
const next = async (id: string) => (await sql("select next_period_on::text as next from akb_memberships where id = $1", [id]))[0].next;
const starts = async (id: string) => (await sql("select p.period_start::text as start, c.due_on::text as due, c.amount_pence from akb_membership_periods p join akb_charges c on c.id = p.charge_id where p.membership_id = $1 order by p.period_start", [id])) as { start: string; due: string; amount_pence: number }[];
const refusal = async (r: ReturnType<typeof moveOwnRenewal> | ReturnType<typeof undoOwnMove>) => {
  const x = await r;
  return x.ok ? "allowed" : moveErrorCode(x.error);
};

describe("moving the payment date", () => {
  it("moves the payment and credits, then renews every 4 weeks from the new date at the same price", async () => {
    const m = await member();
    expect(await memberMoveInfo(db, m.client)).toEqual({ ok: true, data: { state: "none", can_move: true, renews_on: addDays(today, 18), latest: addDays(today, 32) } });
    expect(await moveOwnRenewal(db, m.client, addDays(today, 25))).toEqual({ ok: true, data: { moved_from: addDays(today, 18), moved_to: addDays(today, 25), plan_name: "Starter" } });
    expect(await memberMoveInfo(db, m.client)).toEqual({ ok: true, data: { state: "moved", can_move: false, reason: "move_active", moved_from: addDays(today, 18), moved_to: addDays(today, 25), can_undo: true } });
    // Nothing is made or charged on the old date.
    await rpc(db, "akb_renew_memberships", { p_today: addDays(today, 24) });
    expect(await starts(m.membership)).toHaveLength(1);
    await rpc(db, "akb_renew_memberships", { p_today: addDays(today, 25) });
    await rpc(db, "akb_renew_memberships", { p_today: addDays(today, 53) });
    expect((await starts(m.membership)).slice(1)).toEqual([
      { start: addDays(today, 25), due: addDays(today, 25), amount_pence: 4000 },
      { start: addDays(today, 53), due: addDays(today, 53), amount_pence: 4000 },
    ]);
  });

  it("allows 1 to 14 days later and nothing else", async () => {
    const m = await member();
    for (const bad of [addDays(today, 18), addDays(today, 17), addDays(today, 18 + MOVE_MAX_DAYS + 1), "", "2027-02-30", "soon"]) {
      expect(await refusal(moveOwnRenewal(db, m.client, bad)), bad).toBe("move_date");
    }
    expect(await next(m.membership)).toBe(addDays(today, 18));
    expect(await refusal(moveOwnRenewal(db, m.client, addDays(today, 18 + MOVE_MAX_DAYS)))).toBe("allowed");
  });

  it("once every 3 months, and only one waiting; a double tap moves it once", async () => {
    const m = await member();
    await moveOwnRenewal(db, m.client, addDays(today, 20));
    expect(await refusal(moveOwnRenewal(db, m.client, addDays(today, 20)))).toBe("allowed");
    expect(await sql("select 1 from akb_events where entity_id = $1 and action = 'renewal_moved'", [m.membership])).toHaveLength(1);
    expect(await refusal(moveOwnRenewal(db, m.client, addDays(today, 22)))).toBe("move_active");
    // The moved renewal has gone through: still within the 3 months.
    await rpc(db, "akb_renew_memberships", { p_today: addDays(today, 20) });
    expect(await memberMoveInfo(db, m.client)).toMatchObject({ data: { state: "none", can_move: false, reason: "too_soon" } });
    expect(await refusal(moveOwnRenewal(db, m.client, addDays(today, 50)))).toBe("move_too_soon");
    await sql("update akb_memberships set renewal_moved_on = ($2::date - interval '3 months')::date where id = $1", [m.membership, today]);
    expect(await memberMoveInfo(db, m.client)).toMatchObject({ data: { can_move: true, renews_on: addDays(today, 48) } });
  });

  it("can be put back, and then doesn't count", async () => {
    const m = await member();
    await moveOwnRenewal(db, m.client, addDays(today, 25));
    expect(await undoOwnMove(db, m.client)).toEqual({ ok: true, data: { renews_on: addDays(today, 18), plan_name: "Starter" } });
    expect(await next(m.membership)).toBe(addDays(today, 18));
    expect(await refusal(undoOwnMove(db, m.client))).toBe("no_move");
    expect(await refusal(moveOwnRenewal(db, m.client, addDays(today, 26)))).toBe("allowed");
  });

  it("Direct Debit: collected before the new date, and not put back once the old collection would be late", async () => {
    const m = await member(21, "bacs"); // next period on +7
    await moveOwnRenewal(db, m.client, addDays(today, 17));
    expect(await memberMoveInfo(db, m.client)).toMatchObject({ data: { can_undo: true } });
    await rpc(db, "akb_renew_dd_memberships", { p_today: addDays(today, 10), p_lead_days: 6 });
    expect(await starts(m.membership)).toHaveLength(1);
    await rpc(db, "akb_renew_dd_memberships", { p_today: addDays(today, 11), p_lead_days: 6 });
    expect((await starts(m.membership))[1]).toMatchObject({ start: addDays(today, 17) });
    const late = await member(22, "bacs"); // next period on +6, not set up yet
    await moveOwnRenewal(db, late.client, addDays(today, 16));
    expect(await memberMoveInfo(db, late.client)).toMatchObject({ data: { can_undo: false } });
    expect(await refusal(undoOwnMove(db, late.client))).toBe("move_undo_late");
  });

  it("Direct Debit already set up for the next period: moves the one after", async () => {
    const m = await member(24, "bacs"); // next period on +4, set up early
    await rpc(db, "akb_renew_dd_memberships", { p_today: today, p_lead_days: 6 });
    expect(await memberMoveInfo(db, m.client)).toMatchObject({ data: { can_move: true, renews_on: addDays(today, 32) } });
    await moveOwnRenewal(db, m.client, addDays(today, 40));
    expect((await starts(m.membership))[1]).toMatchObject({ start: addDays(today, 4) });
    expect(await next(m.membership)).toBe(addDays(today, 40));
  });

  it("a card member is reminded again, for the new date", async () => {
    const m = await member(24, "card"); // next period on +4
    const due = async (on: string) => {
      const r = await rpc<{ client_id: string; renews_on: string }[]>(db, "akb_renewal_reminders_due", { p_today: on, p_days: 5 });
      return r.ok ? r.data.filter((x) => x.client_id === m.client).map((x) => x.renews_on) : ["failed"];
    };
    await sql("update akb_stripe_customers set reminded_for = $2::date where client_id = $1", [m.client, addDays(today, 4)]);
    await moveOwnRenewal(db, m.client, addDays(today, 14));
    expect(await due(today)).toEqual([]);
    expect(await due(addDays(today, 9))).toEqual([addDays(today, 14)]);
  });

  it("not together with a pause, either way round", async () => {
    const paused = await member();
    await pauseOwnMembership(db, paused.client);
    expect(await memberMoveInfo(db, paused.client)).toMatchObject({ data: { can_move: false, reason: "pause_active" } });
    expect(await refusal(moveOwnRenewal(db, paused.client, addDays(today, 50)))).toBe("move_paused");
    const moved = await member();
    await moveOwnRenewal(db, moved.client, addDays(today, 25));
    expect(await memberPauseInfo(db, moved.client)).toMatchObject({ data: { can_pause: false, reason: "date_moved" } });
    const p = await pauseOwnMembership(db, moved.client);
    expect(p.ok ? "allowed" : pauseErrorCode(p.error)).toBe("pause_date_moved");
    // Once the moved renewal has gone through, a pause is possible again.
    await undoOwnMove(db, moved.client);
    expect(await pauseOwnMembership(db, moved.client)).toMatchObject({ ok: true });
  });

  it("a plan switch waits for the new date", async () => {
    const m = await member();
    await switchOwnPlan(db, m.client, "regular");
    await moveOwnRenewal(db, m.client, addDays(today, 25));
    expect(await memberSwitchInfo(db, m.client)).toMatchObject({ data: { starts_on: addDays(today, 25), next: { plan: "regular" } } });
    await rpc(db, "akb_renew_memberships", { p_today: addDays(today, 25) });
    expect((await starts(m.membership))[1]).toEqual({ start: addDays(today, 25), due: addDays(today, 25), amount_pence: 6500 });
  });

  it("not on the day it's due, nor without an active membership; a restart keeps the moved date", async () => {
    const due = await member(28);
    expect(await refusal(moveOwnRenewal(db, due.client, addDays(today, 5)))).toBe("move_too_late");
    const m = await member();
    await moveOwnRenewal(db, m.client, addDays(today, 25));
    await rpc(db, "akb_set_membership_status", { p_membership: m.membership, p_status: "cancelled", p_on: today });
    expect(await refusal(moveOwnRenewal(db, m.client, addDays(today, 26)))).toBe("no_active_membership");
    expect(await refusal(undoOwnMove(db, m.client))).toBe("no_move");
    expect(await rpc(db, "akb_member_restart_membership", { p_client: m.client })).toEqual({ ok: true, data: addDays(today, 25) });
    expect(await memberMoveInfo(db, m.client)).toMatchObject({ data: { state: "moved" } });
  });

  it("the migration is safe to run again, keeps a moved date, and the public can't run it", async () => {
    const m = await member();
    await moveOwnRenewal(db, m.client, addDays(today, 25));
    await exec(readFileSync("supabase/migrations/20261229000000_akb_move_renewal.sql", "utf8"));
    expect(await memberMoveInfo(db, m.client)).toMatchObject({ data: { state: "moved", moved_to: addDays(today, 25) } });
    expect(await sql("select has_function_privilege('anon', 'public.akb_member_move_renewal(uuid,date)', 'execute') as anon, has_function_privilege('authenticated', 'public.akb_member_move_undo(uuid)', 'execute') as auth")).toEqual([{ anon: false, auth: false }]);
  });
});
