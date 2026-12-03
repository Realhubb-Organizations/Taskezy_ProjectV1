// Data Calling call results (migration 068).
//   Connected     -> Qualified / Unqualified (required)
//   Not Reachable -> Switch Off / Invalid Number / Never Responded / Out of Service (required)
//   Call Back, RNR -> no sub-status
// Same lists as the website's lib/callSubStatus.ts.

export const CALL_STATUSES = ["Connected", "Call Back", "RNR", "Not Reachable"] as const;
export type CallStatus = (typeof CALL_STATUSES)[number];

export const CONNECTED_SUB_STATUSES = ["Qualified", "Unqualified"] as const;
export const NOT_REACHABLE_SUB_STATUSES = ["Switch Off", "Invalid Number", "Never Responded", "Out of Service"] as const;
export const ALL_CALL_SUB_STATUSES = [...CONNECTED_SUB_STATUSES, ...NOT_REACHABLE_SUB_STATUSES] as const;

export function subStatusesFor(callStatus: string): readonly string[] {
  if (callStatus === "Connected") return CONNECTED_SUB_STATUSES;
  if (callStatus === "Not Reachable") return NOT_REACHABLE_SUB_STATUSES;
  return [];
}

/** Why this call status + sub-status pair can't be saved, or null when it's fine. */
export function callSubStatusProblem(callStatus: string, callSubStatus: string | null): string | null {
  const allowed = subStatusesFor(callStatus);
  if (allowed.length === 0) return callSubStatus ? `${callStatus} has no sub-status.` : null;
  if (!callSubStatus) return `Please pick a sub-status for ${callStatus}.`;
  return allowed.includes(callSubStatus) ? null : `"${callSubStatus}" is not a sub-status of ${callStatus}.`;
}
