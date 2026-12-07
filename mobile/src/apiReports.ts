// Reports → Team Reports (website components/reports/TeamReports.tsx,
// MissedTaskReport.tsx, ReportDetailView.tsx). Same endpoints and query names
// as the website's apiClient.ts:
//   GET   /api/v1/reports/team                       (numbers + site visits)
//   GET   /api/v1/reports/team/missed-tasks          (missed follow-ups)
//   GET   /api/v1/reports/team/data-calling-leads    (Data Calling rows)
//   GET   /api/v1/leads                              (the leads behind a number)
//   GET   /api/v1/leads/campaigns                    (Campaigns filter)
//   GET   /api/v1/tenant-settings, PATCH same        (Admin's EOD Time)
//   PATCH /api/v1/users/me/eod-report-time           (Manager's EOD Time)
import { request, requestEnvelope, ApiLeadRow } from "./api";

export type TeamReportMode = "LEADS" | "DATA_CALLING";
export type MarketingSource = "META" | "GOOGLE" | "DATA";

export interface TeamReportFilters {
  mode: TeamReportMode;
  dateFrom?: string;
  dateTo?: string;
  campaign?: string[];
  propertyId?: string[];
  noProperty?: boolean;
  assignedAgentId?: string[];
  /** Leads mode. */
  source?: MarketingSource[];
  /** Data Calling mode. */
  subSource?: string[];
}

export interface TeamReportCounts {
  totalLeads: number;
  assigned: number;
  qualified: number;
  notQualified: number;
  callsMade: number;
  connected: number;
  siteVisits: number;
  rnr: number;
  followUps: number;
  callBacks: number;
  missedTasks: number;
}

export interface TeamReportSalespersonRow extends TeamReportCounts {
  agentId: string;
  name: string;
}

export interface TeamSiteVisitLead {
  leadId: string;
  name: string;
  phone: string;
  status: string;
  salespersonId: string | null;
  salesperson: string | null;
  propertyName: string | null;
  missedTaskCount?: number;
  scheduledAt: string;
  rescheduledAt: string | null;
  rescheduleReason: string | null;
  rescheduleCount: number;
  siteVisitCount: number;
  missedCount: number;
  rangeMissedCount: number;
  rangeUpcomingCount: number;
  allMissedCount: number;
  nextCallAt: string | null;
  doneAt: string | null;
  done: boolean;
}

export interface TeamReport {
  kpis: TeamReportCounts;
  salespeople: TeamReportSalespersonRow[];
  siteVisits: {
    kpis: { qualified: number; leads: number; scheduled: number; done: number; missedLeads: number; missedTasks: number; avgReschedules: number };
    leads: TeamSiteVisitLead[];
  };
  subSources: string[];
}

export interface TeamMissedTaskRow {
  id: string;
  lead_id: string;
  lead_name: string;
  phone: string | null;
  scheduled_at: string;
  status: string;
  call_type: "CALLBACK" | "MEETING" | "SITE_VISIT";
  assigned_to_name: string | null;
  lead_status: string;
  next_call_at: string | null;
  missed_task_count?: number;
  email: string | null;
  notes: string | null;
  assigned_agent_id: string | null;
  lead_agent_name: string | null;
  property_name: string | null;
}

export interface TeamDataCallingLeadRow {
  lead_id: string;
  lead_name: string;
  phone: string | null;
  sub_source: string | null;
  call_status: string | null;
  call_sub_status: string | null;
  status_code: string;
  assigned_to_name: string | null;
  missed_task_count?: number;
  last_called_at: string | null;
  next_call_at: string | null;
}

type Parts = string[];
const add = (parts: Parts, k: string, v: string) => parts.push(`${k}=${encodeURIComponent(v)}`);

function teamReportParams(f: TeamReportFilters): Parts {
  const p: Parts = [];
  add(p, "mode", f.mode);
  if (f.dateFrom) add(p, "dateFrom", f.dateFrom);
  if (f.dateTo) add(p, "dateTo", f.dateTo);
  f.campaign?.forEach(c => add(p, "campaign", c));
  f.propertyId?.forEach(id => add(p, "propertyId", id));
  if (f.noProperty) add(p, "noProperty", "true");
  f.assignedAgentId?.forEach(id => add(p, "assignedAgentId", id));
  f.source?.forEach(s => add(p, "source", s));
  f.subSource?.forEach(s => add(p, "subSource", s));
  return p;
}

export const EMPTY_COUNTS: TeamReportCounts = {
  totalLeads: 0, assigned: 0, qualified: 0, notQualified: 0, callsMade: 0, connected: 0,
  siteVisits: 0, rnr: 0, followUps: 0, callBacks: 0, missedTasks: 0
};
export const EMPTY_REPORT: TeamReport = {
  kpis: EMPTY_COUNTS,
  salespeople: [],
  siteVisits: { kpis: { qualified: 0, leads: 0, scheduled: 0, done: 0, missedLeads: 0, missedTasks: 0, avgReschedules: 0 }, leads: [] },
  subSources: []
};

export function apiGetTeamReport(filters: TeamReportFilters): Promise<TeamReport> {
  return request<TeamReport>(`/api/v1/reports/team?${teamReportParams(filters).join("&")}`);
}

export async function apiListTeamMissedTasks(
  filters: TeamReportFilters,
  page: number,
  pageSize: number,
  extra: { search?: string; leadStatus?: string[] } = {}
): Promise<{ rows: TeamMissedTaskRow[]; totalCount: number }> {
  const p = teamReportParams(filters);
  if (extra.search) add(p, "search", extra.search);
  extra.leadStatus?.forEach(s => add(p, "leadStatus", s));
  p.push(`page=${page}`, `pageSize=${pageSize}`);
  const { data, meta } = await requestEnvelope<TeamMissedTaskRow[]>(`/api/v1/reports/team/missed-tasks?${p.join("&")}`);
  return { rows: data, totalCount: meta?.totalCount ?? data.length };
}

export async function apiListTeamDataCallingLeads(filters: TeamReportFilters, page: number, pageSize: number): Promise<{ rows: TeamDataCallingLeadRow[]; totalCount: number }> {
  const p = teamReportParams(filters);
  p.push(`page=${page}`, `pageSize=${pageSize}`);
  const { data, meta } = await requestEnvelope<TeamDataCallingLeadRow[]>(`/api/v1/reports/team/data-calling-leads?${p.join("&")}`);
  return { rows: data, totalCount: meta?.totalCount ?? data.length };
}

// ---------- Leads behind a number (website buildLeadFilterParams, full set) ----------

/** Website lib/qualifiedLeads.ts: these markers become the server's own flags. */
export const QUALIFIED_STATUS_FILTER = "@QUALIFIED";
export const UNQUALIFIED_STATUS_FILTER = "@UNQUALIFIED";

export interface ReportLeadFilters {
  status?: string[];
  assignedAgentId?: string[];
  campaign?: string[];
  propertyId?: string[];
  noProperty?: boolean;
  dateFrom?: string;
  dateTo?: string;
  search?: string;
  excludeBulkUpload?: boolean;
  missedOnly?: boolean;
  sourceBucket?: MarketingSource[];
  campaignIgnoreCase?: boolean;
  dataCallingOnly?: boolean;
  assignedOnly?: boolean;
  subSource?: string[];
  callStatus?: string[];
  callSubStatus?: string[];
  calledBy?: string[];
  calledFrom?: string;
  calledTo?: string;
  resultFrom?: string;
  resultTo?: string;
  callNotQualified?: boolean;
  /** Date column sort (drill-down table) — same param as the Leads list. */
  sortDir?: "asc" | "desc";
}

function leadParams(f: ReportLeadFilters): Parts {
  const p: Parts = [];
  f.status?.forEach(s => {
    if (s === QUALIFIED_STATUS_FILTER) add(p, "qualifiedOnly", "true");
    else if (s === UNQUALIFIED_STATUS_FILTER) add(p, "unqualifiedOnly", "true");
    else add(p, "status", s);
  });
  f.assignedAgentId?.forEach(a => add(p, "assignedAgentId", a));
  f.campaign?.forEach(c => add(p, "campaign", c));
  f.propertyId?.forEach(id => add(p, "propertyId", id));
  if (f.noProperty) add(p, "noProperty", "true");
  if (f.dateFrom) add(p, "dateFrom", f.dateFrom);
  if (f.dateTo) add(p, "dateTo", f.dateTo);
  if (f.search) add(p, "search", f.search);
  if (f.excludeBulkUpload) add(p, "excludeBulkUpload", "true");
  if (f.missedOnly) add(p, "missedOnly", "true");
  f.sourceBucket?.forEach(s => add(p, "sourceBucket", s));
  if (f.campaignIgnoreCase) add(p, "campaignIgnoreCase", "true");
  if (f.dataCallingOnly) add(p, "dataCallingOnly", "true");
  if (f.assignedOnly) add(p, "assignedOnly", "true");
  f.subSource?.forEach(s => add(p, "subSource", s));
  f.callStatus?.forEach(s => add(p, "callStatus", s));
  f.callSubStatus?.forEach(s => add(p, "callSubStatus", s));
  f.calledBy?.forEach(id => add(p, "calledBy", id));
  if (f.calledFrom) add(p, "calledFrom", f.calledFrom);
  if (f.calledTo) add(p, "calledTo", f.calledTo);
  if (f.resultFrom) add(p, "resultFrom", f.resultFrom);
  if (f.resultTo) add(p, "resultTo", f.resultTo);
  if (f.callNotQualified) add(p, "callNotQualified", "true");
  if (f.sortDir) add(p, "sortDir", f.sortDir);
  return p;
}

/** A lead row plus the one extra field the Missed Task Report reads. */
export type ReportLeadRow = ApiLeadRow & { assigned_at?: string | null };

export async function apiListReportLeadsPage(page: number, pageSize: number, filters: ReportLeadFilters): Promise<{ rows: ReportLeadRow[]; totalCount: number; totalPages: number }> {
  const p = leadParams(filters);
  p.push(`page=${page}`, `pageSize=${pageSize}`);
  const { data, meta } = await requestEnvelope<ReportLeadRow[]>(`/api/v1/leads?${p.join("&")}`);
  return { rows: data, totalCount: meta?.totalCount ?? data.length, totalPages: meta?.totalPages ?? 1 };
}

export function apiGetReportCampaigns(filters: ReportLeadFilters): Promise<string[]> {
  const qs = leadParams(filters).join("&");
  return request<string[]>(`/api/v1/leads/campaigns${qs ? `?${qs}` : ""}`);
}

// ---------- End of Day report time ----------

export function apiGetTenantEodTime(): Promise<string> {
  return request<{ eod_report_time: string }>("/api/v1/tenant-settings").then(s => s.eod_report_time ?? "");
}

export function apiUpdateTenantEodTime(eodReportTime: string): Promise<unknown> {
  return request("/api/v1/tenant-settings", { method: "PATCH", body: JSON.stringify({ eodReportTime }) });
}

export function apiUpdateMyEodReportTime(eodReportTime: string | null): Promise<{ updated: boolean }> {
  return request<{ updated: boolean }>("/api/v1/users/me/eod-report-time", { method: "PATCH", body: JSON.stringify({ eodReportTime }) });
}
