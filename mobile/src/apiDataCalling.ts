// Data Calling server calls — the same endpoints, query names and bodies as
// the website's frontend/src/lib/apiClient.ts uses for the Data Calling page,
// its "Update Call Status" popup and the after-call feedback popup
// (website CallFeedbackGate). Nothing here needs a server change.
import { buildLeadFilterParams, forgetInflightGets, request } from "./api";
import { seenCallBody, type SeenCallResult } from "./apiCalls";
import type { ApiLeadRow, LeadListFilters } from "./api";
import type { PerformanceRow } from "./dataCalling";

/** A lead row with the Data Calling fields the server already sends (leads.repository.ts). */
export interface DcLeadRow extends ApiLeadRow {
  call_sub_status?: string | null;
  /** When the call status was last set — the day the result counts on. */
  call_status_at?: string | null;
  /** Removed from the Data Calling list but kept in Leads. */
  removed_from_data_calling_at?: string | null;
  uploaded_by_name?: string | null;
  /** Set when a fresh enquiry revived the lead — it then shows in Leads too. */
  revived_at?: string | null;
}

/**
 * Forget GETs already on their way, so the next read asks the server again
 * (live update, sign out). No screen keeps a full lead list any more: each
 * asks the server for just the page and the numbers it shows.
 */
export function clearLeadRowsCache(): void {
  forgetInflightGets();
}

// ---------- Counted on the server (website apiClient.ts, same endpoints and params) ----------

/** The Data Calling page's 8 cards (reports/data-calling/summary). */
export interface DataCallingSummary {
  totalAssigned: number;
  callsMade: number;
  qualifiedLeads: number;
  callBack: number;
  rnr: number;
  notReachable: number;
  unqualified: number;
  notQualified: number;
}

/** dateFrom/dateTo: the cards' Date Range (helpers serverDateBounds); none = All Time. */
export function apiGetDataCallingSummary(bounds: { dateFrom?: string; dateTo?: string }): Promise<DataCallingSummary> {
  const parts: string[] = [];
  if (bounds.dateFrom) parts.push(`dateFrom=${encodeURIComponent(bounds.dateFrom)}`);
  if (bounds.dateTo) parts.push(`dateTo=${encodeURIComponent(bounds.dateTo)}`);
  return request<DataCallingSummary>(`/api/v1/reports/data-calling/summary${parts.length ? `?${parts.join("&")}` : ""}`);
}

export interface DataCallingFilterOptions {
  callResults: string[];
  qualifications: string[];
  resultLabels: string[];
  agents: string[];
  properties: string[];
  subSources: string[];
}

/** The Data Calling page's filter choices among the leads matching `filters` (unsorted). */
export function apiGetDataCallingFilterOptions(filters: LeadListFilters): Promise<DataCallingFilterOptions> {
  return request<DataCallingFilterOptions>(`/api/v1/leads/data-calling/options?${buildLeadFilterParams(filters).join("&")}`);
}

/**
 * Delete All: the id of every lead matching `filters`, asked fresh each time.
 * Over the server's limit (50,000), `ids` is empty and `totalCount` says how many matched.
 */
export function apiListLeadIds(filters: LeadListFilters): Promise<{ ids: string[]; totalCount: number }> {
  return request<{ ids: string[]; totalCount: number }>(`/api/v1/leads/ids?${buildLeadFilterParams(filters).join("&")}`);
}

/** Data Calling Analytics' scope: the calendar range and the Sub-Source pick ([] = all). */
export interface DataCallingAnalyticsScope {
  dateFrom?: string;
  dateTo?: string;
  subSources: string[];
}

export type DataCallingChartMetric = "Qualified" | "RNR" | "Calls Made" | "Total Leads" | "Not Qualified";

/** Everything the Data Calling Analytics tab shows (reports/data-calling/analytics). */
export interface DataCallingAnalytics {
  summary: DataCallingSummary;
  salespersonRows: PerformanceRow[];
  sourceRows: PerformanceRow[];
  /** Each sub-source's rows by salesperson (Sub-Source Performance's + rows). */
  subSourceRows: Record<string, PerformanceRow[]>;
  chart: { day: string; values: Record<DataCallingChartMetric, number> }[];
  /** Every sub-source, for the Sub-Source filter. */
  sources: string[];
}

function analyticsScopeParams(scope: DataCallingAnalyticsScope): string[] {
  const parts: string[] = [];
  if (scope.dateFrom) parts.push(`dateFrom=${encodeURIComponent(scope.dateFrom)}`);
  if (scope.dateTo) parts.push(`dateTo=${encodeURIComponent(scope.dateTo)}`);
  scope.subSources.forEach(s => parts.push(`subSource=${encodeURIComponent(s)}`));
  return parts;
}

/** `chartFrom`..`chartTo`: the chart's days (at most 31). */
export function apiGetDataCallingAnalytics(scope: DataCallingAnalyticsScope, chartFrom: string, chartTo: string): Promise<DataCallingAnalytics> {
  const parts = [...analyticsScopeParams(scope), `chartFrom=${chartFrom}`, `chartTo=${chartTo}`];
  return request<DataCallingAnalytics>(`/api/v1/reports/data-calling/analytics?${parts.join("&")}`);
}

/** Which Analytics number's leads: a card, or a Performance-table number (`agent`: a sub-source row's salesperson). */
export type DataCallingAnalyticsPick =
  | { card: string }
  | { by: "salesperson" | "source"; name: string; metric: string; agent?: string };

/** A lead behind an Analytics number, as that salesperson had it. */
export interface DataCallingAnalyticsLeadRow {
  id: string;
  name: string;
  phone: string;
  callStatus: string | null;
  callSubStatus: string | null;
  callStatusAt: string | null;
  callResult: string;
  statusCode: string;
  assignedAgent: string | null;
  assignedAgentId: string | null;
  deleted: boolean;
}

export interface DataCallingAnalyticsLeadPage {
  rows: DataCallingAnalyticsLeadRow[];
  totalCount: number;
  page: number;
  /** The Call Results in the whole list (the Call Result filter's choices). */
  callResultOptions: string[];
}

export function apiListDataCallingAnalyticsLeads(
  scope: DataCallingAnalyticsScope,
  pick: DataCallingAnalyticsPick,
  list: { search: string; callResults: string[]; page: number; pageSize: number }
): Promise<DataCallingAnalyticsLeadPage> {
  const parts = analyticsScopeParams(scope);
  const add = (k: string, v: string) => parts.push(`${k}=${encodeURIComponent(v)}`);
  if ("card" in pick) add("card", pick.card);
  else {
    add("by", pick.by);
    add("name", pick.name);
    add("metric", pick.metric);
    if (pick.agent !== undefined) add("agent", pick.agent);
  }
  if (list.search) add("search", list.search);
  list.callResults.forEach(r => add("callResult", r));
  add("page", String(list.page));
  add("pageSize", String(list.pageSize));
  return request<DataCallingAnalyticsLeadPage>(`/api/v1/reports/data-calling/analytics/leads?${parts.join("&")}`);
}

/** Data Calling's own call status. Note required; sub-status for Connected / Not Reachable only. */
export function apiUpdateCallStatus(
  leadId: string,
  callStatus: "Connected" | "Call Back" | "RNR" | "Not Reachable",
  callSubStatus: string | null | undefined,
  note: string,
  seen?: SeenCallResult
): Promise<DcLeadRow> {
  return request<DcLeadRow>(`/api/v1/leads/${leadId}/call-status`, {
    method: "PATCH",
    body: JSON.stringify({ ...(callSubStatus !== undefined ? { callStatus, callSubStatus, note } : { callStatus, note }), ...seenCallBody(seen) })
  });
}

/** Main lead status, with the website's keepSchedule flag (after a WhatsApp message). */
export function apiUpdateLeadStatusKeep(leadId: string, statusCode: string, keepSchedule?: boolean): Promise<DcLeadRow> {
  return request<DcLeadRow>(`/api/v1/leads/${leadId}/status`, {
    method: "PATCH",
    body: JSON.stringify({ statusCode, ...(keepSchedule ? { keepSchedule: true } : {}) })
  });
}

/** Admin delete from the Data Calling page — a lead also in Leads is only removed from Data Calling. */
export function apiDeleteDataCallingLead(leadId: string): Promise<{ deleted: boolean; removedFromDataCalling?: boolean }> {
  return request<{ deleted: boolean; removedFromDataCalling?: boolean }>(`/api/v1/leads/${leadId}?from=data-calling`, { method: "DELETE" });
}

// ---------- Call / WhatsApp attempts (the after-call feedback popup) ----------

export interface ApiCallAttemptRow {
  id: string;
  lead_id: string;
  caller_user_id: string;
  channel: "CALL" | "WHATSAPP";
  started_at: string | null;
  ended_at: string;
  duration_seconds: number | null;
  status: "PENDING_FEEDBACK" | "COMPLETED";
  outcome: string | null;
  notes: string | null;
  created_at: string;
}

export function apiCreateCallAttempt(input: { leadId: string; channel: "CALL" | "WHATSAPP"; startedAt?: string; durationSeconds?: number }): Promise<ApiCallAttemptRow> {
  return request<ApiCallAttemptRow>("/api/v1/call-attempts", { method: "POST", body: JSON.stringify(input) });
}

export function apiGetPendingCallAttempt(): Promise<ApiCallAttemptRow | null> {
  return request<ApiCallAttemptRow | null>("/api/v1/call-attempts/pending");
}

export function apiSubmitCallFeedback(id: string, input: { outcome: string; notes: string; scheduledAt?: string; rescheduleReason?: string }): Promise<ApiCallAttemptRow> {
  return request<ApiCallAttemptRow>(`/api/v1/call-attempts/${id}`, { method: "PATCH", body: JSON.stringify(input) });
}
