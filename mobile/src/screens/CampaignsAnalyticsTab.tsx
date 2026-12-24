// "Campaigns Analytics" tab of the Campaigns page — same blocks and rules as
// the website (crm/campaigns/page.tsx):
//   1. Spend & Leads over time (Spend / Leads / Both), leads follow the last tile tapped
//   2. Campaign Type / Campaign Status breakdown with tick-boxes that narrow the chart
//   3. Property / Status breakdown table (campaign filter + Settings for columns)
//   4. Campaign Deep Dive table: ad sets / creatives, Sync, Qualified Leads drill-down
// Sections 2–4 are WebTables, the same tables the website shows on a phone.
import React, { useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, LayoutChangeEvent, Pressable, StyleSheet, Text, View } from "react-native";
import Svg, { Circle, Line, Path, Text as SvgText } from "react-native-svg";
import { Check, ChevronDown, RefreshCw } from "lucide-react-native";
import {
  AdLevelLeadStat, AdSpendRecord, AdTotal, apiGetCampaignStatusBreakdown, apiTriggerAdSpendSync, CampaignDailyStat,
  CampaignItem, CampaignStatusBreakdownResult, computeCPL, formatCurrency, normalizePlatform, QUALIFIED_STATUS_FILTER
} from "../apiCampaigns";
import { toYMD } from "../helpers";
import { EmptyTable, emptyCampaignsText } from "../campaignTable";
import { SearchMultiSelect, SearchSelect } from "../components/SearchSelect";
import WebTable, { CellText, HeaderLabel, HeaderSearch, SettingsButton, WebColumn } from "../components/WebTable";
import Pager, { DEFAULT_PAGE_SIZE, usePagination } from "../components/Pager";
import type { CampaignLeadsParams } from "./CampaignsScreen";
import { ColumnsSheet, PillChoice, ui } from "./campaignsUi";
import { colors } from "../theme";
import DownloadButton from "../components/DownloadButton";
import PlatformLabel from "../components/PlatformLabel";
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

// Website campaigns page PlatformIcon / PlatformIcons: the Meta / Google logo
// (16px), the plain name for anything else, "—" when there are none.
function PlatformIcons({ platforms }: { platforms: string[] }) {
  if (platforms.length === 0) return <Text style={styles.source}>—</Text>;
  return (
    <View style={styles.platformIcons}>
      {platforms.map(p => <PlatformLabel key={p} text={p} iconOnly size={16} fontSize={12} color={colors.textSoft} />)}
    </View>
  );
}

// Website ExpandChevron: a small round chevron — grey at rest, navy and
// flipped when the row is open.
function ExpandChevron({ open }: { open: boolean }) {
  return (
    <View style={[styles.chev, open && styles.chevOn]}>
      <ChevronDown size={12} color={open ? colors.white : "#64748B"} strokeWidth={2.5} />
    </View>
  );
}

export default function CampaignsAnalyticsTab(p: {
  bounds: { dateFrom?: string; dateTo?: string };
  records: AdSpendRecord[];
  /** Each ad's all-time totals (GET /ad-spend/ad-level/totals). */
  adTotals: AdTotal[];
  /** First load of adTotals still running. */
  adsLoading: boolean;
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
  /** Spend rows and lead counts of these dates have both arrived (else "—"). */
  campaignListReady: boolean;
  /** Lead counts and the campaign name list have arrived (else "—" synced). */
  leadCountsReady: boolean;
  /** Why a campaigns table has no rows (campaignTable.ts). */
  emptyTable: EmptyTable;
  refreshKey: number;
  onOpenLeads: (params: CampaignLeadsParams) => void;
  /** The page's Date Range as the website's "📅 date" toolbar button. */
  dateButton?: React.ReactNode;
}) {
  const { bounds, records, adTotals, campaignsList, campaignsListAllTime, campaignByName, dailyStats, chartCategory } = p;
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
  const [statusFailed, setStatusFailed] = useState(false);
  useEffect(() => { setStatusPage(1); }, [breakdownCampaigns, statusBounds.dateFrom, statusBounds.dateTo, breakdownTab]);
  useEffect(() => {
    if (breakdownTab !== "Status") return;
    let cancelled = false;
    setStatusLoading(true);
    apiGetCampaignStatusBreakdown(statusPage, statusSize, statusBounds.dateFrom, statusBounds.dateTo, breakdownCampaigns.length ? breakdownCampaigns : undefined)
      .then(r => { if (!cancelled) { setStatusResult(r); setStatusFailed(false); } })
      .catch(() => { if (!cancelled) setStatusFailed(true); })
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

  // All-time per-ad totals (added up on the server) grouped by campaign, biggest spender first.
  const adRowsByCampaign = useMemo(() => {
    const out: Record<string, DeepDiveAdRow[]> = {};
    adTotals.forEach(({ campaignName, leadsGenerated, ...rest }) => {
      const k = campaignName.toLowerCase();
      (out[k] = out[k] || []).push({ ...rest, platformReportedLeads: leadsGenerated });
    });
    Object.values(out).forEach(rows => rows.sort((a, b) => b.spend - a.spend));
    return out;
  }, [adTotals]);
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

  // ---------- table columns (website column order) ----------
  type TypeRow = { type: string; spend: number; leads: number; platformLeads: number; total?: boolean };
  const typeRows: TypeRow[] = typeBreakdown.length === 0 ? [] : [
    ...typeBreakdown,
    { type: "Total", spend: typeSpendTotal, leads: typeLeadsTotal, platformLeads: typePlatformLeadsTotal, total: true }
  ];
  const typeColumns: WebColumn<TypeRow>[] = [
    {
      key: "type", width: 140, header: typeGroupBy === "Platform" ? "Type" : "Status",
      render: r => r.total ? <CellText strong>Total</CellText> : (
        <View style={styles.checkRow}>
          <View style={[styles.box, isTypeChecked(r.type) && styles.boxOn]}>{isTypeChecked(r.type) && <Check size={11} color={colors.white} strokeWidth={3} />}</View>
          {typeGroupBy === "Platform" && (r.type === "Meta" || r.type === "Google") && <PlatformLabel text={r.type} iconOnly size={16} />}
          <Text style={styles.typeName} numberOfLines={2}>{r.type}</Text>
        </View>
      )
    },
    {
      key: "leads", width: 84, header: <View style={styles.rightHead}><HeaderLabel text="Leads" /></View>,
      render: r => (
        <View style={styles.right}>
          <Text style={r.total ? styles.tdBold : styles.td}>{p.campaignListReady ? r.platformLeads.toLocaleString("en-IN") : "—"}</Text>
          <Text style={styles.synced}>{p.leadCountsReady ? r.leads.toLocaleString("en-IN") : "—"} synced</Text>
        </View>
      )
    },
    {
      key: "spend", width: 116, header: <View style={styles.rightHead}><HeaderLabel text="Spend" /></View>,
      render: r => <Text style={r.total ? styles.tdBold : styles.td} numberOfLines={1}>{p.campaignListReady ? formatCurrency(r.spend) : "—"}</Text>
    }
  ];

  const dash = <CellText faint>—</CellText>;
  const num = (n: React.ReactNode, strong = false) => <CellText strong={strong}>{n}</CellText>;
  type PropertyRow = (typeof propertyBreakdown)[number];
  // Property tab: one column per visible setting (website order), and a
  // matching sub-table per expanded property (Campaign | Source | numbers).
  const propDefs: { key: BreakdownColumnKey; width: number; header: string; row: (r: PropertyRow) => React.ReactNode; sub: (c: CampaignItem) => React.ReactNode; subHeader: string }[] = [
    {
      key: "property", width: 190, header: "Property", subHeader: "Campaign",
      row: r => {
        const open = expandedProps.has(r.property);
        return (
          <Pressable onPress={() => toggleProp(r.property)} style={styles.expandBtn} hitSlop={6} accessibilityLabel={`${r.property}, ${open ? "collapse" : "expand"}`}>
            <Text style={styles.expandName} numberOfLines={1}>{r.property}</Text>
            {r.campaigns.length > 0 && <View style={styles.countChip}><Text style={styles.countChipText}>+{r.campaigns.length}</Text></View>}
            <View style={styles.flexFill} />
            <ExpandChevron open={open} />
          </Pressable>
        );
      },
      sub: c => (
        <View style={styles.bulletRow}>
          <View style={styles.bullet} />
          <Text style={styles.subName} numberOfLines={3}>{c.name}</Text>
        </View>
      )
    },
    { key: "date", width: 80, header: "Date", subHeader: "", row: () => dash, sub: () => dash },
    { key: "campaigns", width: 100, header: "Campaigns", subHeader: "", row: r => num(r.campaigns.length), sub: () => null },
    { key: "source", width: 96, header: "Source", subHeader: "Source", row: r => <PlatformIcons platforms={r.platforms} />, sub: c => <PlatformIcons platforms={[c.platform]} /> },
    { key: "totalLeads", width: 90, header: "Total Leads", subHeader: "Total Leads", row: r => num(r.totalLeads), sub: c => num(c.totalLeads) },
    { key: "qualifiedLeads", width: 100, header: "Qualified Leads", subHeader: "Qualified Leads", row: r => num(r.qualifiedLeads), sub: c => num(c.qualifiedLeads) },
    { key: "unqualifiedLeads", width: 110, header: "Unqualified Leads", subHeader: "Unqualified Leads", row: r => num(r.unqualifiedLeads), sub: c => num(c.unqualifiedLeads) },
    {
      key: "qualifiedPercent", width: 100, header: "Qualified %age", subHeader: "Qualified %age",
      row: r => num(`${r.qualifiedPercent.toFixed(1)}%`),
      sub: c => num(`${(c.totalLeads > 0 ? (c.qualifiedLeads / c.totalLeads) * 100 : 0).toFixed(1)}%`)
    },
    { key: "cpl", width: 90, header: "CPL", subHeader: "CPL", row: r => num(r.cpl.toFixed(2)), sub: c => num(c.cpl.toFixed(2)) },
    { key: "qcpl", width: 90, header: "QCPL", subHeader: "QCPL", row: r => num(r.qcpl.toFixed(2)), sub: c => num(computeCPL(c.spend, c.qualifiedLeads).toFixed(2)) },
    { key: "spend", width: 116, header: "Spend", subHeader: "Spend", row: r => num(formatCurrency(r.spend), true), sub: c => num(formatCurrency(c.spend), true) },
    { key: "qSpend", width: 90, header: "Q Spend", subHeader: "", row: () => dash, sub: () => dash }
  ];
  const shownPropDefs = propDefs.filter(d => bc[d.key]);
  const propColumns: WebColumn<PropertyRow>[] = shownPropDefs.map(d => ({ key: d.key, width: d.width, header: d.header, render: d.row }));
  const propSubColumns: WebColumn<CampaignItem>[] = shownPropDefs.map(d => ({ key: d.key, width: d.width, header: d.subHeader, render: d.sub }));

  type StatusRow = CampaignStatusBreakdownResult["rows"][number];
  const statusDefs: { key: StatusColumnKey; width: number; header: string; render: (r: StatusRow) => React.ReactNode }[] = [
    {
      key: "date", width: 110, header: "Date",
      render: r => {
        const d = new Date(r.date);
        return <CellText lines={1}>{isNaN(d.getTime()) ? r.date : d.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" })}</CellText>;
      }
    },
    { key: "campaign", width: 180, header: "Campaign", render: r => <CellText strong lines={3}>{r.campaign}</CellText> },
    { key: "totalLeads", width: 90, header: "Total Leads", render: r => num(r.totalLeads) },
    { key: "source", width: 80, header: "Source", render: r => <PlatformIcons platforms={[normalizePlatform(r.platform)]} /> },
    { key: "newLead", width: 84, header: "New Lead", render: r => num(r.newLead) },
    { key: "callBack", width: 84, header: "Call Back", render: r => num(r.callBack) },
    { key: "followUps", width: 90, header: "Follow ups", render: r => num(r.followUps) },
    { key: "siteVisits", width: 90, header: "Site Visits", render: r => num(r.siteVisits) },
    { key: "eoi", width: 70, header: "EOI", render: r => num(r.eoi) },
    { key: "booked", width: 80, header: "Booked", render: r => num(r.booked) },
    { key: "dead", width: 70, header: "Dead", render: r => num(r.dead) },
    { key: "rnr", width: 70, header: "RNR", render: r => num(r.rnr) },
    { key: "lowBudget", width: 90, header: "Low Budget", render: r => num(r.lowBudget) },
    { key: "otherReq", width: 90, header: "Other Req.", render: () => dash },
    { key: "cancelled", width: 90, header: "Cancelled", render: () => dash }
  ];
  const statusColumns: WebColumn<StatusRow>[] = statusDefs.filter(d => sc[d.key]).map(d => ({ key: d.key, width: d.width, header: d.header, render: d.render }));

  // Deep Dive: Campaign Name 🔍 | Source (funnel) | Ad Set Name | Ad creative Name | Total Leads | Qualified Leads | CPL | Spend
  const ddColumns: WebColumn<CampaignItem>[] = [
    {
      key: "name", width: 170,
      header: <HeaderSearch label="Campaign Name" value={ddSearch} onChange={setDdSearch} placeholder="Filter campaign..." />,
      render: c => <CellText strong lines={3}>{c.name}</CellText>
    },
    {
      key: "source", width: 96,
      header: <SearchMultiSelect variant="header" label="Source" options={ddSourceOptions} selected={ddSources} onChange={setDdSources} logos />,
      render: c => <PlatformIcons platforms={[c.platform]} />
    },
    {
      key: "adSet", width: 190, header: "Ad Set Name",
      render: c => {
        const adRows = adRowsByCampaign[c.name.toLowerCase()] || [];
        const topAd = adRows[0];
        if (!topAd) return p.adsLoading ? <ActivityIndicator size="small" /> : dash;
        const open = expandedDd.has(c.name);
        return (
          <Pressable
            onPress={() => setExpandedDd(prev => { const n = new Set(prev); if (n.has(c.name)) n.delete(c.name); else n.add(c.name); return n; })}
            style={styles.expandBtn}
            hitSlop={6}
            accessibilityLabel={`${topAd.adSetName}, ${open ? "collapse" : "expand"}`}
          >
            <Text style={styles.adSetName} numberOfLines={1}>{topAd.adSetName}</Text>
            {adRows.length > 1 && <View style={styles.countChip}><Text style={styles.countChipText}>+{adRows.length - 1}</Text></View>}
            <View style={styles.flexFill} />
            <ExpandChevron open={open} />
          </Pressable>
        );
      }
    },
    {
      key: "creative", width: 170, header: "Ad creative Name",
      render: c => { const topAd = (adRowsByCampaign[c.name.toLowerCase()] || [])[0]; return topAd ? <CellText lines={2}>{creativeOf(topAd)}</CellText> : p.adsLoading ? <ActivityIndicator size="small" /> : dash; }
    },
    { key: "totalLeads", width: 90, header: "Total Leads", render: c => num(c.totalLeads, true) },
    {
      key: "qualifiedLeads", width: 100, header: "Qualified Leads",
      render: c => <Pressable onPress={() => openQualified(c)} hitSlop={8} accessibilityLabel={`Qualified leads of ${c.name}`}><Text style={styles.linkNum}>{c.qualifiedLeads}</Text></Pressable>
    },
    { key: "cpl", width: 84, header: "CPL", render: c => (c.totalLeads > 0 ? num(c.cpl.toFixed(2)) : dash) },
    { key: "spend", width: 116, header: "Spend", render: c => num(formatCurrency(c.spend), true) }
  ];
  // Expanded ad rows, lined up under the same columns (name + source left blank).
  const ddAdColumns: WebColumn<DeepDiveAdRow>[] = ddColumns.map(col => ({
    key: col.key,
    width: col.width,
    header: "",
    render: ad => {
      const synced = adStatsMap.get(ad.adId)?.syncedLeads ?? 0;
      const cpl = cplForAd(ad);
      switch (col.key) {
        case "adSet": return <View style={styles.bulletRow}><View style={styles.bullet} /><Text style={styles.subName} numberOfLines={2}>{ad.adSetName}</Text></View>;
        case "creative": return <CellText lines={1}>{creativeOf(ad)}</CellText>;
        case "totalLeads": return num(Math.max(ad.platformReportedLeads, synced));
        case "qualifiedLeads": return num(adStatsMap.get(ad.adId)?.qualifiedLeads ?? 0);
        case "cpl": return cpl > 0 ? num(cpl.toFixed(2)) : dash;
        case "spend": return num(formatCurrency(ad.spend), true);
        default: return null;
      }
    }
  }));

  // Property / Status toolbar (website): tabs, then download · 📅 date · All Campaigns · Settings.
  const breakdownToolbar = (
    <View>
      <View style={styles.tabsBar}>
        <View style={styles.tabs}>
          {(["Property", "Status"] as const).map(t => (
            <Pressable key={t} onPress={() => setBreakdownTab(t)} style={[styles.tab, breakdownTab === t && styles.tabOn]}>
              <Text style={[styles.tabText, breakdownTab === t && styles.tabTextOn]}>{t}</Text>
            </Pressable>
          ))}
        </View>
      </View>
      <View style={styles.toolbar}>
        <DownloadButton onDownload={() => (breakdownTab === "Property"
          ? downloadPropertyBreakdown(propertyBreakdown)
          : downloadStatusBreakdown(statusBounds.dateFrom, statusBounds.dateTo, breakdownCampaigns.length ? breakdownCampaigns : undefined))} />
        {p.dateButton}
        <SearchMultiSelect variant="toolbar" label="Campaigns" placeholder="All Campaigns" options={p.campaignOptions} selected={breakdownCampaigns} onChange={setBreakdownCampaigns} />
        <SettingsButton onPress={() => setBreakdownColsOpen(true)} />
      </View>
      {breakdownTab === "Status" && statusBounds.capped && (
        <Text style={styles.capped}>Showing the last 12 months — pick a range to see more</Text>
      )}
    </View>
  );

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

      {/* 2. Campaign Type / Status — website: "Campaign Type ⌄" picker, TYPE | LEADS | SPEND, bold Total row */}
      <WebTable
        columns={typeColumns}
        rows={typeRows}
        rowKey={r => r.type}
        onRowPress={r => { if (!r.total) setUnchecked(prev => ({ ...prev, [r.type]: isTypeChecked(r.type) })); }}
        rowBackground={r => (r.total ? "#F8FAFC" : undefined)}
        loading={p.loading && typeBreakdown.length === 0}
        toolbar={
          <View style={styles.toolbar}>
            <SearchSelect
              variant="toolbar"
              label="Campaign Type"
              options={[{ value: "Platform", label: "Campaign Type" }, { value: "Status", label: "Campaign Status" }]}
              value={typeGroupBy}
              onChange={v => { if (v) { setTypeGroupBy(v as "Platform" | "Status"); setUnchecked({}); } }}
              clearable={false}
              searchable={false}
            />
          </View>
        }
      />

      {/* 3. Property / Status breakdown */}
      {breakdownTab === "Property" ? (
        <WebTable
          columns={propColumns}
          rows={propPg.pageRows}
          rowKey={r => r.property}
          stickyFirst
          loading={p.loading && propertyBreakdown.length === 0}
          renderAfterRow={row => (bc.property && expandedProps.has(row.property) ? (
            <WebTable bare columns={propSubColumns} rows={row.campaigns} rowKey={c => c.id} rowBackground={() => "#F8FAFC"} />
          ) : null)}
          toolbar={breakdownToolbar}
          empty={<Text style={styles.emptyText}>{emptyCampaignsText(p.emptyTable, "No campaign/ad-spend data yet.")}</Text>}
          footer={<Pager {...propPg.pagerProps} layout="table" rowLabel="Property" />}
        />
      ) : (
        <WebTable
          columns={statusColumns}
          rows={statusResult.rows}
          rowKey={r => r.id}
          stickyFirst
          loading={statusLoading && statusResult.rows.length === 0}
          toolbar={breakdownToolbar}
          empty={<Text style={styles.emptyText}>{statusFailed ? "Couldn't load campaign data." : "No ad-spend data yet."}</Text>}
          footer={<Pager page={statusPage} pageSize={statusSize} total={statusResult.totalCount} onPage={setStatusPage} onPageSize={setStatusSize} rowLabel="Row" layout="table" />}
        />
      )}

      {/* 4. Campaign Deep Dive */}
      <WebTable
        columns={ddColumns}
        rows={ddPg.pageRows}
        rowKey={c => c.id}
        stickyFirst
        loading={p.loading && ddCampaigns.length === 0}
        renderAfterRow={c => {
          const adRows = adRowsByCampaign[c.name.toLowerCase()] || [];
          return expandedDd.has(c.name) && adRows.length > 0
            ? <WebTable bare columns={ddAdColumns} rows={adRows} rowKey={ad => ad.adId} rowBackground={() => "#F8FAFC"} />
            : null;
        }}
        toolbar={
          <View>
            <View style={styles.ddHead}>
              <Text style={styles.ddTitle}>Campaign Deep Dive</Text>
              <Pressable onPress={handleSync} disabled={syncing} style={({ pressed }) => [styles.syncBtn, pressed && styles.pressed, syncing && styles.disabled]}>
                <RefreshCw size={15} color={colors.navy} />
                <Text style={styles.syncText}>{syncing ? "Syncing…" : "Sync"}</Text>
              </Pressable>
            </View>
            {!!syncNote && <Text style={styles.syncNote}>{syncNote}</Text>}
          </View>
        }
        empty={<Text style={styles.emptyText}>{emptyCampaignsText(p.emptyTable)}</Text>}
        footer={<Pager {...ddPg.pagerProps} layout="table" rowLabel="Campaign" />}
      />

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
  toolbar: { flexDirection: "row", flexWrap: "wrap", justifyContent: "flex-end", alignItems: "center", gap: 10, padding: 14, borderBottomWidth: 1, borderBottomColor: "#F1F5F9" },
  tabsBar: { paddingHorizontal: 16, paddingTop: 14, paddingBottom: 10, borderBottomWidth: 1, borderBottomColor: "#F1F5F9" },
  rightHead: { flex: 1, alignItems: "flex-end" },
  right: { alignItems: "flex-end" },
  td: { fontSize: 13, color: "#475569", textAlign: "right" },
  tdBold: { fontSize: 13, fontWeight: "700", color: colors.text, textAlign: "right" },
  checkRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  box: { width: 16, height: 16, borderRadius: 4, borderWidth: 1.5, borderColor: "#CBD5E1", alignItems: "center", justifyContent: "center" },
  boxOn: { backgroundColor: colors.navy, borderColor: colors.navy },
  typeName: { fontSize: 13, fontWeight: "600", color: "#334155", flexShrink: 1 },
  synced: { fontSize: 10, color: colors.textFaint, textAlign: "right" },
  tabs: { flexDirection: "row", gap: 18 },
  tab: { paddingBottom: 4, borderBottomWidth: 2, borderBottomColor: "transparent" },
  tabOn: { borderBottomColor: colors.navy },
  tabText: { fontSize: 14, fontWeight: "700", color: colors.textFaint },
  tabTextOn: { color: colors.navy },
  capped: { fontSize: 11.5, color: colors.amberText, backgroundColor: colors.amberBg, borderWidth: 1, borderColor: colors.amberBorder, borderRadius: 8, paddingHorizontal: 10, paddingVertical: 6, marginHorizontal: 14, marginVertical: 10 },
  emptyText: { fontSize: 13, color: colors.textFaint, fontStyle: "italic" },
  expandBtn: { flexDirection: "row", alignItems: "center", gap: 6, minWidth: 0 },
  expandName: { fontSize: 13.5, fontWeight: "700", color: colors.text, flexShrink: 1 },
  flexFill: { flex: 1 },
  chev: { width: 20, height: 20, borderRadius: 10, backgroundColor: "#F1F5F9", alignItems: "center", justifyContent: "center" },
  chevOn: { backgroundColor: colors.navy, transform: [{ rotate: "180deg" }] },
  countChip: { height: 20, paddingHorizontal: 7, borderRadius: 10, backgroundColor: "#F1F5F9", borderWidth: 1, borderColor: "#E2E8F0", alignItems: "center", justifyContent: "center" },
  countChipText: { fontSize: 10, fontWeight: "700", color: "#475569" },
  bulletRow: { flexDirection: "row", alignItems: "center", gap: 8, minWidth: 0 },
  bullet: { width: 6, height: 6, borderRadius: 3, backgroundColor: "#CBD5E1" },
  subName: { fontSize: 13, color: "#334155", flexShrink: 1 },
  source: { fontSize: 12, fontWeight: "600", color: colors.textSoft },
  platformIcons: { flexDirection: "row", alignItems: "center", gap: 6, paddingVertical: 2 },
  adSetName: { fontSize: 13.5, color: "#334155", flexShrink: 1 },
  linkNum: { fontSize: 13.5, fontWeight: "700", color: colors.navy, textDecorationLine: "underline" },
  ddHead: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8, paddingHorizontal: 16, paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: "#F1F5F9" },
  ddTitle: { fontSize: 15, fontWeight: "700", color: colors.text, flexShrink: 1 },
  syncBtn: { flexDirection: "row", alignItems: "center", gap: 6, height: 35, paddingHorizontal: 12, borderRadius: 8, borderWidth: 1, borderColor: "#CBD5E1", backgroundColor: colors.white },
  syncText: { fontSize: 13, fontWeight: "600", color: colors.navy },
  pressed: { backgroundColor: "#F8FAFC" },
  disabled: { opacity: 0.6 },
  syncNote: { fontSize: 11.5, color: colors.textSoft, paddingHorizontal: 16, paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: "#F1F5F9" }
});
