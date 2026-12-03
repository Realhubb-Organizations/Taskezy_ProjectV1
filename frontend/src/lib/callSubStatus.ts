import type { Lead } from "@/context/AppContext";

// Data Calling call results (migration 068), same lists as the server's
// modules/leads/callResults.ts:
//   Connected     -> Qualified / Unqualified (required)
//   Not Reachable -> Switch Off / Invalid Number / Never Responded / Out of Service (required)
//   Call Back, RNR -> no sub-status
export const CALL_STATUS_OPTIONS = ["Connected", "Call Back", "RNR", "Not Reachable"] as const;
export type CallStatus = (typeof CALL_STATUS_OPTIONS)[number];

export type ConnectedSubStatus = "Qualified" | "Unqualified";
export type NotReachableSubStatus = "Switch Off" | "Invalid Number" | "Never Responded" | "Out of Service";
export type CallSubStatus = ConnectedSubStatus | NotReachableSubStatus;

export const CALL_SUB_STATUS_OPTIONS: ConnectedSubStatus[] = ["Qualified", "Unqualified"];
export const NOT_REACHABLE_SUB_STATUS_OPTIONS: NotReachableSubStatus[] = ["Switch Off", "Invalid Number", "Never Responded", "Out of Service"];

/** The sub-statuses an agent must pick from for this call status (empty = none). */
export function subStatusOptionsFor(callStatus: string | undefined | null): CallSubStatus[] {
  if (callStatus === "Connected") return CALL_SUB_STATUS_OPTIONS;
  if (callStatus === "Not Reachable") return NOT_REACHABLE_SUB_STATUS_OPTIONS;
  return [];
}

// Qualified / Unqualified of a Connected call. Every Qualified / Not
// Qualified count, filter and badge reads it from here.
export function callSubStatusOf(lead: Pick<Lead, "callStatus" | "callSubStatus">): ConnectedSubStatus | null {
  return lead.callStatus === "Connected" && (lead.callSubStatus === "Qualified" || lead.callSubStatus === "Unqualified") ? lead.callSubStatus : null;
}

/** The sub-status that belongs to the lead's current call status (Connected or Not Reachable), or null. */
export function anySubStatusOf(lead: Pick<Lead, "callStatus" | "callSubStatus">): CallSubStatus | null {
  const sub = lead.callSubStatus ?? null;
  return sub && subStatusOptionsFor(lead.callStatus).includes(sub) ? sub : null;
}

export const isQualifiedCall = (lead: Pick<Lead, "callStatus" | "callSubStatus">) => callSubStatusOf(lead) === "Qualified";
export const isUnqualifiedCall = (lead: Pick<Lead, "callStatus" | "callSubStatus">) => callSubStatusOf(lead) === "Unqualified";

/** "NC3" for an RNR lead the current agent has called 3 times; "" otherwise. */
export function ncLabel(lead: Pick<Lead, "callStatus" | "rnrCallCount">): string {
  return lead.callStatus === "RNR" && lead.rnrCallCount ? `NC${lead.rnrCallCount}` : "";
}

/**
 * Old values from before migration 068, still found in deleted-lead and
 * missed-record snapshots: Called -> RNR, Wrong Number -> Not Reachable · Invalid Number.
 */
export function normalizeCallResult(callStatus: string | null | undefined, callSubStatus: string | null | undefined): { callStatus?: CallStatus; callSubStatus?: CallSubStatus } {
  if (callStatus === "Called") return { callStatus: "RNR" };
  if (callStatus === "Wrong Number") return { callStatus: "Not Reachable", callSubStatus: "Invalid Number" };
  const status = CALL_STATUS_OPTIONS.find(s => s === callStatus);
  if (!status) return {};
  const sub = subStatusOptionsFor(status).find(s => s === callSubStatus);
  return { callStatus: status, callSubStatus: sub };
}
