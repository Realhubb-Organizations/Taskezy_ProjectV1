// Lead status rules — copied from the website's frontend/src/lib/leadStatusMapping.ts
// and lib/leadAssignment.ts so the app can never offer a change the website
// wouldn't. The server enforces the same rules again on its side.
import type { ApiLeadRow, ApiUserDirectoryEntry } from "./api";
import type { SessionUser } from "./helpers";
import { isHr } from "./viewOnlyAccess";

export type LeadStatus =
  | "New Lead" | "Revived Lead" | "RNR" | "Call Back" | "Dead Lead" | "Followup" | "EOI"
  | "Site Visit Scheduled" | "Site Visit Done" | "Low Budget" | "Other requirement" | "Broker"
  | "Booked" | "Cancelled" | "Different Location" | "Not Interested";

export const STATUS_TO_CODE: Record<LeadStatus, string> = {
  "New Lead": "NEW_LEAD", "Revived Lead": "REVIVED", "RNR": "RNR", "Call Back": "CALL_BACK",
  "Dead Lead": "DEAD_LEAD", "Followup": "FOLLOWUP", "EOI": "EOI", "Site Visit Scheduled": "SITE_VISIT_SCHEDULED",
  "Site Visit Done": "SITE_VISIT_DONE", "Low Budget": "LOW_BUDGET", "Other requirement": "OTHER_REQUIREMENT",
  "Broker": "BROKER", "Booked": "BOOKED", "Cancelled": "CANCELLED", "Different Location": "DIFFERENT_LOCATION",
  "Not Interested": "NOT_INTERESTED"
};

const CODE_TO_STATUS: Record<string, LeadStatus> = Object.fromEntries(
  Object.entries(STATUS_TO_CODE).map(([label, code]) => [code, label as LeadStatus])
);
export const statusOf = (code: string): LeadStatus => CODE_TO_STATUS[code] || "New Lead";

export const STATUS_OPTIONS: LeadStatus[] = [
  "New Lead", "Revived Lead", "RNR", "Call Back", "Followup", "EOI", "Site Visit Scheduled",
  "Site Visit Done", "Low Budget", "Other requirement", "Broker", "Booked",
  "Dead Lead", "Cancelled", "Different Location", "Not Interested"
];
const SYSTEM_ONLY: LeadStatus[] = ["Revived Lead"];

export const DEAD_LEAD_MIN_CALL_DAYS = 15;
// Website leadScheduler.ts — statuses where "Schedule Call" is offered.
export const CALL_SCHEDULE_STATUSES: LeadStatus[] = [
  "RNR", "Call Back", "Followup", "Site Visit Scheduled", "Site Visit Done", "Low Budget", "EOI", "Other requirement", "Different Location"
];
export const NO_GOING_BACK: LeadStatus[] = ["RNR", "Dead Lead", "Call Back"];
export const NO_GOING_BACK_HINT = "This lead has already reached Followup or Site Visit, so it can't go back to this status.";
export const STATUS_LOCKED_HINT = "Only the lead's owner, their manager or an admin can change its status";

const T: Record<LeadStatus, { allowed: LeadStatus[]; optional: LeadStatus[] }> = {
  "New Lead": { allowed: ["RNR", "Call Back", "Dead Lead", "Not Interested", "Followup", "Site Visit Scheduled", "Low Budget", "Other requirement", "Broker"], optional: ["Cancelled", "Different Location"] },
  "Revived Lead": { allowed: ["RNR", "Call Back", "Dead Lead", "Not Interested", "Followup", "Site Visit Scheduled", "Low Budget", "Other requirement", "Broker"], optional: ["Cancelled", "Different Location"] },
  "RNR": { allowed: ["Call Back", "Dead Lead", "Not Interested", "Followup", "Site Visit Scheduled", "Low Budget", "Other requirement", "Broker"], optional: ["Cancelled", "Different Location"] },
  "Call Back": { allowed: ["RNR", "Dead Lead", "Not Interested", "Followup", "Site Visit Scheduled", "Low Budget", "Other requirement", "Broker"], optional: ["Cancelled", "Different Location"] },
  "Dead Lead": { allowed: [], optional: [] },
  "Not Interested": { allowed: [], optional: [] },
  "Followup": { allowed: ["Dead Lead", "Not Interested", "EOI", "Site Visit Scheduled", "Low Budget", "Other requirement", "Broker"], optional: ["Cancelled", "Different Location"] },
  "EOI": { allowed: ["Site Visit Scheduled", "Low Budget", "Other requirement", "Broker", "Booked"], optional: ["Cancelled", "Different Location"] },
  "Site Visit Scheduled": { allowed: ["RNR", "Call Back", "Followup", "EOI", "Site Visit Done", "Low Budget", "Other requirement", "Broker"], optional: ["Cancelled", "Different Location"] },
  "Site Visit Done": { allowed: ["Followup", "EOI", "Site Visit Scheduled", "Low Budget", "Other requirement", "Broker"], optional: ["Cancelled", "Different Location"] },
  "Low Budget": { allowed: ["RNR", "Call Back", "Dead Lead", "Not Interested", "Followup", "EOI", "Site Visit Scheduled", "Broker"], optional: ["Cancelled", "Different Location"] },
  "Other requirement": { allowed: ["RNR", "Call Back", "Dead Lead", "Not Interested", "Followup", "EOI", "Site Visit Scheduled", "Low Budget", "Broker"], optional: ["Cancelled", "Different Location"] },
  "Broker": { allowed: ["Dead Lead", "Not Interested"], optional: ["Cancelled"] },
  "Booked": { allowed: [], optional: ["Cancelled"] },
  "Cancelled": { allowed: [], optional: [] },
  "Different Location": { allowed: ["RNR", "Call Back", "Dead Lead", "Not Interested", "Followup", "EOI", "Site Visit Scheduled", "Site Visit Done", "Low Budget", "Other requirement", "Broker"], optional: ["Cancelled"] }
};

/**
 * disabled + hint: greyed out (website withDeadLeadGate). needsConfirm: an
 * "Optional" step — the website asks "Move to …?" first (nextStatusOptions).
 */
export interface StatusChoice { status: LeadStatus; disabled: boolean; hint?: string; needsConfirm?: boolean }

/** Statuses this lead may move to, with the website's greyed-out rules applied. */
export function statusChoices(lead: ApiLeadRow, isAdmin: boolean): StatusChoice[] {
  const current = statusOf(lead.status_code);
  const pickable = STATUS_OPTIONS.filter(s => !SYSTEM_ONLY.includes(s));
  const rule = T[current];
  const list: LeadStatus[] = isAdmin
    ? pickable.filter(s => s !== current)
    : rule ? [...rule.allowed, ...rule.optional] : pickable;
  const callDays = Number(lead.dead_lead_call_days) || 0;
  return list.map(status => {
    const needsConfirm = rule?.optional.includes(status) ?? false;
    if (!isAdmin && lead.reached_followup_or_site_visit && NO_GOING_BACK.includes(status)) {
      return { status, disabled: true, hint: NO_GOING_BACK_HINT, needsConfirm };
    }
    if (!isAdmin && status === "Dead Lead" && callDays < DEAD_LEAD_MIN_CALL_DAYS) {
      const remaining = DEAD_LEAD_MIN_CALL_DAYS - callDays;
      return { status, disabled: true, hint: `Needs ${remaining} more calling day${remaining === 1 ? "" : "s"} (${callDays}/${DEAD_LEAD_MIN_CALL_DAYS}) before this lead can be marked Dead Lead.`, needsConfirm };
    }
    return { status, disabled: false, needsConfirm };
  });
}

/** Website rule: the lead's owner, the owner's manager, or an admin. */
export function canChangeLeadStatus(lead: ApiLeadRow, user: SessionUser, users: ApiUserDirectoryEntry[]): boolean {
  if (user.role === "ADMIN") return true;
  if (isHr(user)) return false; // view only, even on a lead still in their name
  const ownerId = lead.assigned_agent_id;
  if (!ownerId) return false;
  if (ownerId === user.id) return true;
  return users.find(u => u.id === ownerId)?.manager_id === user.id;
}

// Status pill colours — website statusBadgeClasses.
export function statusColors(status: string): { fg: string; bg: string } {
  switch (status) {
    case "Booked": return { fg: "#047857", bg: "#ECFDF5" };
    case "New Lead": return { fg: "#1D4ED8", bg: "#EFF6FF" };
    case "Revived Lead": return { fg: "#6D28D9", bg: "#F5F3FF" };
    case "Dead Lead": case "Cancelled": case "Not Interested": return { fg: "#B91C1C", bg: "#FEF2F2" };
    default: return STATUS_OPTIONS.includes(status as LeadStatus) ? { fg: "#B45309", bg: "#FFFBEB" } : { fg: "#334155", bg: "#F1F5F9" };
  }
}

// Status pill border — the "-200" border of website statusBadgeClasses.
export function statusBorder(status: string): string {
  switch (status) {
    case "Booked": return "#A7F3D0";
    case "New Lead": return "#BFDBFE";
    case "Revived Lead": return "#DDD6FE";
    case "Dead Lead": case "Cancelled": case "Not Interested": return "#FECACA";
    default: return STATUS_OPTIONS.includes(status as LeadStatus) ? "#FDE68A" : "#E2E8F0";
  }
}

// ---------- Activity History labels (website leadStatusMapping.ts deriveActivityTimeline) ----------
export interface TimelineEntry { log: { message: string; timestamp: string; user: string }; toLabel: string | null; fromLabel: string | null }

function resolveStatusLabel(raw: string): string {
  const byCode = CODE_TO_STATUS[raw.toUpperCase().replace(/\s+/g, "_")];
  return byCode ?? raw.replace(/_/g, " ").replace(/-/g, " ");
}
function deriveLogStateLabel(message: string): string | null {
  if (/^Lead (added|assigned|captured)/i.test(message)) return "Lead Captured";
  const m = message.match(/^Status changed to "(.+)"$/i);
  if (m) return resolveStatusLabel(m[1]);
  if (/^Reassigned\b/i.test(message)) return "Reassigned";
  return null;
}
/** Newest first; each entry knows the state before it, for "From → To". */
export function deriveActivityTimeline(logs: TimelineEntry["log"][]): TimelineEntry[] {
  const chronological = [...logs].sort((a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime());
  let previous: string | null = null;
  return chronological.map(log => {
    const toLabel = deriveLogStateLabel(log.message);
    const entry = { log, toLabel, fromLabel: previous };
    previous = toLabel ?? previous;
    return entry;
  }).reverse();
}
