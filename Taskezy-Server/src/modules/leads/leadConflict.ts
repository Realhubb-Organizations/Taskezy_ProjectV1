// Two people saving the same lead at the same moment (API_LOAD_REDUCTION_PLAN.md, Step 13).
//
// 1. A save checks its rules against the lead it read, then, inside its
//    transaction, claimLead() holds the lead only if it still has those
//    values. If another save got in between, this one starts over once with
//    fresh data, so the rules are always checked against what it replaces.
//    No second pool connection is held while waiting, so many saves at once
//    can't use up the pool.
// 2. Apps that send what the person saw (expectedStatus, expectedNote, …) get
//    a clear refusal when someone else changed it meanwhile, instead of
//    silently replacing that change. Older apps that don't send it keep
//    working as before, with protection 1 only.
import type { PoolClient } from "pg";
import { query } from "../../db/pool";
import { ApiError } from "../../utils/ApiError";

/** Lead columns a save can be checked against. A fixed list: they go into SQL as column names. */
export type GuardedColumn =
  | "status_code" | "call_status" | "call_sub_status" | "source" | "notes"
  | "assigned_agent_id" | "property_id" | "data_calling_property_id";

/** Inside a save's transaction: the lead no longer has the values the save was checked against. */
export class LeadChangedMeanwhile extends Error {}

const LEAD_CHANGED = "LEAD_CHANGED";

/**
 * Holds the lead until the transaction ends, but only if it still has `seen`.
 * Postgres re-reads a row another transaction just changed before matching
 * it, so of two saves racing on one lead only one can pass with old values.
 */
export async function claimLead(
  client: PoolClient,
  leadId: string,
  seen: Partial<Record<GuardedColumn, string | null | undefined>>
): Promise<void> {
  const params: unknown[] = [leadId];
  const conditions = (Object.keys(seen) as GuardedColumn[]).map(column => {
    params.push(seen[column] ?? null);
    return `AND ${column}::text IS NOT DISTINCT FROM $${params.length}::text`;
  });
  const { rowCount } = await client.query(`SELECT 1 FROM leads WHERE id = $1 ${conditions.join(" ")} FOR UPDATE`, params);
  if (!rowCount) throw new LeadChangedMeanwhile();
}

/** Runs a save; if the lead changed between its checks and its write, runs it once more with fresh data. */
export async function saveWithRetry<T>(save: () => Promise<T>): Promise<T> {
  try {
    return await save();
  } catch (err) {
    if (!(err instanceof LeadChangedMeanwhile)) throw err;
  }
  try {
    return await save();
  } catch (err) {
    if (err instanceof LeadChangedMeanwhile) {
      throw new ApiError(409, leadChangedMessage("changed", null), LEAD_CHANGED);
    }
    throw err;
  }
}

const tidy = (v: string | null | undefined) => (v ?? "").trim();

/**
 * `expected`: what the person saw (undefined when their app doesn't send it).
 * "already-done": someone else already made exactly this change.
 */
export function compareWithSeen(
  expected: string | null | undefined,
  current: string | null | undefined,
  wanted: string | null | undefined
): "go" | "already-done" | "changed" {
  if (expected === undefined) return "go";
  if (tidy(current) === tidy(expected)) return "go";
  if (tidy(current) === tidy(wanted)) return "already-done";
  return "changed";
}

export function leadChangedMessage(what: string, who: string | null): string {
  return `This lead was just ${what} by ${who || "someone else"}. Please check and try again.`;
}

/**
 * The refusal for "someone else changed it meanwhile", naming whoever made the
 * lead's latest change. That can be the caller's own login on another device
 * (Super Admin is shared by several people), so the caller isn't skipped.
 */
export async function leadChangedError(leadId: string, what: string): Promise<ApiError> {
  const { rows } = await query<{ name: string | null }>(
    `SELECT user_name_snapshot AS name FROM lead_logs WHERE lead_id = $1 ORDER BY created_at DESC LIMIT 1`,
    [leadId]
  );
  return new ApiError(409, leadChangedMessage(what, rows[0]?.name ?? null), LEAD_CHANGED);
}
