import { membershipPlans, type MembershipPlan } from "@/content/memberships";
import { rpc, type Db, type DbError, type DbResult } from "./coach/db";

/**
 * A member switching plan (owner, 2026-12-28; migration 20261228000000, where
 * the rules are written down): the new plan, price and credits start with
 * their next period, nothing is taken on the day, and it can be undone until
 * then. Server only.
 */

export interface NextPlan {
  plan: MembershipPlan["id"];
  plan_name: string;
  price_pence: number;
  credits: number;
}

export interface SwitchInfo {
  can_switch: boolean;
  plan: MembershipPlan["id"] | null;
  /** The first day a switch takes effect. */
  starts_on: string | null;
  /** The plan waiting to start, if they've switched. */
  next: NextPlan | null;
}

export const memberSwitchInfo = (db: Db, clientId: string): Promise<DbResult<SwitchInfo>> => rpc<SwitchInfo>(db, "akb_member_switch_info", { p_client: clientId });

export interface SwitchResult {
  starts_on: string;
  from_name: string;
  plan_name: string;
  price_pence: number;
  credits: number;
}

/** Books the switch. The plan's price and credits come from content, never from the form. */
export function switchOwnPlan(db: Db, clientId: string, planId: string): Promise<DbResult<SwitchResult>> {
  const plan = membershipPlans.find((p) => p.id === planId);
  if (!plan) return Promise.resolve({ ok: false, error: { kind: "invalid", code: "plan" } });
  return rpc<SwitchResult>(db, "akb_member_switch_plan", {
    p_client: clientId,
    p_plan: plan.id,
    p_plan_name: plan.name,
    p_price_pence: plan.priceGbp * 100,
    p_credits: plan.credits,
  });
}

export interface SwitchUndoResult {
  /** The plan they stay on. */
  plan_name: string;
  price_pence: number;
  renews_on: string;
}

export const undoOwnSwitch = (db: Db, clientId: string): Promise<DbResult<SwitchUndoResult>> => rpc<SwitchUndoResult>(db, "akb_member_switch_undo", { p_client: clientId });

const REASONS = new Set<string>(["no_active_membership", "same_plan", "no_switch"]);

/** The ?error= code for a refusal, one of the account's messages. */
export function switchErrorCode(error: DbError): string {
  if (error.kind === "rule" && error.rule && REASONS.has(error.rule)) return error.rule;
  return "failed";
}
