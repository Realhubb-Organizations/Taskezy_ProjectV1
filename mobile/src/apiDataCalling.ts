// Data Calling server calls — the same endpoints, query names and bodies as
// the website's frontend/src/lib/apiClient.ts uses for the Data Calling page,
// its "Update Call Status" popup and the after-call feedback popup
// (website CallFeedbackGate). Nothing here needs a server change.
import { collectPages, forgetInflightGets, onApiMutation, request, requestEnvelope } from "./api";
import type { ApiLeadRow } from "./api";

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

const MAX_PAGE_SIZE = 500; // the server's cap (leads.schema.ts)

function pageThrough(query: string): Promise<DcLeadRow[]> {
  return collectPages(async page => {
    const { data, meta } = await requestEnvelope<DcLeadRow[]>(`/api/v1/leads?${query}${query ? "&" : ""}page=${page}&pageSize=${MAX_PAGE_SIZE}`);
    return { rows: data, totalPages: meta ? meta.totalPages : null };
  });
}

// ---------- Speed: one shared "every lead" download per session ----------
// Data Calling Analytics, Settings → Leads, Meta details and the Properties
// icons all read the same full list. It is kept here (per query) so opening
// another of those screens reuses it, and two screens asking at once share
// one download. Dropped on any lead change (live update, any save, pull to
// refresh, sign out) and after KEEP_MS, so nothing shows older data than before.
const KEEP_MS = 2 * 60 * 1000;
const rowsCache = new Map<string, { promise: Promise<DcLeadRow[]>; at: number | null }>();

/** Forget the shared lead lists (and GETs on the way), so the next read downloads again. */
export function clearLeadRowsCache(): void {
  rowsCache.clear();
  forgetInflightGets();
}
onApiMutation(() => rowsCache.clear());

function cachedPageThrough(query: string, force: boolean): Promise<DcLeadRow[]> {
  const hit = rowsCache.get(query);
  // In flight (at null) or still fresh: share it.
  if (!force && hit && (hit.at === null || Date.now() - hit.at < KEEP_MS)) return hit.promise.then(rows => rows.slice());
  const entry: { promise: Promise<DcLeadRow[]>; at: number | null } = { promise: pageThrough(query), at: null };
  rowsCache.set(query, entry);
  entry.promise.then(
    () => { if (rowsCache.get(query) === entry) entry.at = Date.now(); },
    () => { if (rowsCache.get(query) === entry) rowsCache.delete(query); }
  );
  return entry.promise.then(rows => rows.slice());
}

/**
 * The Data Calling list: leads with a sub-source that weren't removed from
 * Data Calling — exactly the website's `dataCallingLeads`
 * (AppContext: subSource && !removedFromDataCalling). Uses the server's own
 * `dataCallingOnly` filter (same one the website's Team Reports sends) so the
 * phone doesn't download every other lead too.
 */
export function apiListDataCallingLeads(opts: { force?: boolean } = {}): Promise<DcLeadRow[]> {
  return cachedPageThrough("dataCallingOnly=true", !!opts.force);
}

/** Every lead the caller can see — what the website loads (apiListAllLeads) and the Analytics tab counts from. */
export function apiListAllLeadRows(opts: { force?: boolean } = {}): Promise<DcLeadRow[]> {
  return cachedPageThrough("", !!opts.force);
}

/** Calls Made: [leadId, agentId who called, "YYYY-MM-DD"] per lead called per day (Call button). */
export function apiGetDataCallingCallDays(): Promise<[string, string, string][]> {
  return request<[string, string, string][]>("/api/v1/reports/data-calling/call-days");
}

/** Each salesperson's own history (server migration 070): [leadId, agentId, assignedAt] and
 *  [leadId, agentId, call_status, call_sub_status, call_status_at, status_code]. */
export interface DataCallingAgentHistory {
  assignments: [string, string, string][];
  results: [string, string, string, string | null, string | null, string | null][];
}
export function apiGetDataCallingAgentHistory(): Promise<DataCallingAgentHistory> {
  return request<DataCallingAgentHistory>("/api/v1/reports/data-calling/agent-history");
}

/** A deleted Data Calling lead as it was when deleted — the analytics keep counting it. */
export interface ApiDeletedDataCallingLead {
  id: string;
  name: string | null;
  source: string | null;
  sub_source: string | null;
  status_code: string | null;
  call_status: string | null;
  call_sub_status: string | null;
  call_status_at: string | null;
  created_at: string | null;
  assigned_agent_id: string | null;
  assigned_agent_name: string | null;
  deleted_at: string;
}

export function apiGetDataCallingDeletedLeads(): Promise<ApiDeletedDataCallingLead[]> {
  return request<ApiDeletedDataCallingLead[]>("/api/v1/reports/data-calling/deleted-leads");
}

/** Data Calling's own call status. Note required; sub-status for Connected / Not Reachable only. */
export function apiUpdateCallStatus(
  leadId: string,
  callStatus: "Connected" | "Call Back" | "RNR" | "Not Reachable",
  callSubStatus: string | null | undefined,
  note: string
): Promise<DcLeadRow> {
  return request<DcLeadRow>(`/api/v1/leads/${leadId}/call-status`, {
    method: "PATCH",
    body: JSON.stringify(callSubStatus !== undefined ? { callStatus, callSubStatus, note } : { callStatus, note })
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
