// Phone version of the website's Campaigns page (Admin only) —
// frontend/src/app/(app)/dashboard/crm/campaigns/page.tsx. Same server calls
// and the same rules:
//   • Date Range (default Today) drives every number on both tabs.
//   • Six tiles: Active Campaigns, Total Leads (with "reported by Meta/Google"),
//     Qualified Leads, Site Visits, Follow Ups, Call Backs. Tapping Active
//     Campaigns lists those campaigns here; the others open the real leads.
//   • Campaigns tab: the campaigns table, only Active ones unless campaigns are
//     picked or a Status is chosen; "Settings" picks which numbers show.
//   • Campaigns Analytics tab: see CampaignsAnalyticsTab.tsx.
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from "react-native";
import { ChevronRight, X } from "lucide-react-native";
import type { LeadSummaryStats } from "../api";
import {
  AdLevelLeadStat, AdLevelSpendRecord, AdSpendRecord, apiGetAdLevelLeadStats, apiGetCampaignDailyStats, apiGetCampaignLeadStats,
  apiGetCampaignLeadSummary, apiListAdLevelSpend, apiListAdSpend, buildCampaignsList, CAMPAIGN_STATUSES, CampaignDailyStat, CampaignItem,
  CampaignLeadFilters, CampaignLeadStats, computeCPL, QUALIFIED_STATUS_FILTER
} from "../apiCampaigns";
import { CustomRange, dateRangeLabel, DateRangeKey, isAdmin, serverDateBounds, SessionUser, toYMD } from "../helpers";
import DateRangeBar from "../components/DateRangeBar";
import { SearchMultiSelect } from "../components/SearchSelect";
import WebTable, { CellText, HeaderSearch, SettingsButton, WebColumn } from "../components/WebTable";
import { StickyScrollView } from "../components/StickyCards";
import PlatformLabel from "../components/PlatformLabel";
import Pager, { DEFAULT_PAGE_SIZE } from "../components/Pager";
import LoadError from "../components/LoadError";
import CampaignsAnalyticsTab, { ChartCategory, CHART_CATEGORIES } from "./CampaignsAnalyticsTab";
import { ColumnsSheet, StatusBadge, ui } from "./campaignsUi";
import { colors } from "../theme";

/** What the drill-down lead list needs (see CampaignLeadsScreen). */
export interface CampaignLeadsParams {
  title: string;
  subtitle: string;
  filters: CampaignLeadFilters;
  searchPlaceholder: string;
  emptyText: string;
  /** Shows the website's Download CSV (Deep Dive → Qualified Leads only). */
  qualifiedLeadsCsv?: boolean;
}

// Campaigns table's togglable columns (Campaign Name + Total Leads always show).
type CampaignColumnKey =
  | "cpl" | "date" | "status" | "ctr" | "siteVisit" | "clicks"
  | "adSetName" | "impressions" | "source" | "qcpl" | "unqualifiedLeads" | "qualifiedLeads";

const CAMPAIGN_COLUMNS: { key: CampaignColumnKey; label: string }[] = [
  { key: "cpl", label: "CPL" },
  { key: "date", label: "Date" },
  { key: "status", label: "Status" },
  { key: "ctr", label: "CTR" },
  { key: "siteVisit", label: "Site Visits" },
  { key: "clicks", label: "Clicks" },
  { key: "adSetName", label: "Ad set name" },
  { key: "impressions", label: "Impressions" },
  { key: "source", label: "Source" },
  { key: "qcpl", label: "QCPL" },
  { key: "unqualifiedLeads", label: "Unqualified Leads" },
  { key: "qualifiedLeads", label: "Qualified Leads" }
];

const CAMPAIGN_DEFAULT_VISIBLE_COLUMNS: Record<CampaignColumnKey, boolean> = {
  cpl: true, date: false, status: true, ctr: false, siteVisit: true, clicks: false,
  adSetName: false, impressions: false, source: false, qcpl: false,
  unqualifiedLeads: true, qualifiedLeads: true
};

// Each lead tile's status filter (CATEGORY_STATUS_CODES on the website).
const CATEGORY_STATUS_CODES: Record<string, string[] | undefined> = {
  "Total Leads": undefined,
  "Qualified Leads": [QUALIFIED_STATUS_FILTER],
  "Site Visits": ["SITE_VISIT_SCHEDULED", "SITE_VISIT_DONE"],
  "Follow Ups": ["FOLLOWUP"],
  "Call Backs": ["CALL_BACK"]
};

const ZERO_SUMMARY: LeadSummaryStats = { totalLeads: 0, newLeads: 0, rnr: 0, callBacks: 0, followUps: 0, siteVisitScheduled: 0, siteVisitDone: 0, lowBudget: 0, otherRequirement: 0 };
const LINE = "#EDEFF3";

export default function CampaignsScreen({ user, onOpenLeads, refreshKey: liveKey = 0 }: {
  user: SessionUser;
  onOpenLeads: (params: CampaignLeadsParams) => void;
  /** Bumped on live server changes / coming back to the app: reload quietly, same tab and filters. */
  refreshKey?: number;
}) {
  const [activeTab, setActiveTab] = useState<"Campaigns" | "Analytics">("Campaigns");
  const [range, setRange] = useState<DateRangeKey>("today");
  const [customRange, setCustomRange] = useState<CustomRange | null>(null);
  // Today / This Week / This Month count from the real today: worked out again
  // on every refresh and live reload, so a page left open past midnight moves on.
  const [reloadKey, setReloadKey] = useState(0);
  const [today, setToday] = useState(() => toYMD(new Date()));
  const reloadSeen = `${liveKey}:${reloadKey}`;
  const [seenReload, setSeenReload] = useState(reloadSeen);
  if (seenReload !== reloadSeen) { setSeenReload(reloadSeen); setToday(toYMD(new Date())); }
  // `today` only changes the bounds when the day itself changes
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const bounds = useMemo(() => serverDateBounds(range, customRange), [range, customRange, today]);
  const rangeLabel = dateRangeLabel(range, customRange);
  // Everything below reloads on pull-to-refresh / Retry and on live changes.
  const refreshKey = reloadKey + liveKey;
  const [refreshing, setRefreshing] = useState(false);

  // ---- data ----
  const [records, setRecords] = useState<AdSpendRecord[]>([]);
  const [adLevel, setAdLevel] = useState<AdLevelSpendRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [scopedLeadStats, setScopedLeadStats] = useState<CampaignLeadStats[]>([]);
  const [allTimeLeadStats, setAllTimeLeadStats] = useState<CampaignLeadStats[]>([]);
  const [dailyStats, setDailyStats] = useState<CampaignDailyStat[]>([]);
  const [leadsStats, setLeadsStats] = useState<LeadSummaryStats>(ZERO_SUMMARY);
  const [adLevelLeadStats, setAdLevelLeadStats] = useState<AdLevelLeadStat[]>([]);

  const refetchAdLevel = useCallback(async () => {
    const [a, s] = await Promise.all([apiListAdLevelSpend().catch(() => null), apiGetAdLevelLeadStats().catch(() => null)]);
    if (a) setAdLevel(a);
    if (s) setAdLevelLeadStats(s);
  }, []);

  // All-time rows (the website loads these once for Admins). Each loads on its
  // own like the website, so one failing doesn't blank the others.
  const lastLive = useRef(liveKey);
  useEffect(() => {
    let cancelled = false;
    const quiet = lastLive.current !== liveKey;
    lastLive.current = liveKey;
    if (!quiet) setLoadError("");
    Promise.allSettled([apiListAdSpend(), apiListAdLevelSpend(), apiGetCampaignLeadStats(), apiGetAdLevelLeadStats()])
      .then(([r, a, s, al]) => {
        if (cancelled) return;
        if (r.status === "fulfilled") setRecords(r.value);
        if (a.status === "fulfilled") setAdLevel(a.value);
        if (s.status === "fulfilled") setAllTimeLeadStats(s.value);
        if (al.status === "fulfilled") setAdLevelLeadStats(al.value);
        const failed = [r, a, s, al].find((x): x is PromiseRejectedResult => x.status === "rejected");
        if (failed && !quiet) setLoadError(failed.reason instanceof Error ? failed.reason.message : "Could not load campaigns.");
        else if (!failed) setLoadError("");
      })
      .finally(() => { if (!cancelled) { setLoading(false); setRefreshing(false); } });
    return () => { cancelled = true; };
  }, [reloadKey, liveKey]);

  // Date-Range-scoped numbers.
  useEffect(() => {
    let cancelled = false;
    apiGetCampaignLeadStats(bounds.dateFrom, bounds.dateTo).then(r => { if (!cancelled) setScopedLeadStats(r); }).catch(() => {});
    apiGetCampaignDailyStats(bounds.dateFrom, bounds.dateTo).then(r => { if (!cancelled) setDailyStats(r); }).catch(() => {});
    return () => { cancelled = true; };
  }, [bounds, refreshKey]);

  // ---- Campaigns-tab campaign filter (also narrows the tiles while that tab is open) ----
  const [campaignFilters, setCampaignFilters] = useState<string[]>([]);
  const campaignFilterActive = activeTab === "Campaigns" && campaignFilters.length > 0;
  const selectedNames = useMemo(() => new Set(campaignFilters.map(n => n.toLowerCase())), [campaignFilters]);
  const inSelected = useCallback((name: string | undefined) => !campaignFilterActive || (!!name && selectedNames.has(name.toLowerCase())), [campaignFilterActive, selectedNames]);

  useEffect(() => {
    let cancelled = false;
    // campaignLeadsOnly: Data Calling leads never count here.
    apiGetCampaignLeadSummary({ ...bounds, campaign: campaignFilterActive ? campaignFilters : undefined, campaignLeadsOnly: true })
      .then(r => { if (!cancelled) setLeadsStats(r); })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [bounds, campaignFilterActive, campaignFilters, refreshKey]);

  // ---- campaign lists (campaignBuilder.ts) ----
  const scopedMap = useMemo(() => new Map(scopedLeadStats.map(s => [s.campaign.toLowerCase(), s])), [scopedLeadStats]);
  const allTimeMap = useMemo(() => new Map(allTimeLeadStats.map(s => [s.campaign.toLowerCase(), s])), [allTimeLeadStats]);
  const recordInRange = useCallback((r: { date: string }) => {
    if (!bounds.dateFrom || !bounds.dateTo) return true;
    return r.date >= bounds.dateFrom && r.date <= bounds.dateTo;
  }, [bounds]);
  const listResult = useMemo(() => buildCampaignsList(records.filter(recordInRange), scopedMap), [records, recordInRange, scopedMap]);
  const campaignsList = listResult.items;
  const campaignsListAllTime = useMemo(() => buildCampaignsList(records, allTimeMap).items, [records, allTimeMap]);
  const campaignByName = useMemo(() => {
    const m: Record<string, CampaignItem> = {};
    campaignsListAllTime.forEach(c => { m[c.name.toLowerCase()] = c; });
    return m;
  }, [campaignsListAllTime]);

  const platformReportedLeadsTotal = campaignFilterActive
    ? campaignsList.filter(c => inSelected(c.name)).reduce((s, c) => s + c.platformReportedLeads, 0)
    : listResult.platformReportedTotal;
  const campaignLeadsTotal = campaignsList.filter(c => inSelected(c.name)).reduce((s, c) => s + c.totalLeads, 0);
  const dailyFiltered = useMemo(
    () => (campaignFilterActive ? dailyStats.filter(r => selectedNames.has(r.campaign.toLowerCase())) : dailyStats),
    [dailyStats, campaignFilterActive, selectedNames]
  );
  const activeCampaigns = useMemo(() => campaignsList.filter(c => c.status === "Active" && inSelected(c.name)), [campaignsList, inSelected]);
  const summary = {
    activeCampaigns: activeCampaigns.length,
    totalLeads: leadsStats.totalLeads,
    qualifiedLeads: dailyFiltered.reduce((s, r) => s + r.qualifiedLeads, 0),
    siteVisits: leadsStats.siteVisitScheduled + leadsStats.siteVisitDone,
    followUps: leadsStats.followUps,
    callBacks: leadsStats.callBacks
  };

  // Every campaign ever seen, Meta first, then Google, then Other.
  const campaignOptions = useMemo(() => {
    const order = ["Meta", "Google", "Other"];
    const seen = new Set<string>();
    return [...campaignsListAllTime]
      .sort((a, b) => order.indexOf(a.platform) - order.indexOf(b.platform))
      .filter(c => !seen.has(c.name) && !!seen.add(c.name))
      .map(c => c.name);
  }, [campaignsListAllTime]);

  // ---- tiles ----
  const [selectedCategory, setSelectedCategory] = useState<string | null>(null);
  const [chartCategory, setChartCategory] = useState<ChartCategory>("Total Leads");
  const [drillSearch, setDrillSearch] = useState("");

  const openTile = (label: string) => {
    if ((CHART_CATEGORIES as readonly string[]).includes(label)) setChartCategory(label as ChartCategory);
    if (label === "Active Campaigns") {
      setSelectedCategory(prev => (prev === label ? null : label));
      setDrillSearch("");
      return;
    }
    setSelectedCategory(null);
    onOpenLeads({
      title: label,
      subtitle: rangeLabel,
      filters: { ...bounds, campaign: campaignFilterActive ? campaignFilters : undefined, campaignLeadsOnly: true, status: CATEGORY_STATUS_CODES[label] },
      searchPlaceholder: "Search name, phone, campaign...",
      emptyText: "No leads found for this category."
    });
  };

  const drillCampaigns = useMemo(() => {
    const q = drillSearch.trim().toLowerCase();
    return q ? activeCampaigns.filter(c => c.name.toLowerCase().includes(q)) : activeCampaigns;
  }, [activeCampaigns, drillSearch]);

  // ---- Campaigns tab list ----
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedStatuses, setSelectedStatuses] = useState<string[]>([]);
  const [visibleCols, setVisibleCols] = useState(CAMPAIGN_DEFAULT_VISIBLE_COLUMNS);
  const [colsOpen, setColsOpen] = useState(false);
  // Website TablePagination: one page at a time, the app starts at 5 rows (user's choice), Rows per page picks more.
  const [campPage, setCampPage] = useState(1);
  const [campSize, setCampSize] = useState(DEFAULT_PAGE_SIZE);
  const scrollRef = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const listY = useRef(0);
  const goCampPage = (p: number) => { scrollRef.current?.scrollTo({ y: Math.max(0, listY.current - 8), animated: false }); setCampPage(p); };

  // Ad sets per campaign, biggest spender first (for the "Ad set name" column).
  const adSetsByCampaign = useMemo(() => {
    const byAd: Record<string, { campaign: string; adSetName: string; spend: number }> = {};
    adLevel.forEach(r => {
      if (!byAd[r.adId]) byAd[r.adId] = { campaign: r.campaignName.toLowerCase(), adSetName: r.adSetName, spend: 0 };
      byAd[r.adId].spend += r.spend;
    });
    const out: Record<string, string[]> = {};
    Object.values(byAd).sort((a, b) => b.spend - a.spend).forEach(a => {
      if (!a.adSetName) return;
      if (!out[a.campaign]) out[a.campaign] = [];
      if (!out[a.campaign].includes(a.adSetName)) out[a.campaign].push(a.adSetName);
    });
    return out;
  }, [adLevel]);

  // By default only Active campaigns; picked campaigns show whatever their
  // status; the Status filter wins.
  const filteredCampaigns = useMemo(() => campaignsList.filter(c => {
    const status = campaignByName[c.name.toLowerCase()]?.status ?? c.status;
    const matchesSearch = !searchQuery || c.name.toLowerCase().includes(searchQuery.toLowerCase());
    const matchesStatus = selectedStatuses.length > 0 ? selectedStatuses.includes(status) : campaignFilterActive || status === "Active";
    return matchesSearch && matchesStatus && inSelected(c.name);
  }), [campaignsList, campaignByName, searchQuery, selectedStatuses, campaignFilterActive, inSelected]);

  useEffect(() => { setCampPage(1); }, [searchQuery, selectedStatuses, campaignFilters, bounds]);

  const toggleCol = (k: CampaignColumnKey) => setVisibleCols(p => ({ ...p, [k]: !p[k] }));
  const toggleAllCols = () => {
    const allOn = CAMPAIGN_COLUMNS.every(c => visibleCols[c.key]);
    const next = { ...visibleCols };
    CAMPAIGN_COLUMNS.forEach(c => { next[c.key] = !allOn; });
    setVisibleCols(next);
  };

  const pagedCampaigns = filteredCampaigns.slice((campPage - 1) * campSize, campPage * campSize);
  const faint = (text: string) => <CellText faint>{text}</CellText>;
  const v = visibleCols;
  const campaignColumns: WebColumn<CampaignItem>[] = [
    {
      key: "name",
      width: 170,
      header: <HeaderSearch label="Campaign Name" value={searchQuery} onChange={setSearchQuery} placeholder="Filter campaign..." />,
      render: r => <CellText strong lines={3}>{r.name}</CellText>
    },
    { key: "totalLeads", width: 90, header: "Total Leads", render: r => <CellText>{r.totalLeads}</CellText> },
    ...(v.status ? [{
      key: "status",
      width: 150,
      header: <SearchMultiSelect variant="header" label="Campaign Status" options={CAMPAIGN_STATUSES} selected={selectedStatuses} onChange={setSelectedStatuses} />,
      render: (r: CampaignItem) => <StatusBadge status={r.status} />
    }] : []),
    ...(v.qualifiedLeads ? [{ key: "qualifiedLeads", width: 100, header: "Qualified Leads", render: (r: CampaignItem) => <CellText>{r.qualifiedLeads}</CellText> }] : []),
    ...(v.unqualifiedLeads ? [{ key: "unqualifiedLeads", width: 110, header: "Unqualified Leads", render: (r: CampaignItem) => <CellText>{r.unqualifiedLeads}</CellText> }] : []),
    ...(v.siteVisit ? [{ key: "siteVisit", width: 90, header: "Site Visit", render: (r: CampaignItem) => <CellText>{r.siteVisit}</CellText> }] : []),
    ...(v.cpl ? [{ key: "cpl", width: 90, header: "CPL", render: (r: CampaignItem) => <CellText strong>{r.cpl.toFixed(2)}</CellText> }] : []),
    ...(v.date ? [{ key: "date", width: 80, header: "Date", render: () => faint("—") }] : []),
    ...(v.ctr ? [{
      key: "ctr", width: 80, header: "CTR",
      render: (r: CampaignItem) => (r.clicks !== null && r.impressions ? <CellText>{`${((r.clicks / r.impressions) * 100).toFixed(2)}%`}</CellText> : faint("—"))
    }] : []),
    ...(v.clicks ? [{ key: "clicks", width: 90, header: "Clicks", render: (r: CampaignItem) => (r.clicks !== null ? <CellText>{r.clicks.toLocaleString("en-IN")}</CellText> : faint("—")) }] : []),
    ...(v.adSetName ? [{
      key: "adSetName", width: 180, header: "Ad Set Name",
      render: (r: CampaignItem) => {
        const adSets = adSetsByCampaign[r.name.toLowerCase()] || [];
        if (adSets.length === 0) return faint("—");
        return (
          <Text style={styles.cell} numberOfLines={3}>
            {adSets[0]}
            {adSets.length > 1 && <Text style={styles.more}>{`  +${adSets.length - 1} more`}</Text>}
          </Text>
        );
      }
    }] : []),
    ...(v.impressions ? [{ key: "impressions", width: 110, header: "Impressions", render: (r: CampaignItem) => (r.impressions !== null ? <CellText>{r.impressions.toLocaleString("en-IN")}</CellText> : faint("—")) }] : []),
    ...(v.source ? [{ key: "source", width: 110, header: "Source", render: (r: CampaignItem) => <PlatformLabel text={r.platform} /> }] : []),
    ...(v.qcpl ? [{
      key: "qcpl", width: 90, header: "QCPL",
      render: (r: CampaignItem) => (r.qualifiedLeads > 0 ? <CellText>{computeCPL(r.spend, r.qualifiedLeads).toFixed(2)}</CellText> : faint("—"))
    }] : [])
  ];

  if (!isAdmin(user)) {
    return <View style={styles.page}><Text style={[ui.muted, styles.pad]}>Campaigns is for Admins only.</Text></View>;
  }

  const tiles: { label: string; value: number; color: string; subtitle?: string }[] = [
    { label: "Total Leads", value: campaignLeadsTotal, color: colors.text, subtitle: `${platformReportedLeadsTotal.toLocaleString("en-IN")} reported by Meta/Google` },
    { label: "Qualified Leads", value: summary.qualifiedLeads, color: "#E11D48" },
    { label: "Site Visits", value: summary.siteVisits, color: "#F59E0B" },
    { label: "Follow Ups", value: summary.followUps, color: "#3B82F6" },
    { label: "Call Backs", value: summary.callBacks, color: "#F97316" }
  ];
  const cells = [...tiles, null];

  return (
    <View style={styles.page}>
      <StickyScrollView
        ref={scrollRef}
        style={styles.page}
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); setReloadKey(k => k + 1); }} />}
      >
        <View style={styles.segment}>
          {(["Campaigns", "Analytics"] as const).map(t => (
            <Pressable key={t} onPress={() => setActiveTab(t)} style={[styles.segBtn, activeTab === t && styles.segOn]}>
              <Text style={[styles.segText, activeTab === t && styles.segTextOn]}>{t === "Campaigns" ? "Campaigns" : "Campaigns Analytics"}</Text>
            </Pressable>
          ))}
        </View>

        {!!loadError && <LoadError message={loadError} onRetry={() => setReloadKey(k => k + 1)} />}

        {/* Date Range + tiles — shown on both tabs */}
        <View style={styles.tilesCard}>
          <View style={styles.tilesHead}>
            <DateRangeBar range={range} customRange={customRange} onPresetChange={v => { setRange(v); setCustomRange(null); }} onCustomApply={r => { setCustomRange(r); setRange("custom"); }} />
          </View>
          <Pressable onPress={() => openTile("Active Campaigns")} style={({ pressed }) => [styles.hero, (pressed || selectedCategory === "Active Campaigns") && styles.pressed]}>
            <View style={styles.heroText}>
              <Text style={styles.tileLabel}>Active Campaigns</Text>
              {loading ? <ActivityIndicator size="small" /> : <Text style={styles.heroValue}>{summary.activeCampaigns}</Text>}
            </View>
            <ChevronRight size={16} color={colors.textFaint} style={selectedCategory === "Active Campaigns" ? styles.rotated : undefined} />
          </Pressable>
          <View style={styles.grid}>
            {cells.map((t, i) => {
              const edge = [i % 3 !== 2 && styles.rightLine, i < 3 && styles.bottomLine];
              if (!t) return <View key="blank" style={[styles.tile, ...edge]} />;
              return (
                <Pressable key={t.label} onPress={() => openTile(t.label)} style={({ pressed }) => [styles.tile, ...edge, pressed && styles.pressed]}>
                  <Text style={styles.tileLabel} numberOfLines={2}>{t.label}</Text>
                  <View>
                    <View style={styles.tileBottom}>
                      {loading ? <ActivityIndicator size="small" /> : <Text style={[styles.tileValue, { color: t.color }]}>{t.value}</Text>}
                      <ChevronRight size={13} color={colors.textFaint} />
                    </View>
                    {!!t.subtitle && !loading && <Text style={styles.tileSub} numberOfLines={2}>{t.subtitle}</Text>}
                  </View>
                </Pressable>
              );
            })}
          </View>
        </View>

        {/* Active Campaigns drill-down */}
        {selectedCategory === "Active Campaigns" && (
          <WebTable
            columns={[
              {
                key: "name", width: 170,
                header: <HeaderSearch label="Campaign Name" value={drillSearch} onChange={setDrillSearch} placeholder="Search campaign..." />,
                render: (c: CampaignItem) => <CellText strong lines={3}>{c.name}</CellText>
              },
              { key: "totalLeads", width: 90, header: "Total Leads", render: (c: CampaignItem) => <CellText>{c.totalLeads}</CellText> },
              { key: "qualifiedLeads", width: 100, header: "Qualified Leads", render: (c: CampaignItem) => <CellText>{c.qualifiedLeads}</CellText> },
              { key: "siteVisit", width: 90, header: "Site Visit", render: (c: CampaignItem) => <CellText>{c.siteVisit}</CellText> }
            ]}
            rows={drillCampaigns}
            rowKey={c => c.id}
            stickyFirst
            toolbar={
              <View style={styles.drillHead}>
                <Text style={ui.cardTitle}>Active Campaigns</Text>
                <Pressable onPress={() => setSelectedCategory(null)} hitSlop={10} accessibilityLabel="Close"><X size={18} color={colors.textFaint} /></Pressable>
              </View>
            }
            empty={<Text style={styles.emptyText}>No campaigns found.</Text>}
          />
        )}

        {activeTab === "Analytics" ? (
          <CampaignsAnalyticsTab
            bounds={bounds}
            records={records}
            adLevel={adLevel}
            adLevelLeadStats={adLevelLeadStats}
            refetchAdLevel={refetchAdLevel}
            campaignsList={campaignsList}
            campaignsListAllTime={campaignsListAllTime}
            campaignByName={campaignByName}
            campaignOptions={campaignOptions}
            dailyStats={dailyStats}
            totalLeads={summary.totalLeads}
            chartCategory={chartCategory}
            loading={loading}
            refreshKey={refreshKey}
            onOpenLeads={onOpenLeads}
            dateButton={<DateRangeBar variant="button" range={range} customRange={customRange} onPresetChange={v => { setRange(v); setCustomRange(null); }} onCustomApply={r => { setCustomRange(r); setRange("custom"); }} />}
          />
        ) : (
          <View onLayout={e => { listY.current = e.nativeEvent.layout.y; }}>
            {/* Website Campaigns table: "All Campaigns" + Settings toolbar, then the table with its pager. */}
            <WebTable
              columns={campaignColumns}
              rows={pagedCampaigns}
              rowKey={r => r.id}
              stickyFirst
              loading={loading}
              toolbar={
                <View style={styles.toolbar}>
                  <SearchMultiSelect variant="toolbar" label="Campaigns" placeholder="All Campaigns" options={campaignOptions} selected={campaignFilters} onChange={setCampaignFilters} logos />
                  <SettingsButton onPress={() => setColsOpen(true)} />
                </View>
              }
              empty={<Text style={styles.emptyText}>No campaigns found matching filter.</Text>}
              footer={<Pager page={campPage} pageSize={campSize} total={filteredCampaigns.length} onPage={goCampPage} onPageSize={setCampSize} rowLabel="Campaign" layout="table" />}
            />
          </View>
        )}
      </StickyScrollView>

      <ColumnsSheet open={colsOpen} onClose={() => setColsOpen(false)} columns={CAMPAIGN_COLUMNS} visible={visibleCols} onToggle={toggleCol} onToggleAll={toggleAllCols} />
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.page },
  content: { padding: 16, gap: 12, paddingBottom: 32 },
  pad: { padding: 24 },
  segment: { flexDirection: "row", backgroundColor: "#F1F3F6", borderRadius: 11, padding: 3 },
  segBtn: { flex: 1, height: 38, borderRadius: 9, alignItems: "center", justifyContent: "center" },
  segOn: { backgroundColor: colors.white, elevation: 1 },
  segText: { fontSize: 13, fontWeight: "600", color: colors.textSoft },
  segTextOn: { color: colors.navy, fontWeight: "700" },
  error: { fontSize: 13, color: colors.error },
  tilesCard: { backgroundColor: colors.white, borderRadius: 16, borderWidth: 1, borderColor: LINE, overflow: "hidden" },
  tilesHead: { height: 46, paddingHorizontal: 14, backgroundColor: "#F3F4F6", borderBottomWidth: 1, borderBottomColor: LINE, flexDirection: "row", alignItems: "center" },
  hero: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", padding: 14, borderBottomWidth: 1, borderBottomColor: LINE },
  heroText: { gap: 2 },
  heroValue: { fontSize: 30, lineHeight: 36, fontWeight: "800", letterSpacing: -0.6, color: colors.text },
  rotated: { transform: [{ rotate: "90deg" }] },
  grid: { flexDirection: "row", flexWrap: "wrap" },
  tile: { width: "33.333%", minHeight: 96, paddingHorizontal: 12, paddingVertical: 11, justifyContent: "space-between" },
  rightLine: { borderRightWidth: 1, borderRightColor: LINE },
  bottomLine: { borderBottomWidth: 1, borderBottomColor: LINE },
  pressed: { backgroundColor: colors.activeCard },
  tileLabel: { fontSize: 11.5, lineHeight: 15, color: colors.textSoft },
  tileBottom: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  tileValue: { fontSize: 21, lineHeight: 24, fontWeight: "700" },
  tileSub: { fontSize: 9.5, lineHeight: 12, color: colors.textFaint, marginTop: 2 },
  drillHead: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 16, paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: "#F1F5F9" },
  toolbar: { flexDirection: "row", flexWrap: "wrap", justifyContent: "flex-end", alignItems: "center", gap: 10, padding: 14, borderBottomWidth: 1, borderBottomColor: "#F1F5F9" },
  emptyText: { fontSize: 13, color: colors.textFaint, fontStyle: "italic" },
  cell: { fontSize: 13.5, color: "#334155" },
  more: { fontSize: 10.5, fontWeight: "700", color: colors.textFaint }
});
