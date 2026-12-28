import { readFileSync } from "node:fs";
import { beforeAll, describe, expect, it } from "vitest";
import { pauseOwnMembership } from "../membership-pause";
import { memberSwitchInfo, switchErrorCode, switchOwnPlan, undoOwnSwitch } from "../membership-switch";
import { rpc, type Db } from "./db";
import { testDb } from "./test-support";
import { addDays, londonToday } from "./time";

/** A member switching plan (owner, 2026-12-28; migration 20261228000000) against the real schema. */

let db: Db;
let sql: (q: string, p?: unknown[]) => Promise<Record<string, unknown>[]>;
let exec: (script: string) => Promise<void>;
let n = 0;
const today = londonToday();

beforeAll(async () => {
  ({ db, sql, exec } = await testDb());
}, 60_000);

/** A Starter member whose current period began `daysAgo` days ago. */
async function member(daysAgo = 10) {
  n += 1;
  const [c] = await sql("insert into akb_clients (full_name, email, status) values ($1, $2, 'active') returning id", [`Switch ${n}`, `switch${n}@example.com`]);
  const [m] = await sql("select akb_start_membership($1, 'starter', 'Starter', 4000, 4, $2::date) as id", [c.id, addDays(today, -daysAgo)]);
  return { client: String(c.id), membership: String(m.id) };
}
const row = async (id: string) => (await sql("select plan, plan_name, price_pence, credits, status, next_plan, next_plan_name, next_price_pence, next_credits, next_period_on::text as next from akb_memberships where id = $1", [id]))[0];
const periods = (id: string) =>
  sql("select p.period_start::text as start, p.credits, c.amount_pence, c.description from akb_membership_periods p join akb_charges c on c.id = p.charge_id where p.membership_id = $1 order by p.period_start", [id]);
const none = { next_plan: null, next_plan_name: null, next_price_pence: null, next_credits: null };

describe("switching plan", () => {
  it("leaves this period alone, then renews on the new plan, price and credits", async () => {
    const m = await member();
    expect(await memberSwitchInfo(db, m.client)).toEqual({ ok: true, data: { can_switch: true, plan: "starter", starts_on: addDays(today, 18), next: null } });
    expect(await switchOwnPlan(db, m.client, "regular")).toEqual({ ok: true, data: { starts_on: addDays(today, 18), from_name: "Starter", plan_name: "Regular", price_pence: 6500, credits: 8 } });
    expect(await row(m.membership)).toMatchObject({ plan: "starter", price_pence: 4000, credits: 4, next_plan: "regular" });
    expect(await memberSwitchInfo(db, m.client)).toMatchObject({ data: { starts_on: addDays(today, 18), next: { plan: "regular", plan_name: "Regular", price_pence: 6500, credits: 8 } } });

    await rpc(db, "akb_renew_memberships", { p_today: addDays(today, 17) });
    expect(await periods(m.membership)).toHaveLength(1);
    // The day it starts, and again the same day: one new period.
    await rpc(db, "akb_renew_memberships", { p_today: addDays(today, 18) });
    await rpc(db, "akb_renew_memberships", { p_today: addDays(today, 18) });
    const made = await periods(m.membership);
    expect(made).toHaveLength(2);
    expect(made[0]).toMatchObject({ credits: 4, amount_pence: 4000 });
    expect(made[1]).toMatchObject({ start: addDays(today, 18), credits: 8, amount_pence: 6500 });
    expect(made[1].description).toMatch(/^Regular membership/);
    expect(await row(m.membership)).toMatchObject({ plan: "regular", plan_name: "Regular", price_pence: 6500, credits: 8, ...none });
    // And it stays on it.
    await rpc(db, "akb_renew_memberships", { p_today: addDays(today, 46) });
    expect((await periods(m.membership))[2]).toMatchObject({ credits: 8, amount_pence: 6500 });
  });

  it("can be changed or undone before it starts, but not after", async () => {
    const m = await member();
    await switchOwnPlan(db, m.client, "regular");
    expect(await switchOwnPlan(db, m.client, "dedicated")).toMatchObject({ ok: true, data: { plan_name: "Dedicated" } });
    expect(await row(m.membership)).toMatchObject({ next_plan: "dedicated", next_price_pence: 8500, next_credits: 12 });
    expect(await undoOwnSwitch(db, m.client)).toEqual({ ok: true, data: { plan_name: "Starter", price_pence: 4000, renews_on: addDays(today, 18) } });
    expect(await row(m.membership)).toMatchObject({ plan: "starter", ...none });
    expect(await undoOwnSwitch(db, m.client)).toMatchObject({ ok: false, error: { rule: "no_switch" } });
    await rpc(db, "akb_renew_memberships", { p_today: addDays(today, 18) });
    expect((await periods(m.membership))[1]).toMatchObject({ credits: 4, amount_pence: 4000 });
  });

  it("records a double tap once", async () => {
    const m = await member();
    await switchOwnPlan(db, m.client, "regular");
    await switchOwnPlan(db, m.client, "regular");
    expect(await sql("select 1 from akb_events where entity_id = $1 and action = 'plan_switch_booked'", [m.membership])).toHaveLength(1);
  });

  it("a renewal due today but not made yet stays on the old plan", async () => {
    const m = await member(28);
    expect(await memberSwitchInfo(db, m.client)).toMatchObject({ data: { starts_on: addDays(today, 28) } });
    expect(await switchOwnPlan(db, m.client, "regular")).toMatchObject({ ok: true, data: { starts_on: addDays(today, 28) } });
    expect((await periods(m.membership))[1]).toMatchObject({ start: today, credits: 4, amount_pence: 4000 });
  });

  it("once the next period is set up early (Direct Debit), starts with the one after", async () => {
    const m = await member(24); // next period on +4, already set up
    await rpc(db, "akb_membership_ensure_periods", { p_membership: m.membership, p_through: addDays(today, 6) });
    expect(await switchOwnPlan(db, m.client, "regular")).toMatchObject({ ok: true, data: { starts_on: addDays(today, 32) } });
    expect((await periods(m.membership))[1]).toMatchObject({ credits: 4, amount_pence: 4000 });
  });

  it("waits for a pause to end", async () => {
    const m = await member();
    await switchOwnPlan(db, m.client, "regular");
    expect(await pauseOwnMembership(db, m.client)).toMatchObject({ ok: true });
    expect(await memberSwitchInfo(db, m.client)).toMatchObject({ data: { starts_on: addDays(today, 46), next: { plan: "regular" } } });
    await rpc(db, "akb_renew_memberships", { p_today: addDays(today, 46) });
    expect((await periods(m.membership))[1]).toMatchObject({ start: addDays(today, 46), credits: 8, amount_pence: 6500 });
  });

  it("cancelling drops the switch, so restarting is on the old plan", async () => {
    const m = await member();
    await switchOwnPlan(db, m.client, "regular");
    await rpc(db, "akb_set_membership_status", { p_membership: m.membership, p_status: "cancelled", p_on: today });
    expect(await row(m.membership)).toMatchObject({ status: "cancelled", plan: "starter", ...none });
    expect(await memberSwitchInfo(db, m.client)).toMatchObject({ data: { can_switch: false } });
    expect(await switchOwnPlan(db, m.client, "regular")).toMatchObject({ ok: false, error: { rule: "no_active_membership" } });
  });

  it("refuses the plan they're on and a plan that isn't published", async () => {
    const m = await member();
    const same = await switchOwnPlan(db, m.client, "starter");
    expect(same.ok ? "" : switchErrorCode(same.error)).toBe("same_plan");
    const unknown = await switchOwnPlan(db, m.client, "free");
    expect(unknown.ok ? "" : switchErrorCode(unknown.error)).toBe("failed");
    expect(await row(m.membership)).toMatchObject({ plan: "starter", ...none });
  });

  it("the migration is safe to run again and keeps a waiting switch", async () => {
    const m = await member();
    await switchOwnPlan(db, m.client, "regular");
    await exec(readFileSync("supabase/migrations/20261228000000_akb_switch_plan.sql", "utf8"));
    expect(await row(m.membership)).toMatchObject({ plan: "starter", next_plan: "regular" });
  });
});
