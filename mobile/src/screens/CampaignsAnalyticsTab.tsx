// "Campaigns Analytics" tab of the Campaigns page — same blocks and rules as
// the website (crm/campaigns/page.tsx):
//   1. Spend & Leads over time (Spend / Leads / Both), leads follow the last tile tapped
//   2. Campaign Type / Campaign Status breakdown with tick-boxes that narrow the chart
//   3. Property / Status breakdown (campaign filter + Settings for columns)
//   4. Campaign Deep Dive: ad sets / creatives, Sync, Qualified Leads drill-down
import React, { useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, LayoutChangeEvent, Pressable, StyleSheet, Text, View } from "react-native";
import Svg, { Circle, Line, Path, Text as SvgText } from "react-native-svg";
import { Check, ChevronDown, ChevronRight, RefreshCw, SlidersHorizontal } from "lucide-react-native";
import {
  AdLevelLeadStat, AdLevelSpendRecord, AdSpendRecord, apiGetCampaignStatusBreakdown, apiTriggerAdSpendSync, CampaignDailyStat,
  CampaignItem, CampaignStatusBreakdownResult, computeCPL, formatCurrency, normalizePlatform, QUALIFIED_STATUS_FILTER
} from "../apiCampaigns";
import { toYMD } from "../helpers";
import MultiSelect from "../components/MultiSelect";
import Pager, { DEFAULT_PAGE_SIZE, usePagination } from "../components/Pager";
import type { CampaignLeadsParams } from "./CampaignsScreen";
import { ColumnsSheet, Mini, PillChoice, SearchBox, ui } from "./campaignsUi";
import { colors } from "../theme";
import DownloadButton from "../components/DownloadButton";
import { downloadPropertyBreakdown, downloadStatusBreakdown } from "../campaignDownloads";

export const CHART_CATEGORIES = ["Active Campaigns", "Total Leads", "Qualified Leads", "Site Visits", "Follow Ups", "Call Backs"] as const;
export type ChartCategory = typeof CHART_CATEGORIES[number];
type ChartViewMode = "Spend" | "Leads" | "Both";

// Property / Status table columns (same keys, labels and defaults as the website).
type BreakdownColumnKey =
  | "property" | "date" | "campaigns" | "qualifiedLeads" | "source" | "unqualifiedLeads"
  | "totalLeads" | "spend" | "cpl" | "qSpend" | "qcpl" | "qualifiedPercent";
const BREAKDOWN_COLUMNS: { key: BreakdownColumnKey; label: string }[] = [
  { key: "property", label: "Property" },
  { key: "date", label: "Date" },
  { key: "campaigns", label: "Campaigns" },
  { key: "qualifiedLeads", label: "Qualified Leads" },
  { key: "source", label: "Source" },
  { key: "unqualifiedLeads", label: "Unqualified Leads" },
  { key: "totalLeads", label: "Total Leads" },
  { key: "spend", label: "Spend" },
  { key: "cpl", label: "CPL" },
  { key: "qSpend", label: "Q Spend" },
  { key: "qcpl", label: "QCPL" },
  { key: "qualifiedPercent", label: "Qualified %age" }
];
const BREAKDOWN_DEFAULT_VISIBLE_COLUMNS: Record<BreakdownColumnKey, boolean> = {
  property: true, date: false, campaigns: true, qualifiedLeads: true, source: true, unqualifiedLeads: false,
  totalLeads: true, spend: true, cpl: true, qSpend: false, qcpl: true, qualifiedPercent: false
};

type StatusColumnKey =
  | "date" | "campaign" | "totalLeads" | "source" | "newLead" | "callBack" | "followUps"
  | "siteVisits" | "eoi" | "booked" | "dead" | "rnr" | "lowBudget" | "otherReq" | "cancelled";
const STATUS_COLUMNS: { key: StatusColumnKey; label: string }[] = [
  { key: "date", label: "Date" },
  { key: "campaign", label: "Campaign" },
  { key: "totalLeads", label: "Total Leads" },
  { key: "source", label: "Source" },
  { key: "newLead", label: "New Lead" },
  { key: "callBack", label: "Call Back" },
  { key: "followUps", label: "Follow ups" },
  { key: "siteVisits", label: "Site Visits" },
  { key: "eoi", label: "EOI" },
  { key: "booked", label: "Booked" },
  { key: "dead", label: "Dead" },
  { key: "rnr", label: "RNR" },
  { key: "lowBudget", label: "Low Budget" },
  { key: "otherReq", label: "Other Req." },
  { key: "cancelled", label: "Cancelled" }
];
const STATUS_DEFAULT_VISIBLE_COLUMNS: Record<StatusColumnKey, boolean> = {
  date: true, campaign: true, totalLeads: true, source: false, newLead: false, callBack: true, followUps: true,
  siteVisits: true, eoi: false, booked: false, dead: true, rnr: true, lowBudget: true, otherReq: false, cancelled: false
};

interface DeepDiveAdRow {
  adId: string;
  platform: "Meta" | "Google";
  adSetName: string;
  adName: string | null;
  creativeName?: string;
  adType?: string;
  spend: number;
  platformReportedLeads: number;
}

const SPEND_COLOR = colors.navy;
const LEADS_COLOR = "#F59E0B";

export default function CampaignsAnalyticsTab(p: {
  bounds: { dateFrom?: string; dateTo?: string };
  records: AdSpendRecord[];
  adLevel: AdLevelSpendRecord[];
  adLevelLeadStats: AdLevelLeadStat[];
  refetchAdLevel: () => Promise<void>;
  campaignsList: CampaignItem[];
  campaignsListAllTime: CampaignItem[];
  campaignByName: Record<string, CampaignItem>;
  campaignOptions: string[];
  dailyStats: CampaignDailyStat[];
  totalLeads: number; // the Total Leads summary number (GET /leads/stats)
  chartCategory: ChartCategory;
  loading: boolean;
  refreshKey: number;
  onOpenLeads: (params: CampaignLeadsParams) => void;
}) {
  const { bounds, records, adLevel, campaignsList, campaignsListAllTime, campaignByName, dailyStats, chartCategory } = p;
  const inRange = (r: { date: string }) => !bounds.dateFrom || !bounds.dateTo || (r.date >= bounds.dateFrom && r.date <= bounds.dateTo);

  // ---------- Campaign Type / Status breakdown ----------
  const [typeGroupBy, setTypeGroupBy] = useState<"Platform" | "Status">("Platform");
  const [unchecked, setUnchecked] = useState<Record<string, boolean>>({});
  const isTypeChecked = (t: string) => unchecked[t] !== true;

  const typeBreakdown = useMemo(() => {
    const map: Record<string, { spend: number; leads: number; platformLeads: number }> = {};
    const keyOf = (c: CampaignItem) => (typeGroupBy === "Platform" ? c.platform : c.status);
    campaignsListAllTime.forEach(c => { if (!map[keyOf(c)]) map[keyOf(c)] = { spend: 0, leads: 0, platformLeads: 0 }; });
    campaignsList.forEach(c => {
      const k = keyOf(c);
      if (!map[k]) map[k] = { spend: 0, leads: 0, platformLeads: 0 };
      map[k].spend += c.spend;
      map[k].platformLeads += c.platformReportedLeads;
    });
    let matched = 0;
    dailyStats.forEach(r => {
      const c = campaignByName[r.campaign.toLowerCase()];
      const k = typeGroupBy === "Platform" ? (c ? c.platform : "Other") : (c ? c.status : "Unmatched");
      if (!map[k]) map[k] = { spend: 0, leads: 0, platformLeads: 0 };
      map[k].leads += r.totalLeads;
      matched += r.totalLeads;
    });
    const unmatched = Math.max(0, p.totalLeads - matched);
    if (unmatched > 0) {
      const k = typeGroupBy === "Platform" ? "Other" : "Unmatched";
      if (!map[k]) map[k] = { spend: 0, leads: 0, platformLeads: 0 };
      map[k].leads += unmatched;
    }
    return Object.entries(map).map(([type, v]) => ({ type, ...v })).sort((a, b) => b.spend - a.spend);
  }, [campaignsList, campaignsListAllTime, dailyStats, campaignByName, typeGroupBy, p.totalLeads]);

  const checkedTypes = typeBreakdown.filter(t => isTypeChecked(t.type));
  const typeSpendTotal = checkedTypes.reduce((a, t) => a + t.spend, 0);
  const typeLeadsTotal = checkedTypes.reduce((a, t) => a + t.leads, 0);
  const typePlatformLeadsTotal = checkedTypes.reduce((a, t) => a + t.platformLeads, 0);

  // ---------- Chart ----------
  const [viewMode, setViewMode] = useState<ChartViewMode>("Both");
  const chartData = useMemo(() => {
    const included = new Set(checkedTypes.map(t => t.type));
    const byDate: Record<string, { spend: number; leads: number }> = {};
    records.forEach(r => {
      if (!inRange(r)) return;
      if (typeGroupBy === "Platform") { if (!included.has(r.platform)) return; }
      else { const c = campaignByName[r.accountName.toLowerCase()]; if (!c || !included.has(c.status)) return; }
      if (!byDate[r.date]) byDate[r.date] = { spend: 0, leads: 0 };
      byDate[r.date].spend += r.spend;
    });
    const field: Partial<Record<ChartCategory, keyof CampaignDailyStat>> = {
      "Total Leads": "totalLeads", "Qualified Leads": "qualifiedLeads", "Site Visits": "siteVisitLeads",
      "Follow Ups": "followUpLeads", "Call Backs": "callBackLeads"
    };
    dailyStats.forEach(r => {
      if (chartCategory === "Active Campaigns" && r.campaignStatus !== "Active") return;
      const c = campaignByName[r.campaign.toLowerCase()];
      const k = typeGroupBy === "Platform" ? (c ? c.platform : "Other") : (c ? c.status : "Unmatched");
      if (!included.has(k)) return;
      const count = chartCategory === "Active Campaigns" ? r.totalLeads : Number(r[field[chartCategory]!]);
      if (!byDate[r.day]) byDate[r.day] = { spend: 0, leads: 0 };
      byDate[r.day].leads += count;
    });
    return Object.keys(byDate).sort().map(date => {
      const d = new Date(`${date.slice(0, 10)}T00:00:00`);
      const label = isNaN(d.getTime()) ? date : `${d.toLocaleDateString("en-GB", { day: "2-digit" })} ${d.toLocaleDateString("en-GB", { month: "short" })}, ${d.getFullYear()}`;
      return { date, label, spend: byDate[date].spend, leads: byDate[date].leads };
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [records, dailyStats, campaignByName, chartCategory, typeGroupBy, unchecked, typeBreakdown, bounds]);

  // ---------- Property / Status breakdown ----------
  const [breakdownTab, setBreakdownTab] = useState<"Property" | "Status">("Property");
  const [breakdownCampaigns, setBreakdownCampaigns] = useState<string[]>([]);
  const [breakdownCols, setBreakdownCols] = useState(BREAKDOWN_DEFAULT_VISIBLE_COLUMNS);
  const [statusCols, setStatusCols] = useState(STATUS_DEFAULT_VISIBLE_COLUMNS);
  const [breakdownColsOpen, setBreakdownColsOpen] = useState(false);
  const [expandedProps, setExpandedProps] = useState<Set<string>>(new Set());

  const propertyBreakdown = useMemo(() => {
    const filtered = campaignsList.filter(c => breakdownCampaigns.length === 0 || breakdownCampaigns.includes(c.name));
    const map: Record<string, CampaignItem[]> = {};
    filtered.forEach(c => { const k = c.property || "Unspecified"; (map[k] = map[k] || []).push(c); });
    return Object.entries(map).map(([property, campaigns]) => {
      const totalLeads = campaigns.reduce((a, c) => a + c.totalLeads, 0);
      const qualifiedLeads = campaigns.reduce((a, c) => a + c.qualifiedLeads, 0);
      const unqualifiedLeads = campaigns.reduce((a, c) => a + c.unqualifiedLeads, 0);
      const spend = campaigns.reduce((a, c) => a + c.spend, 0);
      return {
        property, campaigns, platforms: Array.from(new Set(campaigns.map(c => c.platform))),
        totalLeads, qualifiedLeads, unqualifiedLeads,
        qualifiedPercent: totalLeads > 0 ? (qualifiedLeads / totalLeads) * 100 : 0,
        cpl: computeCPL(spend, totalLeads), qcpl: computeCPL(spend, qualifiedLeads), spend
      };
    }).sort((a, b) => b.spend - a.spend);
  }, [campaignsList, breakdownCampaigns]);
  // Website: usePagination(propertyBreakdown, …) with the rows-per-page picker; the app starts at 5 rows (user's choice).
  const propPg = usePagination(propertyBreakdown, DEFAULT_PAGE_SIZE, [breakdownCampaigns, bounds]);

  // Status tab: server pages; "All Time" falls back to the last 12 months,
  // counted from today at the time (worked out again on every refresh).
  const statusBounds = useMemo(() => {
    if (bounds.dateFrom && bounds.dateTo) return { dateFrom: bounds.dateFrom, dateTo: bounds.dateTo, capped: false };
    const today = new Date();
    const yearAgo = new Date(today.getFullYear(), today.getMonth() - 12, today.getDate());
    return { dateFrom: toYMD(yearAgo), dateTo: toYMD(today), capped: true };
    // p.refreshKey: recompute "today" on a refresh / coming back to the app
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bounds, p.refreshKey]);
  const [statusResult, setStatusResult] = useState<CampaignStatusBreakdownResult>({ rows: [], page: 1, pageSize: DEFAULT_PAGE_SIZE, totalCount: 0, totalPages: 1 });
  const [statusPage, setStatusPage] = useState(1);
  const [statusSize, setStatusSize] = useState(DEFAULT_PAGE_SIZE);
  const [statusLoading, setStatusLoading] = useState(false);
  useEffect(() => { setStatusPage(1); }, [breakdownCampaigns, statusBounds.dateFrom, statusBounds.dateTo, breakdownTab]);
  useEffect(() => {
    if (breakdownTab !== "Status") return;
    let cancelled = false;
    setStatusLoading(true);
    apiGetCampaignStatusBreakdown(statusPage, statusSize, statusBounds.dateFrom, statusBounds.dateTo, breakdownCampaigns.length ? breakdownCampaigns : undefined)
      .then(r => { if (!cancelled) setStatusResult(r); })
      .catch(() => {})
      .finally(() => { if (!cancelled) setStatusLoading(false); });
    return () => { cancelled = true; };
  }, [breakdownTab, statusPage, statusSize, statusBounds.dateFrom, statusBounds.dateTo, breakdownCampaigns, p.refreshKey]);

  const toggleProp = (k: string) => setExpandedProps(prev => { const n = new Set(prev); if (n.has(k)) n.delete(k); else n.add(k); return n; });

  // ---------- Campaign Deep Dive ----------
  const [ddSearch, setDdSearch] = useState("");
  const [ddSources, setDdSources] = useState<string[]>([]);
  const [expandedDd, setExpandedDd] = useState<Set<string>>(new Set());
  const ddSourceOptions = useMemo(() => Array.from(new Set(campaignsList.map(c => c.platform))), [campaignsList]);
  const ddCampaigns = useMemo(() => {
    const q = ddSearch.trim().toLowerCase();
    return campaignsList.filter(c => (!q || c.name.toLowerCase().includes(q)) && (ddSources.length === 0 || ddSources.includes(c.platform)));
  }, [campaignsList, ddSearch, ddSources]);
  const ddPg = usePagination(ddCampaigns, DEFAULT_PAGE_SIZE, [ddSearch, ddSources, bounds]);

  // All-time per-ad rows grouped by campaign, biggest spender first.
  const adRowsByCampaign = useMemo(() => {
    const byAd: Record<string, DeepDiveAdRow & { campaignName: string }> = {};
    adLevel.forEach(r => {
      if (!byAd[r.adId]) byAd[r.adId] = { adId: r.adId, platform: r.platform, adSetName: r.adSetName, adName: r.adName, creativeName: r.creativeName, adType: r.adType, campaignName: r.campaignName, spend: 0, platformReportedLeads: 0 };
      byAd[r.adId].spend += r.spend;
      byAd[r.adId].platformReportedLeads += r.leadsGenerated;
    });
    const out: Record<string, DeepDiveAdRow[]> = {};
    Object.values(byAd).forEach(({ campaignName, ...ad }) => { const k = campaignName.toLowerCase(); (out[k] = out[k] || []).push(ad); });
    Object.values(out).forEach(rows => rows.sort((a, b) => b.spend - a.spend));
    return out;
  }, [adLevel]);
  const adStatsMap = useMemo(() => new Map(p.adLevelLeadStats.map(s => [s.adId, s])), [p.adLevelLeadStats]);
  const cplForAd = (ad: DeepDiveAdRow) => {
    const total = Math.max(ad.platformReportedLeads, adStatsMap.get(ad.adId)?.syncedLeads ?? 0);
    return total > 0 ? ad.spend / total : 0;
  };
  const creativeOf = (ad: DeepDiveAdRow) => ad.creativeName || ad.adType || ad.adName || "—";

  // Sync — wakes the Meta/Google sync early, then re-reads every 20s for ~3 minutes.
  const [syncing, setSyncing] = useState(false);
  const [syncNote, setSyncNote] = useState<string | null>(null);
  const pollTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (pollTimer.current) clearTimeout(pollTimer.current); }, []);
  const handleSync = async () => {
    setSyncing(true);
    setSyncNote(null);
    try {
      const result = await apiTriggerAdSpendSync();
      const startedAny = result.meta.started || result.google.started;
      const anyCooldown = result.meta.reason === "cooldown" || result.google.reason === "cooldown";
      setSyncNote(
        startedAny
          ? "Sync started. Meta/Google rate limits mean this can take a while to fully land — new rows will appear automatically."
          : anyCooldown
          ? "Already synced recently — try again in a few minutes."
          : "A sync from an earlier trigger is still running — refreshing with whatever has landed so far."
      );
      let pollsLeft = 9;
      const poll = async () => {
        await p.refetchAdLevel();
        pollsLeft -= 1;
        if (pollsLeft > 0) pollTimer.current = setTimeout(poll, 20_000);
        else setSyncing(false);
      };
      pollTimer.current = setTimeout(poll, 20_000);
    } catch {
      setSyncNote("Could not start sync — please try again.");
      setSyncing(false);
    }
  };

  const openQualified = (c: CampaignItem) => p.onOpenLeads({
    title: "Qualified Leads",
    subtitle: c.name,
    filters: { campaign: [c.name], status: [QUALIFIED_STATUS_FILTER], campaignLeadsOnly: true },
    searchPlaceholder: "Search lead name...",
    emptyText: "No qualified leads found for this campaign.",
    qualifiedLeadsCsv: true
  });

  const bc = breakdownCols;
  const sc = statusCols;
  const colsFor = breakdownTab === "Property" ? BREAKDOWN_COLUMNS : STATUS_COLUMNS;

  return (
    <View style={styles.wrap}>
      {/* 1. Spend & Leads over time */}
      <View style={ui.card}>
        <View style={styles.headRow}>
          <Text style={styles.chartTitle}>Spend &amp; Leads over time</Text>
          <View style={styles.catPill}><Text style={styles.catPillText}>{chartCategory}</Text></View>
        </View>
        <PillChoice options={[{ value: "Spend", label: "Spend" }, { value: "Leads", label: "Leads" }, { value: "Both", label: "Both" }]} value={viewMode} onChange={setViewMode} />
        {chartData.length === 0 ? <Text style={styles.noData}>No data yet.</Text> : <SpendLeadsChart data={chartData} mode={viewMode} category={chartCategory} />}
        <View style={styles.legend}>
          {viewMode !== "Leads" && <View style={styles.legendItem}><View style={[styles.dot, { backgroundColor: SPEND_COLOR }]} /><Text style={styles.legendText}>Spend</Text></View>}
          {viewMode !== "Spend" && <View style={styles.legendItem}><View style={[styles.dot, { backgroundColor: LEADS_COLOR }]} /><Text style={styles.legendText}>{chartCategory}</Text></View>}
        </View>
      </View>

      {/* 2. Campaign Type / Status */}
      <View style={ui.card}>
        <PillChoice options={[{ value: "Platform", label: "Campaign Type" }, { value: "Status", label: "Campaign Status" }]} value={typeGroupBy} onChange={v => { setTypeGroupBy(v); setUnchecked({}); }} />
        <View>
          <View style={[styles.tRow, styles.tHead]}>
            <Text style={[styles.tName, styles.th]}>{typeGroupBy === "Platform" ? "TYPE" : "STATUS"}</Text>
            <Text style={[styles.tLeads, styles.th]}>LEADS</Text>
            <Text style={[styles.tSpend, styles.th]}>SPEND</Text>
          </View>
          {p.loading && typeBreakdown.length === 0 ? <ActivityIndicator style={styles.loader} /> : typeBreakdown.length === 0 ? <Text style={ui.muted}>No data yet.</Text> : typeBreakdown.map(t => {
            const on = isTypeChecked(t.type);
            return (
              <Pressable key={t.type} onPress={() => setUnchecked(prev => ({ ...prev, [t.type]: on }))} style={[styles.tRow, styles.tLine]}>
                <View style={[styles.tName, styles.checkRow]}>
                  <View style={[styles.box, on && styles.boxOn]}>{on && <Check size={11} color={colors.white} strokeWidth={3} />}</View>
                  <Text style={styles.typeName} numberOfLines={2}>{t.type}</Text>
                </View>
                <View style={styles.tLeads}>
                  <Text style={styles.td}>{t.platformLeads.toLocaleString("en-IN")}</Text>
                  <Text style={styles.synced}>{t.leads.toLocaleString("en-IN")} synced</Text>
                </View>
                <Text style={[styles.tSpend, styles.td]}>{formatCurrency(t.spend)}</Text>
              </Pressable>
            );
          })}
          <View style={[styles.tRow, styles.totalRow]}>
            <Text style={[styles.tName, styles.tdBold]}>Total</Text>
            <View style={styles.tLeads}>
              <Text style={styles.tdBold}>{typePlatformLeadsTotal.toLocaleString("en-IN")}</Text>
              <Text style={styles.synced}>{typeLeadsTotal.toLocaleString("en-IN")} synced</Text>
            </View>
            <Text style={[styles.tSpend, styles.tdBold]}>{formatCurrency(typeSpendTotal)}</Text>
          </View>
        </View>
      </View>

      {/* 3. Property / Status breakdown */}
      <View style={ui.card}>
        <View style={styles.headRow}>
          <View style={styles.tabs}>
            {(["Property", "Status"] as const).map(t => (
              <Pressable key={t} onPress={() => setBreakdownTab(t)} style={[styles.tab, breakdownTab === t && styles.tabOn]}>
                <Text style={[styles.tabText, breakdownTab === t && styles.tabTextOn]}>{t}</Text>
              </Pressable>
            ))}
          </View>
          <View style={{ flexDirection: "row", gap: 8 }}>
            <DownloadButton onDownload={() => (breakdownTab === "Property"
              ? downloadPropertyBreakdown(propertyBreakdown)
              : downloadStatusBreakdown(statusBounds.dateFrom, statusBounds.dateTo, breakdownCampaigns.length ? breakdownCampaigns : undefined))} />
            <Pressable onPress={() => setBreakdownColsOpen(true)} style={ui.iconBtn} accessibilityLabel="Settings">
              <SlidersHorizontal size={16} color={colors.textMid} />
            </Pressable>
          </View>
        </View>
        <View style={styles.filters}>
          <MultiSelect label="Campaigns" options={p.campaignOptions} selected={breakdownCampaigns} onChange={setBreakdownCampaigns} />
        </View>
        {breakdownTab === "Status" && statusBounds.capped && (
          <Text style={styles.capped}>Showing the last 12 months — pick a range to see more</Text>
        )}

        {breakdownTab === "Property" ? (
          p.loading && propertyBreakdown.length === 0 ? <ActivityIndicator style={styles.loader} /> :
          propertyBreakdown.length === 0 ? <Text style={ui.muted}>No campaign/ad-spend data yet.</Text> : (
            <>
              {propPg.pageRows.map((row, i) => {
                const open = expandedProps.has(row.property);
                return (
                  <View key={row.property} style={[styles.block, i > 0 && styles.topLine]}>
                    <Pressable onPress={() => toggleProp(row.property)} style={styles.blockHead} disabled={!bc.property}>
                      {bc.property && <Text style={styles.blockName} numberOfLines={2}>{row.property}</Text>}
                      {bc.property && row.campaigns.length > 0 && <View style={styles.countChip}><Text style={styles.countChipText}>+{row.campaigns.length}</Text></View>}
                      {bc.property && (open ? <ChevronDown size={16} color={colors.textFaint} /> : <ChevronRight size={16} color={colors.textFaint} />)}
                    </Pressable>
                    <View style={ui.grid}>
                      {bc.date && <Mini label="Date" value="—" faint />}
                      {bc.campaigns && <Mini label="Campaigns" value={row.campaigns.length} />}
                      {bc.source && <Mini label="Source" value={row.platforms.join(", ") || "—"} />}
                      {bc.totalLeads && <Mini label="Total Leads" value={row.totalLeads} />}
                      {bc.qualifiedLeads && <Mini label="Qualified Leads" value={row.qualifiedLeads} />}
                      {bc.unqualifiedLeads && <Mini label="Unqualified Leads" value={row.unqualifiedLeads} />}
                      {bc.qualifiedPercent && <Mini label="Qualified %age" value={`${row.qualifiedPercent.toFixed(1)}%`} />}
                      {bc.cpl && <Mini label="CPL" value={row.cpl.toFixed(2)} />}
                      {bc.qcpl && <Mini label="QCPL" value={row.qcpl.toFixed(2)} />}
                      {bc.spend && <Mini label="Spend" value={formatCurrency(row.spend)} />}
                      {bc.qSpend && <Mini label="Q Spend" value="—" faint />}
                    </View>
                    {open && bc.property && row.campaigns.map(c => {
                      const qp = c.totalLeads > 0 ? (c.qualifiedLeads / c.totalLeads) * 100 : 0;
                      return (
                        <View key={c.id} style={styles.sub}>
                          <Text style={styles.subName}>{c.name}</Text>
                          <View style={ui.grid}>
                            {bc.source && <Mini label="Source" value={c.platform} />}
                            {bc.totalLeads && <Mini label="Total Leads" value={c.totalLeads} />}
                            {bc.qualifiedLeads && <Mini label="Qualified Leads" value={c.qualifiedLeads} />}
                            {bc.unqualifiedLeads && <Mini label="Unqualified Leads" value={c.unqualifiedLeads} />}
                            {bc.qualifiedPercent && <Mini label="Qualified %age" value={`${qp.toFixed(1)}%`} />}
                            {bc.cpl && <Mini label="CPL" value={c.cpl.toFixed(2)} />}
                            {bc.qcpl && <Mini label="QCPL" value={computeCPL(c.spend, c.qualifiedLeads).toFixed(2)} />}
                            {bc.spend && <Mini label="Spend" value={formatCurrency(c.spend)} />}
                          </View>
                        </View>
                      );
                    })}
                  </View>
                );
              })}
              <Pager {...propPg.pagerProps} rowLabel="Property" />
            </>
          )
        ) : (
          statusLoading && statusResult.rows.length === 0 ? <ActivityIndicator style={styles.loader} /> :
          statusResult.totalCount === 0 ? <Text style={ui.muted}>No ad-spend data yet.</Text> : (
            <>
              {statusResult.rows.map((row, i) => {
                const d = new Date(row.date);
                const dateLabel = isNaN(d.getTime()) ? row.date : d.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
                return (
                  <View key={row.id} style={[styles.block, i > 0 && styles.topLine]}>
                    {(sc.campaign || sc.date) && (
                      <View style={styles.statusHead}>
                        {sc.campaign && <Text style={styles.blockName}>{row.campaign}</Text>}
                        {sc.date && <Text style={styles.dateText}>{dateLabel}</Text>}
                      </View>
                    )}
                    <View style={ui.grid}>
                      {sc.totalLeads && <Mini label="Total Leads" value={row.totalLeads} />}
                      {sc.source && <Mini label="Source" value={normalizePlatform(row.platform)} />}
                      {sc.newLead && <Mini label="New Lead" value={row.newLead} />}
                      {sc.callBack && <Mini label="Call Back" value={row.callBack} />}
                      {sc.followUps && <Mini label="Follow ups" value={row.followUps} />}
                      {sc.siteVisits && <Mini label="Site Visits" value={row.siteVisits} />}
                      {sc.eoi && <Mini label="EOI" value={row.eoi} />}
                      {sc.booked && <Mini label="Booked" value={row.booked} />}
                      {sc.dead && <Mini label="Dead" value={row.dead} />}
                      {sc.rnr && <Mini label="RNR" value={row.rnr} />}
                      {sc.lowBudget && <Mini label="Low Budget" value={row.lowBudget} />}
                      {sc.otherReq && <Mini label="Other Req." value="—" faint />}
                      {sc.cancelled && <Mini label="Cancelled" value="—" faint />}
                    </View>
                  </View>
                );
              })}
              {statusLoading && <ActivityIndicator size="small" style={styles.loader} />}
              <Pager page={statusPage} pageSize={statusSize} total={statusResult.totalCount} onPage={setStatusPage} onPageSize={setStatusSize} rowLabel="Row" />
            </>
          )
        )}
      </View>

      {/* 4. Campaign Deep Dive */}
      <View style={ui.card}>
        <View style={styles.headRow}>
          <Text style={ui.cardTitle}>Campaign Deep Dive</Text>
          <Pressable onPress={handleSync} disabled={syncing} style={[styles.syncBtn, syncing && styles.disabled]}>
            <RefreshCw size={15} color={colors.navy} />
            <Text style={styles.syncText}>{syncing ? "Syncing…" : "Sync"}</Text>
          </Pressable>
        </View>
        {!!syncNote && <Text style={styles.syncNote}>{syncNote}</Text>}
        <View style={styles.ddFilters}>
          <SearchBox value={ddSearch} onChange={setDdSearch} placeholder="Filter campaign..." />
        </View>
        <View style={styles.filters}>
          <MultiSelect label="Source" options={ddSourceOptions} selected={ddSources} onChange={setDdSources} />
        </View>

        {p.loading && ddCampaigns.length === 0 ? <ActivityIndicator style={styles.loader} /> :
          ddCampaigns.length === 0 ? <Text style={ui.muted}>No campaigns found matching filter.</Text> : (
          <>
            {ddPg.pageRows.map((c, i) => {
              const adRows = adRowsByCampaign[c.name.toLowerCase()] || [];
              const topAd = adRows[0];
              const open = expandedDd.has(c.name);
              return (
                <View key={c.id} style={[styles.block, i > 0 && styles.topLine]}>
                  <View style={ui.cardHead}>
                    <Text style={styles.blockName}>{c.name}</Text>
                    <Text style={styles.source}>{c.platform}</Text>
                  </View>
                  {topAd ? (
                    <Pressable
                      onPress={() => setExpandedDd(prev => { const n = new Set(prev); if (n.has(c.name)) n.delete(c.name); else n.add(c.name); return n; })}
                      style={styles.adSet}
                    >
                      <View style={styles.adSetText}>
                        <Text style={ui.miniLabel}>Ad Set Name</Text>
                        <Text style={styles.adSetName} numberOfLines={1}>{topAd.adSetName}</Text>
                      </View>
                      {adRows.length > 1 && <View style={styles.countChip}><Text style={styles.countChipText}>+{adRows.length - 1}</Text></View>}
                      {open ? <ChevronDown size={16} color={colors.navy} /> : <ChevronRight size={16} color={colors.textFaint} />}
                    </Pressable>
                  ) : null}
                  <View style={ui.grid}>
                    {!topAd && <Mini label="Ad Set Name" value="—" faint />}
                    <Mini wide={!!topAd} label="Ad creative Name" value={topAd ? creativeOf(topAd) : "—"} faint={!topAd} />
                    <Mini label="Total Leads" value={c.totalLeads} />
                    <Mini label="Qualified Leads" value={<Pressable onPress={() => openQualified(c)} hitSlop={6}><Text style={ui.link}>{c.qualifiedLeads}</Text></Pressable>} />
                    <Mini label="CPL" value={c.totalLeads > 0 ? c.cpl.toFixed(2) : "—"} faint={c.totalLeads === 0} />
                    <Mini label="Spend" value={formatCurrency(c.spend)} />
                  </View>
                  {open && adRows.map(ad => {
                    const synced = adStatsMap.get(ad.adId)?.syncedLeads ?? 0;
                    const cpl = cplForAd(ad);
                    return (
                      <View key={ad.adId} style={styles.sub}>
                        <Text style={styles.subName} numberOfLines={2}>{ad.adSetName}</Text>
                        <View style={ui.grid}>
                          <Mini wide label="Ad creative Name" value={creativeOf(ad)} />
                          <Mini label="Total Leads" value={Math.max(ad.platformReportedLeads, synced)} />
                          <Mini label="Qualified Leads" value={adStatsMap.get(ad.adId)?.qualifiedLeads ?? 0} />
                          <Mini label="CPL" value={cpl > 0 ? cpl.toFixed(2) : "—"} faint={cpl <= 0} />
                          <Mini label="Spend" value={formatCurrency(ad.spend)} />
                        </View>
                      </View>
                    );
                  })}
                </View>
              );
            })}
            <Pager {...ddPg.pagerProps} rowLabel="Campaign" />
          </>
        )}
      </View>

      <ColumnsSheet<string>
        open={breakdownColsOpen}
        onClose={() => setBreakdownColsOpen(false)}
        columns={colsFor}
        visible={(breakdownTab === "Property" ? bc : sc) as Record<string, boolean>}
        onToggle={k => (breakdownTab === "Property"
          ? setBreakdownCols(prev => ({ ...prev, [k]: !prev[k as BreakdownColumnKey] }))
          : setStatusCols(prev => ({ ...prev, [k]: !prev[k as StatusColumnKey] })))}
        onToggleAll={() => {
          if (breakdownTab === "Property") {
            const allOn = BREAKDOWN_COLUMNS.every(c => bc[c.key]);
            const next = { ...bc }; BREAKDOWN_COLUMNS.forEach(c => { next[c.key] = !allOn; }); setBreakdownCols(next);
          } else {
            const allOn = STATUS_COLUMNS.every(c => sc[c.key]);
            const next = { ...sc }; STATUS_COLUMNS.forEach(c => { next[c.key] = !allOn; }); setStatusCols(next);
          }
        }}
      />
    </View>
  );
}

// ---------- Line chart (website: recharts LineChart, dashed average lines) ----------
function SpendLeadsChart({ data, mode, category }: { data: { date: string; label: string; spend: number; leads: number }[]; mode: ChartViewMode; category: string }) {
  const [width, setWidth] = useState(0);
  const [picked, setPicked] = useState<number | null>(null);
  useEffect(() => { setPicked(null); }, [data]);
  const H = 200;
  const top = 10;
  const bottom = 22;
  const showSpend = mode !== "Leads";
  const showLeads = mode !== "Spend";
  const left = showSpend ? 44 : showLeads ? 30 : 8;
  const right = mode === "Both" ? 30 : 8;
  const plotW = Math.max(1, width - left - right);
  const plotH = H - top - bottom;

  const maxSpend = Math.max(1, ...data.map(d => d.spend));
  const maxLeads = Math.max(1, ...data.map(d => d.leads));
  const niceLeads = Math.max(4, Math.ceil(maxLeads / 4) * 4);
  const x = (i: number) => left + (data.length === 1 ? plotW / 2 : (i / (data.length - 1)) * plotW);
  const ySpend = (v: number) => top + plotH - (v / maxSpend) * plotH;
  const yLeads = (v: number) => top + plotH - (v / niceLeads) * plotH;
  const path = (y: (v: number) => number, key: "spend" | "leads") => data.map((d, i) => `${i === 0 ? "M" : "L"}${x(i).toFixed(1)},${y(d[key]).toFixed(1)}`).join(" ");
  const avgSpend = data.reduce((a, d) => a + d.spend, 0) / data.length;
  const avgLeads = data.reduce((a, d) => a + d.leads, 0) / data.length;
  const ticks = [0, 1, 2, 3, 4];
  const dots = data.length <= 31;
  const xLabelIdx = data.length <= 3 ? data.map((_, i) => i) : [0, Math.floor((data.length - 1) / 2), data.length - 1];
  const short = (label: string) => label.replace(/, \d{4}$/, "");

  const onPress = (evt: { nativeEvent: { locationX: number } }) => {
    if (data.length === 0) return;
    const lx = evt.nativeEvent.locationX;
    let best = 0;
    data.forEach((_, i) => { if (Math.abs(x(i) - lx) < Math.abs(x(best) - lx)) best = i; });
    setPicked(best);
  };

  const pt = picked !== null ? data[picked] : null;
  return (
    <View>
      <Pressable onPress={onPress} onLayout={(e: LayoutChangeEvent) => setWidth(e.nativeEvent.layout.width)} style={{ height: H }}>
        {width > 0 && (
          <Svg width={width} height={H}>
            {ticks.map(t => {
              const y = top + plotH - (t / 4) * plotH;
              return (
                <React.Fragment key={t}>
                  <Line x1={left} x2={left + plotW} y1={y} y2={y} stroke="#E2E8F0" strokeWidth={1} />
                  {showSpend && <SvgText x={left - 4} y={y + 3} fontSize={9} fill="#94A3B8" textAnchor="end">{`₹${((maxSpend * t) / 4 / 1000).toFixed(1)}K`}</SvgText>}
                  {showLeads && <SvgText x={mode === "Both" ? left + plotW + 4 : left - 4} y={y + 3} fontSize={9} fill="#94A3B8" textAnchor={mode === "Both" ? "start" : "end"}>{String((niceLeads * t) / 4)}</SvgText>}
                </React.Fragment>
              );
            })}
            {xLabelIdx.map(i => (
              <SvgText key={i} x={x(i)} y={H - 6} fontSize={9} fill="#94A3B8" textAnchor={i === 0 && data.length > 1 ? "start" : i === data.length - 1 && data.length > 1 ? "end" : "middle"}>{short(data[i].label)}</SvgText>
            ))}
            {picked !== null && <Line x1={x(picked)} x2={x(picked)} y1={top} y2={top + plotH} stroke="#CBD5E1" strokeWidth={1} />}
            {showSpend && <Line x1={left} x2={left + plotW} y1={ySpend(avgSpend)} y2={ySpend(avgSpend)} stroke={SPEND_COLOR} strokeDasharray="4 4" strokeWidth={1} />}
            {showLeads && <Line x1={left} x2={left + plotW} y1={yLeads(avgLeads)} y2={yLeads(avgLeads)} stroke={LEADS_COLOR} strokeDasharray="4 4" strokeWidth={1} />}
            {showSpend && <Path d={path(ySpend, "spend")} stroke={SPEND_COLOR} strokeWidth={2} fill="none" />}
            {showLeads && <Path d={path(yLeads, "leads")} stroke={LEADS_COLOR} strokeWidth={2} fill="none" />}
            {dots && showSpend && data.map((d, i) => <Circle key={`s${i}`} cx={x(i)} cy={ySpend(d.spend)} r={2.5} fill={SPEND_COLOR} />)}
            {dots && showLeads && data.map((d, i) => <Circle key={`l${i}`} cx={x(i)} cy={yLeads(d.leads)} r={2.5} fill={LEADS_COLOR} />)}
          </Svg>
        )}
      </Pressable>
      {pt && (
        <Text style={styles.tip}>
          <Text style={styles.tipDate}>{pt.label}</Text>
          {showSpend ? `   Spend ${formatCurrency(pt.spend)}` : ""}
          {showLeads ? `   ${category} ${pt.leads}` : ""}
        </Text>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: 12 },
  headRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 },
  chartTitle: { fontSize: 12.5, fontWeight: "600", color: colors.textSoft },
  catPill: { backgroundColor: colors.amberBg, borderRadius: 12, paddingHorizontal: 10, paddingVertical: 4 },
  catPillText: { fontSize: 11, fontWeight: "600", color: "#D97706" },
  noData: { height: 160, textAlign: "center", textAlignVertical: "center", fontSize: 12, color: colors.textFaint, fontStyle: "italic" },
  legend: { flexDirection: "row", gap: 16 },
  legendItem: { flexDirection: "row", alignItems: "center", gap: 6 },
  dot: { width: 8, height: 8, borderRadius: 4 },
  legendText: { fontSize: 11, color: colors.textSoft },
  tip: { fontSize: 11.5, color: colors.textMid, marginTop: 4 },
  tipDate: { fontWeight: "700", color: colors.text },
  tRow: { flexDirection: "row", alignItems: "center", minHeight: 44, gap: 6 },
  tHead: { minHeight: 28, borderBottomWidth: 1, borderBottomColor: "#F1F5F9" },
  tLine: { borderBottomWidth: 1, borderBottomColor: "#F8FAFC" },
  totalRow: { borderTopWidth: 1, borderTopColor: colors.border, marginTop: 4, paddingTop: 4 },
  th: { fontSize: 10, fontWeight: "700", color: colors.textFaint },
  td: { fontSize: 12.5, color: colors.textMid, textAlign: "right" },
  tdBold: { fontSize: 12.5, fontWeight: "700", color: colors.text, textAlign: "right" },
  tName: { flex: 1, minWidth: 0, textAlign: "left" },
  tLeads: { width: 70, alignItems: "flex-end", textAlign: "right" },
  tSpend: { width: 110, textAlign: "right" },
  checkRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  box: { width: 16, height: 16, borderRadius: 4, borderWidth: 1.5, borderColor: "#CBD5E1", alignItems: "center", justifyContent: "center" },
  boxOn: { backgroundColor: colors.navy, borderColor: colors.navy },
  typeName: { fontSize: 12.5, fontWeight: "600", color: colors.textMid, flexShrink: 1 },
  synced: { fontSize: 9.5, color: colors.textFaint, textAlign: "right" },
  tabs: { flexDirection: "row", gap: 18 },
  tab: { paddingBottom: 4, borderBottomWidth: 2, borderBottomColor: "transparent" },
  tabOn: { borderBottomColor: colors.navy },
  tabText: { fontSize: 14, fontWeight: "700", color: colors.textFaint },
  tabTextOn: { color: colors.navy },
  filters: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  ddFilters: { flexDirection: "row" },
  capped: { fontSize: 11.5, color: colors.amberText, backgroundColor: colors.amberBg, borderWidth: 1, borderColor: colors.amberBorder, borderRadius: 8, paddingHorizontal: 10, paddingVertical: 6 },
  loader: { paddingVertical: 16 },
  block: { gap: 10 },
  topLine: { borderTopWidth: 1, borderTopColor: "#F1F5F9", paddingTop: 12 },
  blockHead: { flexDirection: "row", alignItems: "center", gap: 8 },
  blockName: { fontSize: 13.5, fontWeight: "700", color: colors.text, flexShrink: 1 },
  statusHead: { gap: 2 },
  dateText: { fontSize: 12, color: colors.textSoft },
  countChip: { height: 20, paddingHorizontal: 7, borderRadius: 10, backgroundColor: colors.tint, alignItems: "center", justifyContent: "center" },
  countChipText: { fontSize: 11, fontWeight: "700", color: colors.navy },
  sub: { backgroundColor: "#F8FAFC", borderRadius: 12, padding: 12, gap: 8 },
  subName: { fontSize: 13, fontWeight: "600", color: colors.textMid },
  source: { fontSize: 12, fontWeight: "600", color: colors.textSoft },
  adSet: { flexDirection: "row", alignItems: "center", gap: 8, borderWidth: 1, borderColor: colors.border, borderRadius: 10, paddingHorizontal: 10, paddingVertical: 8 },
  adSetText: { flex: 1, minWidth: 0, gap: 2 },
  adSetName: { fontSize: 13, fontWeight: "600", color: colors.textMid },
  syncBtn: { flexDirection: "row", alignItems: "center", gap: 6, height: 34, paddingHorizontal: 12, borderRadius: 9, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.white },
  syncText: { fontSize: 13, fontWeight: "600", color: colors.navy },
  disabled: { opacity: 0.6 },
  syncNote: { fontSize: 11.5, color: colors.textSoft }
});
