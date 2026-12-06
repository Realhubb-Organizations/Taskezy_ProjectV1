// Notification calls the website makes that api.ts doesn't have yet — same
// endpoints and query names as the website's lib/apiClient.ts.
import { API_BASE_URL, ApiLeadRow, ApiNotificationRow, request, requestEnvelope } from "./api";

/** One notification by id — the website loads it this way for a push tap. */
export function apiGetNotification(notificationId: string): Promise<ApiNotificationRow> {
  return request<ApiNotificationRow>(`/api/v1/notifications/${notificationId}`);
}

/** "Clear all" in the bell: deletes only the caller's own notifications of one system. */
export function apiClearNotifications(system?: "CRM" | "HRMS" | "FINANCE" | "ADMIN"): Promise<{ deleted: number }> {
  const query = system ? `?system=${system}` : "";
  return request<{ deleted: number }>(`/api/v1/notifications${query}`, { method: "DELETE" });
}

// ---------- Live stream (website: apiCreateNotificationStreamTicket / buildNotificationStreamUrl) ----------

export function apiCreateNotificationStreamTicket(): Promise<{ ticket: string }> {
  return request<{ ticket: string }>("/api/v1/notifications/stream-ticket", { method: "POST" });
}

export function buildNotificationStreamUrl(ticket: string, deviceLabel?: string): string {
  const base = `${API_BASE_URL}/api/v1/notifications/stream?ticket=${encodeURIComponent(ticket)}`;
  return deviceLabel ? `${base}&deviceLabel=${encodeURIComponent(deviceLabel)}` : base;
}

// ---------- Missed-lead records (what a missed alert opens) ----------

export interface MissedRecordFilters {
  recordIds?: string[];
  leadIds?: string[];
  type?: "LEAD" | "CALL";
  /** Business day (YYYY-MM-DD) the miss happened on. */
  missedOn?: string;
  missedFrom?: string;
  missedUntil?: string;
  agentId?: string;
}

/** A frozen missed-lead record: the lead exactly as it was when it was missed. */
export interface ApiMissedRecord {
  id: string;
  miss_type: "LEAD" | "CALL";
  missed_at: string;
  lead_id: string | null;
  lead_name: string;
  lead_phone: string | null;
  lead_email: string | null;
  status_code: string | null;
  call_status: string | null;
  call_sub_status: string | null;
  next_call_at: string | null;
  call_type: string | null;
  agent_id: string | null;
  agent_name: string | null;
  manager_name: string | null;
  property_name: string | null;
  campaign: string | null;
  source: string | null;
  sub_source: string | null;
  feedback: string | null;
  notes: string | null;
  lead_created_at: string | null;
  assigned_at: string | null;
  is_backfilled: boolean;
}

export async function apiListMissedRecords(filters: MissedRecordFilters, page: number, pageSize: number): Promise<{ rows: ApiMissedRecord[]; totalCount: number }> {
  const parts: string[] = [];
  const add = (k: string, v: string) => parts.push(`${k}=${encodeURIComponent(v)}`);
  filters.recordIds?.forEach(id => add("recordIds", id));
  filters.leadIds?.forEach(id => add("leadIds", id));
  if (filters.type) add("type", filters.type);
  if (filters.missedOn) add("missedOn", filters.missedOn);
  if (filters.missedFrom) add("missedFrom", filters.missedFrom);
  if (filters.missedUntil) add("missedUntil", filters.missedUntil);
  if (filters.agentId) add("agentId", filters.agentId);
  parts.push(`page=${page}`, `pageSize=${pageSize}`);
  const { data, meta } = await requestEnvelope<ApiMissedRecord[]>(`/api/v1/missed-records?${parts.join("&")}`);
  return { rows: data, totalCount: meta?.totalCount ?? data.length };
}

// ---------- A list of exactly these live leads (e.g. "5 Leads Reassigned To You") ----------

export interface AlertLeadFilters {
  leadIds?: string[];
  assignedAgentId?: string[];
}

export async function apiListAlertLeadsPage(filters: AlertLeadFilters, page: number, pageSize: number): Promise<{ rows: ApiLeadRow[]; totalCount: number }> {
  const parts: string[] = [];
  filters.leadIds?.forEach(id => parts.push(`leadIds=${encodeURIComponent(id)}`));
  filters.assignedAgentId?.forEach(id => parts.push(`assignedAgentId=${encodeURIComponent(id)}`));
  parts.push(`page=${page}`, `pageSize=${pageSize}`);
  const { data, meta } = await requestEnvelope<ApiLeadRow[]>(`/api/v1/leads?${parts.join("&")}`);
  return { rows: data, totalCount: meta?.totalCount ?? data.length };
}
