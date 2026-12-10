// Reports → a number → its detail list (website lib/reportDetail.ts). The
// Reports screen hands one of these to App, which opens ReportDetailScreen on
// top (Back returns to the report with its filters intact).
import type { ReportLeadFilters, TeamReportFilters, TeamSiteVisitLead } from "./apiReports";
import type { ReportSourcePropertyFilters } from "./apiReportsAdmin";

export type SiteVisitCardKey = "leads" | "scheduled" | "done" | "missedLeads" | "missedTasks" | "avg";

export type ReportDetail =
  /** Leads, via GET /leads — same filters as the number's own count. */
  | { view: "leads"; title: string; filters: ReportLeadFilters }
  /** Follow-up tasks that went missed, via GET /reports/team/missed-tasks. */
  | { view: "missed-tasks"; title: string; filters: TeamReportFilters; emptyText?: string }
  /** A Site Visit card's leads (website SiteVisitCardList), from GET /reports/team. */
  | { view: "site-visit-card"; title: string; filters: TeamReportFilters; card: SiteVisitCardKey }
  /** Leads with a site visit due in the range, via GET /reports/team — optionally
   *  only those with a visit in the range that was missed / is still upcoming
   *  (Marketing Reports' Site Visits Report). */
  | { view: "site-visits"; title: string; filters: TeamReportFilters; match?: "all" | "missed" | "upcoming" }
  /** Follow-ups that went missed, via GET /followups?everMissed (Manager Reports). */
  | ({ view: "missed-followups"; title: string; agentIds: string[]; dateFrom?: string; dateTo?: string } & ReportSourcePropertyFilters);

// ---------- Site Visit cards: which leads each one lists, and its count column ----------

export const SITE_VISIT_CARD_MATCH: Record<SiteVisitCardKey, (r: TeamSiteVisitLead) => boolean> = {
  leads: () => true,
  scheduled: () => true,
  done: r => r.done,
  missedLeads: r => r.missedCount > 0,
  missedTasks: r => r.missedCount > 0,
  avg: r => r.rescheduleCount > 0
};

export const SITE_VISIT_CARD_COUNT: Partial<Record<SiteVisitCardKey, { label: string; value: (r: TeamSiteVisitLead) => number }>> = {
  scheduled: { label: "Times Scheduled", value: r => r.siteVisitCount },
  missedLeads: { label: "SV Missed", value: r => r.missedCount },
  missedTasks: { label: "SV Missed", value: r => r.missedCount },
  avg: { label: "Reschedule Count", value: r => r.rescheduleCount }
};

// ---------- Formatting (website TeamReports.tsx) ----------

export const formatDate = (iso: string | null) =>
  iso ? new Date(iso).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" }) : "-";
export const formatDateTime = (iso: string | null) =>
  iso ? `${formatDate(iso)}, ${new Date(iso).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}` : "-";
export const formatPercent = (part: number, whole: number) => (whole > 0 ? `${((part / whole) * 100).toFixed(1)}%` : "—");

export const CALL_TYPE_LABEL: Record<string, string> = { CALLBACK: "Call Back", MEETING: "Meeting", SITE_VISIT: "Site Visit" };

// ---------- Data Calling call results (website lib/callSubStatus.ts normalizeCallResult) ----------

const CALL_STATUS_OPTIONS = ["Connected", "Call Back", "RNR", "Not Reachable"];
const subStatusOptionsFor = (s: string) =>
  s === "Connected" ? ["Qualified", "Unqualified"]
  : s === "Not Reachable" ? ["Switch Off", "Invalid Number", "Never Responded", "Out of Service"]
  : [];

export function normalizeCallResult(callStatus: string | null | undefined, callSubStatus: string | null | undefined): { callStatus?: string; callSubStatus?: string } {
  if (callStatus === "Called") return { callStatus: "RNR" };
  if (callStatus === "Wrong Number") return { callStatus: "Not Reachable", callSubStatus: "Invalid Number" };
  const status = CALL_STATUS_OPTIONS.find(s => s === callStatus);
  if (!status) return {};
  const sub = subStatusOptionsFor(status).find(s => s === callSubStatus);
  return { callStatus: status, callSubStatus: sub };
}

// ---------- "site-visits" detail (website ReportDetailView SiteVisitsDetail) ----------

export const siteVisitsMatch = (match: "all" | "missed" | "upcoming" | undefined) => (r: TeamSiteVisitLead) =>
  match === "missed" ? r.rangeMissedCount > 0 : match === "upcoming" ? r.rangeUpcomingCount > 0 : true;

export const siteVisitsCount = (match: "all" | "missed" | "upcoming" | undefined): { label: string; value: (r: TeamSiteVisitLead) => number } =>
  match === "missed" ? { label: "SV Missed", value: r => r.rangeMissedCount }
  : match === "upcoming" ? { label: "SV Scheduled", value: r => r.rangeUpcomingCount }
  : { label: "Times Scheduled", value: r => r.siteVisitCount };
