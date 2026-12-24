// Campaigns page (Admin + Marketing) — the same endpoints the website's
// crm/campaigns/page.tsx calls (frontend/src/lib/apiClient.ts), plus the
// website's buildCampaignsList (lib/campaignBuilder.ts) so the phone shows
// the same per-campaign numbers.
import { ApiLeadRow, LeadSummaryStats, request, requestEnvelope } from "./api";

// ---------- Raw rows ----------

export interface ApiAdSpendRow {
  id: string;
  platform: "META" | "GOOGLE";
  account_name: string;
  property_id: string | null;
  property_name: string | null;
  spend_date: string;
  spend: string;
  leads_generated: number;
  impressions: string | number | null;
  clicks: string | number | null;
  campaign_status: "ACTIVE" | "INACTIVE" | null;
}

export interface ApiAdSpendCampaignRow {
  account_name: string;
  platform: "META" | "GOOGLE";
  campaign_status: "ACTIVE" | "INACTIVE" | null;
  any_active: boolean | null;
  last_day: string;
}

export interface ApiAdLevelTotalRow {
  platform: "META" | "GOOGLE";
  ad_id: string;
  ad_name: string | null;
  creative_name: string | null;
  ad_type: string | null;
  ad_set_name: string;
  campaign_name: string;
  /** Added up on the server the way the website used to, so it matches to the paisa. */
  spend: number;
  leads_generated: number;
}

// ---------- Mapped records (website lib/useAdSpend.ts) ----------

export interface AdSpendRecord {
  id: string;
  platform: "Meta" | "Google";
  accountName: string;
  property?: string;
  date: string; // YYYY-MM-DD
  spend: number;
  leadsGenerated: number;
  impressions: number | null;
  clicks: number | null;
  campaignStatus?: "ACTIVE" | "INACTIVE";
}

/** One campaign name with its platform and status (from its oldest row). */
export interface AdSpendCampaign {
  name: string;
  platform: "Meta" | "Google";
  campaignStatus?: "ACTIVE" | "INACTIVE";
  /** Any of its rows belongs to an Active campaign. */
  anyActive: boolean;
  /** Newest day with data, YYYY-MM-DD. */
  lastDay: string;
}

/** One ad's spend and platform-reported leads, added up over all days. */
export interface AdTotal {
  platform: "Meta" | "Google";
  adId: string;
  adName: string | null;
  creativeName?: string;
  adType?: string;
  adSetName: string;
  campaignName: string;
  spend: number;
  leadsGenerated: number;
}

const mapAdSpend = (row: ApiAdSpendRow): AdSpendRecord => ({
  id: row.id,
  platform: row.platform === "META" ? "Meta" : "Google",
  accountName: row.account_name,
  property: row.property_name || undefined,
  date: row.spend_date.slice(0, 10),
  spend: Number(row.spend),
  leadsGenerated: row.leads_generated,
  impressions: row.impressions === null || row.impressions === undefined ? null : Number(row.impressions),
  clicks: row.clicks === null || row.clicks === undefined ? null : Number(row.clicks),
  campaignStatus: row.campaign_status || undefined
});

const mapCampaign = (row: ApiAdSpendCampaignRow): AdSpendCampaign => ({
  name: row.account_name,
  platform: row.platform === "META" ? "Meta" : "Google",
  campaignStatus: row.campaign_status || undefined,
  anyActive: !!row.any_active,
  lastDay: row.last_day.slice(0, 10)
});

const mapAdTotal = (row: ApiAdLevelTotalRow): AdTotal => ({
  platform: row.platform === "META" ? "Meta" : "Google",
  adId: row.ad_id,
  adName: row.ad_name,
  creativeName: row.creative_name || undefined,
  adType: row.ad_type || undefined,
  adSetName: row.ad_set_name,
  campaignName: row.campaign_name,
  spend: row.spend,
  leadsGenerated: row.leads_generated
});

/** A campaign row from the name list, in the shape buildCampaignsList reads (no spend). */
export const campaignAsRecord = (c: AdSpendCampaign): AdSpendRecord => ({
  id: c.name, platform: c.platform, accountName: c.name, date: c.lastDay,
  spend: 0, leadsGenerated: 0, impressions: null, clicks: null, campaignStatus: c.campaignStatus
});

// ---------- Endpoints ----------

const qs = (parts: [string, string | undefined][]) => {
  const out = parts.filter(([, v]) => v !== undefined && v !== "").map(([k, v]) => `${k}=${encodeURIComponent(v!)}`).join("&");
  return out ? `?${out}` : "";
};

/** GET /ad-spend — campaign-day rows of these days (both inclusive); no dates = every day (Admin + Marketing). */
export async function apiListAdSpend(range: { dateFrom?: string; dateTo?: string } = {}): Promise<AdSpendRecord[]> {
  return (await request<ApiAdSpendRow[]>(`/api/v1/ad-spend${qs([["dateFrom", range.dateFrom], ["dateTo", range.dateTo]])}`)).map(mapAdSpend);
}

/** GET /ad-spend/campaigns — every campaign name ever synced, one row each, with its platform and status. */
export async function apiListAdSpendCampaigns(): Promise<AdSpendCampaign[]> {
  return (await request<ApiAdSpendCampaignRow[]>("/api/v1/ad-spend/campaigns")).map(mapCampaign);
}

/** GET /ad-spend/ad-level/totals — each ad's all-time totals, one row per ad (Campaign Deep Dive, Ad Set Name column). */
export async function apiListAdLevelTotals(): Promise<AdTotal[]> {
  return (await request<ApiAdLevelTotalRow[]>("/api/v1/ad-spend/ad-level/totals")).map(mapAdTotal);
}

export interface CampaignLeadStats {
  campaign: string;
  totalLeads: number;
  qualifiedLeads: number;
  unqualifiedLeads: number;
  siteVisit: number;
}
/** Omit both dates for All Time. */
export function apiGetCampaignLeadStats(dateFrom?: string, dateTo?: string): Promise<CampaignLeadStats[]> {
  return request<CampaignLeadStats[]>(`/api/v1/ad-spend/campaign-lead-stats${qs([["dateFrom", dateFrom], ["dateTo", dateTo]])}`);
}

export interface CampaignDailyStat {
  campaign: string;
  day: string;
  spend: number;
  totalLeads: number;
  qualifiedLeads: number;
  siteVisitLeads: number;
  followUpLeads: number;
  callBackLeads: number;
  campaignStatus: "Active" | "Stopped" | null;
}
export function apiGetCampaignDailyStats(dateFrom?: string, dateTo?: string): Promise<CampaignDailyStat[]> {
  return request<CampaignDailyStat[]>(`/api/v1/ad-spend/campaign-daily-stats${qs([["dateFrom", dateFrom], ["dateTo", dateTo]])}`);
}

export interface CampaignStatusBreakdownRow {
  id: string;
  date: string;
  campaign: string;
  platform: string;
  totalLeads: number;
  newLead: number;
  callBack: number;
  followUps: number;
  siteVisits: number;
  eoi: number;
  booked: number;
  dead: number;
  rnr: number;
  lowBudget: number;
}
export interface CampaignStatusBreakdownResult {
  rows: CampaignStatusBreakdownRow[];
  page: number;
  pageSize: number;
  totalCount: number;
  totalPages: number;
}
/** dateFrom/dateTo are required by the server for this one. */
export function apiGetCampaignStatusBreakdown(page: number, pageSize: number, dateFrom: string, dateTo: string, campaign?: string[]): Promise<CampaignStatusBreakdownResult> {
  const parts: [string, string | undefined][] = [["page", String(page)], ["pageSize", String(pageSize)], ["dateFrom", dateFrom], ["dateTo", dateTo]];
  campaign?.forEach(c => parts.push(["campaign", c]));
  return request<CampaignStatusBreakdownResult>(`/api/v1/ad-spend/campaign-status-breakdown${qs(parts)}`);
}

export interface AdLevelLeadStat {
  adId: string;
  qualifiedLeads: number;
  syncedLeads: number;
}
export function apiGetAdLevelLeadStats(): Promise<AdLevelLeadStat[]> {
  return request<AdLevelLeadStat[]>("/api/v1/ad-spend/ad-level-lead-stats");
}

export interface AdSpendSyncTriggerResult {
  meta: { started: boolean; reason?: "in-progress" | "cooldown" };
  google: { started: boolean; reason?: "in-progress" | "cooldown" };
}
/** POST /ad-spend/sync — the Deep Dive's Sync button. */
export function apiTriggerAdSpendSync(): Promise<AdSpendSyncTriggerResult> {
  return request<AdSpendSyncTriggerResult>("/api/v1/ad-spend/sync", { method: "POST" });
}

// ---------- Leads with the Campaigns page's own flags ----------
// The shared api.ts lead filters don't carry campaignLeadsOnly / qualifiedOnly,
// so the Campaigns page builds its own query (same names as the website's
// buildLeadFilterParams).

/** The website's QUALIFIED_STATUS_FILTER marker → the server's qualifiedOnly flag. */
export const QUALIFIED_STATUS_FILTER = "@QUALIFIED";

export interface CampaignLeadFilters {
  status?: string[];
  campaign?: string[];
  dateFrom?: string;
  dateTo?: string;
  search?: string;
  sortDir?: "asc" | "desc";
  campaignLeadsOnly?: boolean;
}

function campaignLeadParams(f: CampaignLeadFilters): [string, string | undefined][] {
  const parts: [string, string | undefined][] = [];
  f.status?.forEach(s => parts.push(s === QUALIFIED_STATUS_FILTER ? ["qualifiedOnly", "true"] : ["status", s]));
  f.campaign?.forEach(c => parts.push(["campaign", c]));
  parts.push(["dateFrom", f.dateFrom], ["dateTo", f.dateTo], ["search", f.search], ["sortDir", f.sortDir]);
  if (f.campaignLeadsOnly) parts.push(["campaignLeadsOnly", "true"]);
  return parts;
}

export function apiGetCampaignLeadSummary(f: CampaignLeadFilters): Promise<LeadSummaryStats> {
  return request<LeadSummaryStats>(`/api/v1/leads/stats${qs(campaignLeadParams(f))}`);
}

export async function apiListCampaignLeadsPage(page: number, pageSize: number, f: CampaignLeadFilters): Promise<{ rows: ApiLeadRow[]; totalCount: number; totalPages: number }> {
  const parts = campaignLeadParams(f);
  parts.push(["page", String(page)], ["pageSize", String(pageSize)]);
  const { data, meta } = await requestEnvelope<ApiLeadRow[]>(`/api/v1/leads${qs(parts)}`);
  return { rows: data, totalCount: meta?.totalCount ?? data.length, totalPages: meta?.totalPages ?? 1 };
}

// ---------- buildCampaignsList (frontend/src/lib/campaignBuilder.ts) ----------

export type CampaignPlatform = "Meta" | "Google" | "Other";
export type CampaignStatus = "Active" | "Pause" | "Stopped";
export const CAMPAIGN_STATUSES: CampaignStatus[] = ["Active", "Pause", "Stopped"];

export interface CampaignItem {
  id: string;
  name: string;
  status: CampaignStatus;
  totalLeads: number;
  qualifiedLeads: number;
  unqualifiedLeads: number;
  siteVisit: number;
  cpl: number;
  spend: number;
  platform: CampaignPlatform;
  property: string;
  platformReportedLeads: number;
  impressions: number | null;
  clicks: number | null;
}

export function buildCampaignsList(records: AdSpendRecord[], leadStats: Map<string, CampaignLeadStats>): { items: CampaignItem[]; platformReportedTotal: number } {
  const map: Record<string, { spend: number; platformLeadsByDate: Record<string, number>; status: CampaignStatus; platform: CampaignPlatform; property?: string; impressions: number | null; clicks: number | null }> = {};

  records.forEach(rec => {
    const name = rec.accountName;
    if (!map[name]) {
      let st: CampaignStatus = "Active";
      if (rec.campaignStatus === "INACTIVE") st = "Stopped";
      if ((rec.campaignStatus as string) === "PAUSED") st = "Pause";
      let plat: CampaignPlatform = "Meta";
      if (rec.platform.toLowerCase().includes("google")) plat = "Google";
      else if (!rec.platform.toLowerCase().includes("meta") && !rec.platform.toLowerCase().includes("facebook")) plat = "Other";
      map[name] = { spend: 0, platformLeadsByDate: {}, status: st, platform: plat, property: rec.property, impressions: null, clicks: null };
    }
    const m = map[name];
    if (rec.impressions !== null && rec.impressions !== undefined) m.impressions = (m.impressions ?? 0) + rec.impressions;
    if (rec.clicks !== null && rec.clicks !== undefined) m.clicks = (m.clicks ?? 0) + rec.clicks;
    if (!m.property && rec.property) m.property = rec.property;
    m.spend += rec.spend;
    m.platformLeadsByDate[rec.date] = (m.platformLeadsByDate[rec.date] || 0) + rec.leadsGenerated;
  });

  const items: CampaignItem[] = [];
  let platformReportedTotal = 0;
  Object.keys(map).forEach((cName, idx) => {
    if (items.some(r => r.name.toLowerCase() === cName.toLowerCase())) return;
    const item = map[cName];
    const reported = Object.values(item.platformLeadsByDate).reduce((a, v) => a + v, 0);
    platformReportedTotal += reported;
    const stats = leadStats.get(cName.toLowerCase()) ?? { totalLeads: 0, qualifiedLeads: 0, unqualifiedLeads: 0, siteVisit: 0 };
    items.push({
      id: `dyn-${idx}`,
      name: cName,
      status: item.status,
      totalLeads: stats.totalLeads,
      qualifiedLeads: stats.qualifiedLeads,
      unqualifiedLeads: stats.unqualifiedLeads,
      siteVisit: stats.siteVisit,
      cpl: stats.totalLeads > 0 ? Number((item.spend / stats.totalLeads).toFixed(2)) : 0,
      spend: item.spend,
      platform: item.platform,
      property: item.property || "Unspecified",
      platformReportedLeads: reported,
      impressions: item.impressions,
      clicks: item.clicks
    });
  });
  return { items, platformReportedTotal };
}

/** lib/reportMetrics.ts computeCPL. */
export const computeCPL = (spend: number, leads: number) => (leads === 0 ? 0 : spend / leads);

export const formatCurrency = (n: number) => `₹${n.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export const normalizePlatform = (raw: string): CampaignPlatform => {
  const p = raw.toLowerCase();
  if (p.includes("google")) return "Google";
  if (p.includes("meta") || p.includes("facebook")) return "Meta";
  return "Other";
};
