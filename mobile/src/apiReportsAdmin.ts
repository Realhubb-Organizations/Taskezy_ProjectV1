// Reports → Manager Reports, Marketing Reports and Download History (Admin).
// Same endpoints and query names as the website's apiClient.ts:
//   GET /api/v1/leads/manager-report-stats            (Manager Reports)
//   GET /api/v1/ad-spend/marketing-project-stats      (Marketing Reports)
//   GET /api/v1/followups?everMissed=true             (Manager Reports → missed follow-ups)
//   GET /api/v1/reports/exports, /reports/exports/reports  (Download History)
import { request, requestEnvelope } from "./api";
import type { MarketingSource } from "./apiReports";
import type { ReportExportFilters } from "./download";

type Parts = string[];
const add = (parts: Parts, k: string, v: string) => parts.push(`${k}=${encodeURIComponent(v)}`);
const withQs = (path: string, parts: Parts) => (parts.length ? `${path}?${parts.join("&")}` : path);

// ---------- Manager Reports ----------

export interface ManagerReportAgentStats {
  assignedAgentId: string;
  leadsCount: number;
  spend: number;
  bookingValue: number;
  missedCount: number;
  missedFollowups: number;
}

/** The Source / Property filters every report has (website reportFilters.tsx). */
export interface ReportSourcePropertyFilters {
  sourceBucket?: MarketingSource[];
  propertyId?: string[];
  noProperty?: boolean;
}

function addSourceProperty(p: Parts, f: ReportSourcePropertyFilters = {}): void {
  f.sourceBucket?.forEach(s => add(p, "sourceBucket", s));
  f.propertyId?.forEach(id => add(p, "propertyId", id));
  if (f.noProperty) add(p, "noProperty", "true");
}

export function apiGetManagerReportStats(dateFrom?: string, dateTo?: string, f?: ReportSourcePropertyFilters): Promise<ManagerReportAgentStats[]> {
  const p: Parts = [];
  if (dateFrom) add(p, "dateFrom", dateFrom);
  if (dateTo) add(p, "dateTo", dateTo);
  addSourceProperty(p, f);
  return request<ManagerReportAgentStats[]>(withQs("/api/v1/leads/manager-report-stats", p));
}

export interface ApiFollowupRow {
  id: string;
  scheduled_at: string;
  status: "MISSED" | "UPCOMING" | "COMPLETED";
  lead_id: string | null;
  lead_name: string;
  phone: string | null;
  call_type: "CALLBACK" | "MEETING" | "SITE_VISIT";
  assigned_to_id: string;
  assigned_to_name: string;
  lead_missed_count?: number | null;
}

export async function apiListMissedFollowupsPage(
  page: number,
  pageSize: number,
  f: { assignedToId?: string[]; dateFrom?: string; dateTo?: string } & ReportSourcePropertyFilters
): Promise<{ rows: ApiFollowupRow[]; totalCount: number }> {
  const p: Parts = [];
  add(p, "everMissed", "true");
  f.assignedToId?.forEach(id => add(p, "assignedToId", id));
  if (f.dateFrom) add(p, "dateFrom", f.dateFrom);
  if (f.dateTo) add(p, "dateTo", f.dateTo);
  addSourceProperty(p, f);
  p.push(`page=${page}`, `pageSize=${pageSize}`);
  const { data, meta } = await requestEnvelope<ApiFollowupRow[]>(`/api/v1/followups?${p.join("&")}`);
  return { rows: data, totalCount: meta?.totalCount ?? data.length };
}

// ---------- Marketing Reports ----------

export interface MarketingProjectFilters {
  dateFrom?: string;
  dateTo?: string;
  campaign?: string[];
  propertyId?: string[];
  noProperty?: boolean;
  assignedAgentId?: string[];
  source?: MarketingSource[];
}

export interface MarketingProjectRow {
  propertyId: string | null;
  propertyName: string | null;
  spend: number;
  totalLeads: number;
  qualified: number;
  followUps: number;
  unqualified: number;
  rnr: number;
  lowBudget: number;
  otherRequirement: number;
}

export interface MarketingSiteVisitRow {
  propertyId: string | null;
  propertyName: string | null;
  totalSiteVisits: number;
  leadsScheduled: number;
  svScheduled: number;
  leadsCompleted: number;
  leadsMissed: number;
  svMissed: number;
  booked: number;
  qualified: number;
  unqualified: number;
  siteVisitLeads: number;
}

export interface MarketingProjectStats {
  kpis: { activeCampaigns: number; totalLeads: number; qualified: number; rnr: number; followUps: number; callBacks: number; siteVisits: number };
  activeCampaignList: { name: string; platform: string; spend: number }[];
  byProject: MarketingProjectRow[];
  siteVisitsByProject: MarketingSiteVisitRow[];
}

export const ZERO_MARKETING_STATS: MarketingProjectStats = {
  kpis: { activeCampaigns: 0, totalLeads: 0, qualified: 0, rnr: 0, followUps: 0, callBacks: 0, siteVisits: 0 },
  activeCampaignList: [],
  byProject: [],
  siteVisitsByProject: []
};

export function apiGetMarketingProjectStats(f: MarketingProjectFilters): Promise<MarketingProjectStats> {
  const p: Parts = [];
  if (f.dateFrom) add(p, "dateFrom", f.dateFrom);
  if (f.dateTo) add(p, "dateTo", f.dateTo);
  f.campaign?.forEach(c => add(p, "campaign", c));
  f.propertyId?.forEach(id => add(p, "propertyId", id));
  if (f.noProperty) add(p, "noProperty", "true");
  f.assignedAgentId?.forEach(id => add(p, "assignedAgentId", id));
  f.source?.forEach(s => add(p, "source", s));
  return request<MarketingProjectStats>(withQs("/api/v1/ad-spend/marketing-project-stats", p));
}

// ---------- Download History (Admin) ----------

export interface ReportExportRow {
  id: string;
  user_id: string | null;
  user_name: string;
  role: string | null;
  report: string;
  file_name: string | null;
  row_count: number | null;
  filters: ReportExportFilters;
  created_at: string;
}

export async function apiListReportExports(
  page: number,
  pageSize: number,
  f: { userId?: string[]; report?: string[]; dateFrom?: string; dateTo?: string } = {}
): Promise<{ rows: ReportExportRow[]; totalCount: number }> {
  const p: Parts = [`page=${page}`, `pageSize=${pageSize}`];
  f.userId?.forEach(id => add(p, "userId", id));
  f.report?.forEach(r => add(p, "report", r));
  if (f.dateFrom) add(p, "dateFrom", f.dateFrom);
  if (f.dateTo) add(p, "dateTo", f.dateTo);
  const { data, meta } = await requestEnvelope<ReportExportRow[]>(`/api/v1/reports/exports?${p.join("&")}`);
  return { rows: data, totalCount: meta?.totalCount ?? data.length };
}

export function apiListReportExportNames(): Promise<string[]> {
  return request<string[]>("/api/v1/reports/exports/reports");
}
