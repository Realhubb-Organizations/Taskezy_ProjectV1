// Data Calling rules, copied from the website so the phone shows the same
// numbers and offers the same choices:
//   lib/callSubStatus.ts, lib/dataCallingResults.ts, lib/followups.ts,
//   lib/leadAssignment.ts, lib/callTrigger.ts (WhatsApp text) and
//   app/(app)/dashboard/crm/data-calling/page.tsx.
import { useSyncExternalStore } from "react";
import type { ApiUserDirectoryEntry } from "./api";
import type { ApiDeletedDataCallingLead, DcLeadRow } from "./apiDataCalling";
import { fullName } from "./directory";
import { CustomRange, SessionUser, toYMD } from "./helpers";
import { statusOf, type LeadStatus } from "./leadStatus";

// ---------- Call results (lib/callSubStatus.ts) ----------

export const CALL_STATUS_OPTIONS = ["Connected", "Call Back", "RNR", "Not Reachable"] as const;
export type CallStatus = (typeof CALL_STATUS_OPTIONS)[number];
export type ConnectedSubStatus = "Qualified" | "Unqualified";
export type NotReachableSubStatus = "Switch Off" | "Invalid Number" | "Never Responded" | "Out of Service";
export type CallSubStatus = ConnectedSubStatus | NotReachableSubStatus;

export const CALL_SUB_STATUS_OPTIONS: ConnectedSubStatus[] = ["Qualified", "Unqualified"];
export const NOT_REACHABLE_SUB_STATUS_OPTIONS: NotReachableSubStatus[] = ["Switch Off", "Invalid Number", "Never Responded", "Out of Service"];

export function subStatusOptionsFor(callStatus: string | undefined | null): CallSubStatus[] {
  if (callStatus === "Connected") return CALL_SUB_STATUS_OPTIONS;
  if (callStatus === "Not Reachable") return NOT_REACHABLE_SUB_STATUS_OPTIONS;
  return [];
}

/** Old values from before migration 068: Called -> RNR, Wrong Number -> Not Reachable · Invalid Number. */
export function normalizeCallResult(callStatus: string | null | undefined, callSubStatus: string | null | undefined): { callStatus?: CallStatus; callSubStatus?: CallSubStatus } {
  if (callStatus === "Called") return { callStatus: "RNR" };
  if (callStatus === "Wrong Number") return { callStatus: "Not Reachable", callSubStatus: "Invalid Number" };
  const status = CALL_STATUS_OPTIONS.find(s => s === callStatus);
  if (!status) return {};
  const sub = subStatusOptionsFor(status).find(s => s === callSubStatus);
  return { callStatus: status, callSubStatus: sub };
}

// ---------- One lead, as the Data Calling page reads it ----------

export interface DcLead {
  id: string;
  name: string;
  phone: string;
  email: string;
  status: LeadStatus;
  source?: string;
  subSource?: string;
  assignedAgent?: string;
  assignedAgentId?: string;
  isUnassignedInSystem: boolean;
  callStatus?: CallStatus;
  callSubStatus?: CallSubStatus;
  callStatusAt?: string;
  createdAt?: string;
  rnrCallCount?: number;
  /** dcPropertyOf: the lead's Data Calling property, else its main one. */
  property?: string;
  /** For the WhatsApp sign-off — the website's lead.property (main property first). */
  mainProperty?: string;
  notes?: string;
  taskDueAt?: string;
  missedTaskCount?: number;
  uploadedByName?: string;
  removedFromDataCalling: boolean;
  /** Revived by a fresh enquiry (website Lead.revivedAt). */
  revivedAt?: string;
  /** Deleted lead counted in the analytics only — can't be opened. */
  deletedFromDataCalling?: boolean;
  /** The server row (for the shared lead sheets); missing for deleted leads. */
  row?: DcLeadRow;
}

export function toDcLead(row: DcLeadRow): DcLead {
  return {
    id: row.id,
    name: row.name,
    phone: row.phone,
    email: row.email || "",
    status: statusOf(row.status_code),
    isUnassignedInSystem: row.status_code === "UNASSIGNED",
    source: row.source || undefined,
    subSource: row.sub_source || undefined,
    assignedAgent: row.assigned_agent_name || undefined,
    assignedAgentId: row.assigned_agent_id || undefined,
    ...normalizeCallResult(row.call_status, row.call_sub_status),
    callStatusAt: row.call_status_at || undefined,
    createdAt: row.created_at,
    rnrCallCount: row.rnr_call_count != null ? Number(row.rnr_call_count) || undefined : undefined,
    property: row.data_calling_property_name || row.property_name || undefined,
    mainProperty: row.property_name || row.data_calling_property_name || undefined,
    notes: row.notes || undefined,
    taskDueAt: row.task_due_at ?? undefined,
    missedTaskCount: row.missed_task_count,
    uploadedByName: row.uploaded_by_name || undefined,
    removedFromDataCalling: !!row.removed_from_data_calling_at,
    revivedAt: row.revived_at || undefined,
    row
  };
}

/** A deleted Data Calling lead, for the analytics only — counted as it was when deleted. */
export function deletedToDcLead(r: ApiDeletedDataCallingLead): DcLead {
  return {
    id: r.id,
    name: r.name ?? "—",
    phone: "",
    email: "",
    status: statusOf(r.status_code ?? "NEW_LEAD"),
    isUnassignedInSystem: false,
    assignedAgent: r.assigned_agent_name ?? undefined,
    assignedAgentId: r.assigned_agent_id ?? undefined,
    source: r.source ?? undefined,
    subSource: r.sub_source ?? undefined,
    ...normalizeCallResult(r.call_status, r.call_sub_status),
    callStatusAt: r.call_status_at ?? undefined,
    createdAt: r.created_at ?? undefined,
    removedFromDataCalling: false,
    deletedFromDataCalling: true
  };
}

type CallPart = Pick<DcLead, "callStatus" | "callSubStatus">;

export function callSubStatusOf(lead: CallPart): ConnectedSubStatus | null {
  return lead.callStatus === "Connected" && (lead.callSubStatus === "Qualified" || lead.callSubStatus === "Unqualified") ? lead.callSubStatus : null;
}
export function anySubStatusOf(lead: CallPart): CallSubStatus | null {
  const sub = lead.callSubStatus ?? null;
  return sub && subStatusOptionsFor(lead.callStatus).includes(sub) ? sub : null;
}
export const isQualifiedCall = (l: CallPart) => callSubStatusOf(l) === "Qualified";
export const isUnqualifiedCall = (l: CallPart) => callSubStatusOf(l) === "Unqualified";
/** Called, but not Connected + Qualified (lib/dataCallingResults.ts). */
export const isCallNotQualified = (l: CallPart) => !!l.callStatus && !isQualifiedCall(l);
/** "NC3" for an RNR lead the current agent has called 3 times. */
export const ncLabel = (l: Pick<DcLead, "callStatus" | "rnrCallCount">) => (l.callStatus === "RNR" && l.rnrCallCount ? `NC${l.rnrCallCount}` : "");
/** When a result counts: the day its call status was set, else the upload day. */
export const callResultAt = (l: Pick<DcLead, "callStatusAt" | "createdAt">) => l.callStatusAt || l.createdAt;

/** "Connected · Qualified" — shown instead of the lead status in the lists. */
export function callResultLabel(l: CallPart): string {
  if (!l.callStatus) return "—";
  const sub = anySubStatusOf(l);
  return sub ? `${l.callStatus} · ${sub}` : l.callStatus;
}
const CALL_RESULT_ORDER = [
  "Connected · Qualified", "Connected · Unqualified", "Connected", "Call Back", "RNR",
  ...NOT_REACHABLE_SUB_STATUS_OPTIONS.map(r => `Not Reachable · ${r}`), "Not Reachable", "—"
];
export function callResultOptionsOf(leads: CallPart[]): string[] {
  const present = new Set(leads.map(callResultLabel));
  return CALL_RESULT_ORDER.filter(r => present.has(r));
}

// ---------- Date ranges (page.tsx dateInRange) ----------

export type RangeKey = "today" | "yesterday" | "week" | "month" | "all" | "custom";

export function dateInRange(dateStr: string | undefined, range: RangeKey, now: Date, custom: { start: string; end: string } | null): boolean {
  if (!dateStr) return false;
  const d = new Date(dateStr);
  if (isNaN(d.getTime())) return false;
  if (range === "all") return true;
  if (range === "custom") {
    if (!custom) return true;
    const day = toYMD(d);
    return day >= custom.start && day <= custom.end;
  }
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  if (range === "today") return d.toDateString() === now.toDateString();
  if (range === "yesterday") {
    const y = new Date(startOfToday);
    y.setDate(y.getDate() - 1);
    return d.toDateString() === y.toDateString();
  }
  if (range === "week") {
    const weekAgo = new Date(startOfToday);
    weekAgo.setDate(weekAgo.getDate() - 6);
    return d >= weekAgo;
  }
  return d.getMonth() === now.getMonth() && d.getFullYear() === now.getFullYear();
}

// ---------- Calls Made (call days) ----------

export type CallDay = [string, string, string];
/** Different leads called per day — a lead called twice on one day counts once. */
export const countLeadDays = (rows: CallDay[]) => new Set(rows.map(([leadId, , day]) => `${leadId}|${day}`)).size;
/** Different leads called — each lead once. */
export const countLeads = (rows: CallDay[]) => new Set(rows.map(([leadId]) => leadId)).size;
export function calledLeads(rows: CallDay[], from: DcLead[]): DcLead[] {
  const ids = new Set(rows.map(([leadId]) => leadId));
  return from.filter(l => ids.has(l.id));
}

// ---------- Performance rows (lib/dataCallingResults.ts) ----------

export interface PerformanceRow {
  name: string;
  totalLeads: number;
  callsMade: number;
  uniqueCallsMade?: number;
  connected: number;
  qualifiedLeads: number;
  unqualifiedLeads: number;
  rnr: number;
  siteVisits: number;
  qualificationRate: string;
}

export const qualificationRate = (qualified: number, uniqueCallsMade: number): string =>
  uniqueCallsMade > 0 ? `${((qualified / uniqueCallsMade) * 100).toFixed(1)}%` : "0.0%";

export const withCallsMade = (row: PerformanceRow, callsMade: number, uniqueCallsMade: number): PerformanceRow =>
  ({ ...row, callsMade, uniqueCallsMade, qualificationRate: qualificationRate(row.qualifiedLeads, uniqueCallsMade) });

const isSiteVisit = (l: DcLead) => l.status === "Site Visit Scheduled" || l.status === "Site Visit Done";

export function computePerformanceRows(uploaded: DcLead[], called: DcLead[], groupBy: (l: DcLead) => string | undefined): PerformanceRow[] {
  const groups = new Map<string, { uploaded: DcLead[]; called: DcLead[] }>();
  const add = (list: DcLead[], kind: "uploaded" | "called") => list.forEach(l => {
    const key = groupBy(l);
    if (!key) return;
    const g = groups.get(key) ?? { uploaded: [], called: [] };
    g[kind].push(l);
    groups.set(key, g);
  });
  add(uploaded, "uploaded");
  add(called, "called");
  return Array.from(groups.entries()).map(([name, g]) => {
    const qualifiedLeads = g.called.filter(isQualifiedCall).length;
    return {
      name,
      totalLeads: g.uploaded.length,
      callsMade: 0,
      connected: g.called.filter(l => l.callStatus === "Connected").length,
      qualifiedLeads,
      unqualifiedLeads: g.called.filter(isCallNotQualified).length,
      rnr: g.called.filter(l => l.callStatus === "RNR").length,
      siteVisits: g.uploaded.filter(isSiteVisit).length,
      qualificationRate: qualificationRate(qualifiedLeads, 0)
    };
  }).sort((a, b) => b.totalLeads - a.totalLeads);
}

export { isSiteVisit };

// ---------- Next Call Date (lib/followups.ts + NextCallCell) ----------

const TASK_GRACE_MS = 10 * 60_000;
export interface NextCall { at: Date; overdue: boolean; due: boolean }
export function nextCallFor(taskDueAt: string | undefined, now = Date.now()): NextCall | null {
  if (!taskDueAt) return null;
  const at = new Date(taskDueAt);
  if (isNaN(at.getTime())) return null;
  const overdue = at.getTime() + TASK_GRACE_MS < now;
  return { at, overdue, due: !overdue && at.getTime() <= now };
}
export const formatFollowupDate = (d: Date) => d.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
export const formatFollowupTime = (d: Date) => d.toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" });

// ---------- Who may do what (lib/leadAssignment.ts) ----------

/** Owner, the owner's manager, or an admin — same rule as the server. */
export function canEditCallStatus(lead: DcLead, user: SessionUser, users: ApiUserDirectoryEntry[]): boolean {
  if (user.role === "ADMIN") return true;
  const ownerId = lead.assignedAgentId ?? users.find(u => fullName(u) === lead.assignedAgent)?.id;
  if (!ownerId) return false;
  if (ownerId === user.id) return true;
  return users.find(u => u.id === ownerId)?.manager_id === user.id;
}

/** Admins: any lead. Managers: their own or their direct reports' leads. Agents: never. */
export function canReassignThisLead(lead: DcLead, user: SessionUser, users: ApiUserDirectoryEntry[]): boolean {
  if (user.role === "ADMIN") return true;
  if (user.roleType !== "Manager") return false;
  if (lead.assignedAgent === user.name) return true;
  return users.find(u => fullName(u) === lead.assignedAgent)?.manager_id === user.id;
}

export function isLeadAssignableUser(u: ApiUserDirectoryEntry): boolean {
  if (u.status === "INACTIVE") return false;
  if (u.role === "AGENT") return !u.department || u.department === "SALES";
  return u.role === "ADMIN" && u.department === "SALES";
}

export const STATUS_LOCKED_HINT = "Only the lead's owner, their manager or an admin can change its status";

// ---------- WhatsApp (lib/callTrigger.ts) ----------

export function leadWhatsAppMessage(leadName: string, senderName?: string | null, property?: string | null): string {
  const firstName = leadName.trim().split(/\s+/)[0] || leadName;
  const sender = senderName?.trim().split(/\s+/)[0];
  const project = property?.trim();
  const hasProject = !!project && !["—", "-", "Not set", "Unassigned"].includes(project);
  const signOff = [sender, hasProject ? project : null].filter(Boolean).join(", ");
  return [
    `Hello ${firstName},`,
    "Thank you for showing interest in our property listings!",
    "We noticed that you recently enquired about some properties and would love to help you find the right one.",
    "Could you please share a few more details about your requirements, such as your preferred location, budget, property type, and any specific preferences? This will help us suggest the most suitable options for you.",
    "Looking forward to assisting you!",
    ...(signOff ? [`— ${signOff}`] : [])
  ].join("\n");
}

export function whatsAppNumber(phone: string): string {
  const digits = phone.replace(/[^0-9]/g, "");
  return /^[6-9]\d{9}$/.test(digits) ? `91${digits}` : digits;
}

// ---------- Working hours (lib/workingHours.ts) ----------
export const WORKING_HOURS_LABEL = "9:00 AM – 9:00 PM";
export function isOutsideWorkingHours(time: string): boolean {
  const m = /^(\d{1,2}):(\d{2})/.exec(time.trim());
  if (!m) return false;
  const minutes = Number(m[1]) * 60 + Number(m[2]);
  return minutes < 9 * 60 || minutes >= 21 * 60;
}

// ---------- Website AppContext `leads` rule (also server ON_LEADS_PAGE_SQL) ----------

/** A Data Calling lead also shows in Leads once revived or Connected · Qualified, and never a Bulk Upload. */
export const isOnLeadsPage = (l: DcLead) =>
  l.source !== "Bulk Upload" && (!l.subSource || !!l.revivedAt || (l.callStatus === "Connected" && l.callSubStatus === "Qualified"));

// ---------- One date range for both Data Calling tabs (website appliedCustomRange) ----------
// The list's toolbar date and the Analytics date are the same value on the
// website, so switching tabs keeps it. Kept here for the app session.

export interface DcSharedRange { range: RangeKey; custom: CustomRange | null }
let sharedRange: DcSharedRange = { range: "all", custom: null };
const rangeListeners = new Set<() => void>();
const subscribeRange = (fn: () => void) => { rangeListeners.add(fn); return () => { rangeListeners.delete(fn); }; };
export function setDcSharedRange(next: DcSharedRange) {
  sharedRange = next;
  rangeListeners.forEach(fn => fn());
}
export function useDcSharedRange(): [DcSharedRange, (next: DcSharedRange) => void] {
  return [useSyncExternalStore(subscribeRange, () => sharedRange), setDcSharedRange];
}
