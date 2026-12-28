import { rpc, type Db, type DbError, type DbResult } from "./coach/db";

/**
 * A member moving their payment date (owner, 2026-12-28; migration
 * 20261229000000, where the rules are written down): the next renewal goes 1
 * to 14 days later, once every 3 months, and every period after is counted
 * from it. Server only.
 */

/** As in the migration, for the wording. */
export const MOVE_MAX_DAYS = 14;
export const MOVE_EVERY_MONTHS = 3;

export type MoveBlock = "no_membership" | "move_active" | "pause_active" | "too_late" | "too_soon";

export interface MoveInfo {
  state: "none" | "moved";
  can_move: boolean;
  /** Why they can't move it now. */
  reason?: MoveBlock;
  /** They can move it: the renewal as it stands, and the latest day it can go to. */
  renews_on?: string;
  latest?: string;
  /** Too soon: the first day they can move it again. */
  next_allowed_on?: string;
  /** Moved and still to come. */
  moved_from?: string;
  moved_to?: string;
  can_undo?: boolean;
}

export const memberMoveInfo = (db: Db, clientId: string): Promise<DbResult<MoveInfo>> => rpc<MoveInfo>(db, "akb_member_move_info", { p_client: clientId });

export interface MoveResult {
  moved_from: string;
  moved_to: string;
  plan_name: string;
}

/** Moves the renewal. The database checks the date against the rules. */
export function moveOwnRenewal(db: Db, clientId: string, to: string): Promise<DbResult<MoveResult>> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(to) || Number.isNaN(Date.parse(to)) || new Date(to).toISOString().slice(0, 10) !== to) {
    return Promise.resolve({ ok: false, error: { kind: "rule", code: "date", rule: "move_date" } });
  }
  return rpc<MoveResult>(db, "akb_member_move_renewal", { p_client: clientId, p_to: to });
}

export interface MoveUndoResult {
  renews_on: string;
  plan_name: string;
}

export const undoOwnMove = (db: Db, clientId: string): Promise<DbResult<MoveUndoResult>> => rpc<MoveUndoResult>(db, "akb_member_move_undo", { p_client: clientId });

const REASONS = new Set<string>(["no_active_membership", "move_active", "move_paused", "move_too_late", "move_too_soon", "move_date", "move_undo_late", "no_move"]);

/** The ?error= code for a refusal, one of the account's messages. */
export function moveErrorCode(error: DbError): string {
  if (error.kind === "rule" && error.rule && REASONS.has(error.rule)) return error.rule;
  return "failed";
}
