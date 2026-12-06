// Reports → Marketing Reports (Admin only — website components/reports/MarketingReports.tsx).
// One set of filters (Campaigns / Date Range / Property / Team / Source)
// drives the number cards and both project reports, from
// GET /ad-spend/marketing-project-stats. Team narrows leads only (ads have no agent).
//   Cards: Active Campaigns (opens the campaign list here) · Total Leads ·
//          Qualified Leads · RNR · Follow Ups · Call Backs · Site Visits
//   Project-wise Lead Report · Project-wise Site Visits Report — each with
//   Columns (usual columns on, extra ones off) and a project search.
// Every count opens the leads / site visits behind it (onOpenDetail).
import React, { useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from "react-native";
import { SlidersHorizontal } from "lucide-react-native";
import { apiGetDistinctCampaigns } from "../api";
import { apiListAdSpend } from "../apiCampaigns";
import { MarketingSource, QUALIFIED_STATUS_FILTER, ReportLeadFilters, UNQUALIFIED_STATUS_FILTER } from "../apiReports";
import {
  apiGetMarketingProjectStats, MarketingProjectRow, MarketingProjectStats, MarketingSiteVisitRow, ZERO_MARKETING_STATS
} from "../apiReportsAdmin";
import { fullName, useDirectory } from "../directory";
import type { ReportDetail } from "../reportDetail";
import RangePicker, { YmdRange } from "../components/RangePicker";
import MultiSelect from "../components/MultiSelect";
import Pager, { DEFAULT_PAGE_SIZE, usePagination } from "../components/Pager";
import { rowStyles } from "../components/ReportRows";
import LoadError from "../components/LoadError";
import { ColumnsSheet, SearchBox } from "./campaignsUi";
import { colors } from "../theme";

const NOT_SET = "Not set";
const SOURCE_OPTIONS: { value: MarketingSource; label: string }[] = [
  { value: "META", label: "Meta" },
  { value: "GOOGLE", label: "Google" },
  { value: "DATA", label: "Data" }
];
const QUALIFIED_CODES = [QUALIFIED_STATUS_FILTER];
const UNQUALIFIED_CODES = [UNQUALIFIED_STATUS_FILTER];
const C = { black: "#0F172A", green: "#16A34A", red: "#FF0000", orange: "#FF8C00", blue: "#0084FF" };

const formatCurrency = (v: number) => `₹${Math.round(v).toLocaleString("en-IN")}`;
const formatCpl = (spend: number, leads: number) =>
  leads > 0 ? `₹${(spend / leads).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : "—";
const formatPercent = (part: number, whole: number) => (whole > 0 ? `${((part / whole) * 100).toFixed(1)}%` : "—");

type ProjectRow = { propertyId: string | null; propertyName: string | null };
/** A cell: plain text, or a count that opens its list. */
type Cell = { text: string } | { count: number; open: () => void };
interface Column<R> { key: string; label: string; menuLabel?: string; extra?: boolean; cell: (r: R) => Cell }

function CellView({ cell }: { cell: Cell }) {
  if ("text" in cell) return <Text style={styles.cellVal}>{cell.text}</Text>;
  if (!cell.count) return <Text style={styles.cellVal}>0</Text>;
  return (
    <Pressable onPress={cell.open} hitSlop={6}>
      <Text style={[styles.cellVal, styles.link]}>{cell.count.toLocaleString("en-IN")}</Text>
    </Pressable>
  );
}

/** Website ProjectReportTable, phone-sized: one card per project. */
function ProjectReport<R extends ProjectRow>({ title, columns, menu, rows, loading, resetKey, emptyText }: {
  title: string;
  columns: Column<R>[];
  /** Which columns Columns lists (others always show). Left out = all. */
  menu?: string[];
  rows: R[];
  loading: boolean;
  resetKey: string;
  emptyText: string;
}) {
  const [visible, setVisible] = useState<Record<string, boolean>>(() => Object.fromEntries(columns.map(c => [c.key, !c.extra])));
  const [colsOpen, setColsOpen] = useState(false);
  const [search, setSearch] = useState("");
  const menuCols = (menu ? menu.map(k => columns.find(c => c.key === k)).filter((c): c is Column<R> => !!c) : columns)
    .map(c => ({ key: c.key, label: c.menuLabel ?? c.label }));
  const q = search.trim().toLowerCase();
  const filtered = q ? rows.filter(r => (r.propertyName ?? NOT_SET).toLowerCase().includes(q)) : rows;
  const shownCols = columns.filter(c => visible[c.key]);
  // Website ProjectReportTable: usePagination(rows, …, resetKey|search) with rows per page.
  const pg = usePagination(filtered, DEFAULT_PAGE_SIZE, `${resetKey}|${search}`);

  return (
    <View style={styles.card}>
      <View style={styles.cardHead}>
        <Text style={styles.cardTitle}>{title}</Text>
        <Pressable onPress={() => setColsOpen(true)} style={styles.colsBtn} hitSlop={4}>
          <SlidersHorizontal size={14} color={colors.navy} />
          <Text style={styles.colsText}>Columns</Text>
        </Pressable>
      </View>
      <View style={styles.row}><SearchBox value={search} onChange={setSearch} placeholder="Search project..." /></View>
      {loading && rows.length === 0 ? (
        <ActivityIndicator style={styles.loader} color={colors.primary} />
      ) : filtered.length === 0 ? (
        <Text style={rowStyles.empty}>{q ? `No project matches "${search.trim()}".` : emptyText}</Text>
      ) : (
        <View style={styles.list}>
          {pg.pageRows.map(r => (
            <View key={r.propertyId ?? NOT_SET} style={styles.project}>
              <Text style={[styles.projectName, !r.propertyId && styles.notSet]}>{r.propertyName ?? NOT_SET}</Text>
              <View style={styles.grid}>
                {shownCols.map(c => (
                  <View key={c.key} style={styles.cell}>
                    <Text style={styles.cellLabel} numberOfLines={1}>{c.label}</Text>
                    <CellView cell={c.cell(r)} />
                  </View>
                ))}
              </View>
            </View>
          ))}
          <Pager {...pg.pagerProps} rowLabel="Row" />
        </View>
      )}
      <ColumnsSheet
        open={colsOpen}
        onClose={() => setColsOpen(false)}
        columns={menuCols}
        visible={visible}
        onToggle={k => setVisible(prev => ({ ...prev, [k]: !prev[k] }))}
        onToggleAll={() => {
          const allOn = menuCols.every(c => visible[c.key]);
          setVisible(prev => ({ ...prev, ...Object.fromEntries(menuCols.map(c => [c.key, !allOn])) }));
        }}
      />
    </View>
  );
}

export default function MarketingReportsTab({ range, onRangeChange, allTimeRange, refreshKey, liveKey = 0, onOpenDetail }: {
  range: YmdRange;
  onRangeChange: (r: YmdRange) => void;
  allTimeRange: YmdRange;
  refreshKey: number;
  /** Live server change: reload quietly. */
  liveKey?: number;
  onOpenDetail: (d: ReportDetail) => void;
}) {
  const { users, properties } = useDirectory();

  // ---- Filters ----
  const [campaignFilter, setCampaignFilter] = useState<string[]>([]);
  const [propertyFilter, setPropertyFilter] = useState<string[]>([]);
  const [teamFilter, setTeamFilter] = useState<string[]>([]); // manager ids
  const [sourceFilter, setSourceFilter] = useState<string[]>([]); // labels

  // Campaign names from both sides: ad-platform spend and CRM leads.
  const [adNames, setAdNames] = useState<string[]>([]);
  const [leadCampaigns, setLeadCampaigns] = useState<string[]>([]);
  useEffect(() => {
    let cancelled = false;
    apiGetDistinctCampaigns({}).then(r => { if (!cancelled) setLeadCampaigns(r); }).catch(() => {});
    apiListAdSpend().then(r => { if (!cancelled) setAdNames(r.map(x => x.accountName)); }).catch(() => {});
    return () => { cancelled = true; };
  }, []);
  const campaignOptions = useMemo(() => {
    const byKey = new Map<string, string>();
    [...adNames, ...leadCampaigns].forEach(name => {
      const t = name?.trim();
      if (t && !byKey.has(t.toLowerCase())) byKey.set(t.toLowerCase(), t);
    });
    return Array.from(byKey.values()).sort((a, b) => a.localeCompare(b));
  }, [adNames, leadCampaigns]);
  const propertyOptions = useMemo(() => [...properties.map(p => p.name).sort((a, b) => a.localeCompare(b)), NOT_SET], [properties]);
  const teamOptions = useMemo(
    () => users.filter(u => u.role_type === "MANAGER").map(u => ({ id: u.id, label: `${fullName(u)}'s team` })).sort((a, b) => a.label.localeCompare(b.label)),
    [users]
  );
  const teamAgentIds = useMemo(() => {
    const managerIds = teamFilter;
    if (managerIds.length === 0) return undefined;
    const ids = new Set<string>();
    managerIds.forEach(mid => { ids.add(mid); users.filter(u => u.manager_id === mid).forEach(u => ids.add(u.id)); });
    return Array.from(ids);
  }, [teamFilter, users]);
  const sourceValues = sourceFilter.map(l => SOURCE_OPTIONS.find(o => o.label === l)?.value).filter((x): x is MarketingSource => !!x);

  // ---- Data ----
  const filters = {
    dateFrom: range.start,
    dateTo: range.end,
    campaign: campaignFilter.length > 0 ? campaignFilter : undefined,
    propertyId: properties.filter(p => propertyFilter.includes(p.name)).map(p => p.id),
    noProperty: propertyFilter.includes(NOT_SET) || undefined,
    assignedAgentId: teamAgentIds,
    source: sourceValues.length > 0 ? sourceValues : undefined
  };
  const filtersKey = JSON.stringify(filters);
  const [stats, setStats] = useState<MarketingProjectStats>(ZERO_MARKETING_STATS);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [retryKey, setRetryKey] = useState(0);
  const lastLive = useRef(liveKey);
  useEffect(() => {
    let cancelled = false;
    const quiet = lastLive.current !== liveKey;
    lastLive.current = liveKey;
    if (!quiet) { setLoading(true); setLoadError(""); }
    apiGetMarketingProjectStats(filters)
      .then(r => { if (!cancelled) setStats(r); })
      // Keep the previous numbers on a transient failure, with a Retry above them.
      .catch(err => { if (!cancelled) setLoadError(err instanceof Error ? err.message : "Could not load the report."); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
    // filtersKey covers every filter value
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filtersKey, refreshKey, retryKey, liveKey]);

  // Same filters as the numbers, so a list matches its count.
  const drillFilters: ReportLeadFilters = {
    dateFrom: filters.dateFrom,
    dateTo: filters.dateTo,
    campaign: filters.campaign,
    campaignIgnoreCase: true,
    propertyId: filters.propertyId.length > 0 ? filters.propertyId : undefined,
    noProperty: filters.noProperty,
    assignedAgentId: filters.assignedAgentId,
    sourceBucket: filters.source,
    excludeBulkUpload: true
  };

  // ---- Cards ----
  const [campaignsOpen, setCampaignsOpen] = useState(false);
  const [campaignPage, setCampaignPage] = useState(1);
  const [campaignSize, setCampaignSize] = useState(DEFAULT_PAGE_SIZE);
  useEffect(() => { setCampaignPage(1); }, [filtersKey]);
  const k = stats.kpis;
  const cards: { label: string; value: number; color: string; status?: string[] }[] = [
    { label: "Active Campaigns", value: k.activeCampaigns, color: C.black },
    { label: "Total Leads", value: k.totalLeads, color: C.green },
    { label: "Qualified Leads", value: k.qualified, color: C.red, status: QUALIFIED_CODES },
    { label: "RNR", value: k.rnr, color: C.orange, status: ["RNR"] },
    { label: "Follow Ups", value: k.followUps, color: C.blue, status: ["FOLLOWUP"] },
    { label: "Call Backs", value: k.callBacks, color: C.orange, status: ["CALL_BACK"] },
    { label: "Site Visits", value: k.siteVisits, color: C.blue, status: ["SITE_VISIT_SCHEDULED", "SITE_VISIT_DONE"] }
  ];
  const pressCard = (c: (typeof cards)[number]) => {
    if (c.label === "Active Campaigns") { setCampaignsOpen(o => !o); return; }
    onOpenDetail({ view: "leads", title: c.label, filters: { ...drillFilters, status: c.status } });
  };

  // ---- A project row's count → its leads / site visits ----
  const projectOf = (r: ProjectRow) => (r.propertyId ? { propertyId: [r.propertyId], noProperty: undefined } : { propertyId: undefined, noProperty: true });
  const projectName = (r: ProjectRow) => r.propertyName ?? NOT_SET;
  const leads = (r: ProjectRow, value: number, label: string, status?: string[]): Cell => ({
    count: value,
    open: () => onOpenDetail({ view: "leads", title: `${projectName(r)} · ${label}`, filters: { ...drillFilters, ...projectOf(r), status } })
  });
  const visits = (r: ProjectRow, value: number, label: string, match?: "missed" | "upcoming"): Cell => ({
    count: value,
    open: () => onOpenDetail({
      view: "site-visits",
      title: `${projectName(r)} · ${label}`,
      match,
      filters: { mode: "LEADS", dateFrom: filters.dateFrom, dateTo: filters.dateTo, campaign: filters.campaign, assignedAgentId: filters.assignedAgentId, source: filters.source, ...projectOf(r) }
    })
  });

  const leadColumns: Column<MarketingProjectRow>[] = [
    { key: "spend", label: "Amount Spend", cell: r => ({ text: r.spend > 0 ? formatCurrency(r.spend) : "—" }) },
    { key: "total", label: "Grand Total", cell: r => leads(r, r.totalLeads, "Leads") },
    { key: "cpl", label: "CPL", cell: r => ({ text: r.spend > 0 ? formatCpl(r.spend, r.totalLeads) : "—" }) },
    { key: "qualified", label: "Qualified", menuLabel: "Qualified Leads", cell: r => leads(r, r.qualified, "Qualified", QUALIFIED_CODES) },
    { key: "followups", label: "Followup", cell: r => leads(r, r.followUps, "Followup", ["FOLLOWUP"]) },
    { key: "workable", label: "Workable % (Q/G)", cell: r => ({ text: formatPercent(r.qualified, r.totalLeads) }) },
    { key: "lowBudget", label: "Low Budget", extra: true, cell: r => leads(r, r.lowBudget, "Low Budget", ["LOW_BUDGET"]) },
    { key: "otherReq", label: "Other Req.", extra: true, cell: r => leads(r, r.otherRequirement, "Other Requirement", ["OTHER_REQUIREMENT"]) },
    { key: "unqualified", label: "Unqualified", menuLabel: "Unqualified Leads", extra: true, cell: r => leads(r, r.unqualified, "Unqualified", UNQUALIFIED_CODES) },
    { key: "rnr", label: "RNR", extra: true, cell: r => leads(r, r.rnr, "RNR", ["RNR"]) }
  ];
  const svColumns: Column<MarketingSiteVisitRow>[] = [
    { key: "total", label: "Total Site Visits", cell: r => visits(r, r.totalSiteVisits, "Site Visits") },
    { key: "leadScheduled", label: "Lead SV Scheduled", cell: r => visits(r, r.leadsScheduled, "Lead SV Scheduled") },
    { key: "svScheduled", label: "SV Scheduled", cell: r => visits(r, r.svScheduled, "SV Scheduled", "upcoming") },
    { key: "completed", label: "SV Completed L", menuLabel: "SV Completed Leads", cell: r => leads(r, r.leadsCompleted, "SV Completed", ["SITE_VISIT_DONE"]) },
    { key: "leadMissed", label: "Lead SV Missed", cell: r => visits(r, r.leadsMissed, "Lead SV Missed", "missed") },
    { key: "svMissed", label: "SV Missed", cell: r => visits(r, r.svMissed, "SV Missed", "missed") },
    { key: "booked", label: "Booked", cell: r => leads(r, r.booked, "Booked", ["BOOKED"]) },
    { key: "q2sv", label: "Q2SV %age", cell: r => ({ text: formatPercent(r.siteVisitLeads, r.qualified) }) },
    { key: "qualified", label: "Qualified Leads", extra: true, cell: r => leads(r, r.qualified, "Qualified", QUALIFIED_CODES) },
    { key: "unqualified", label: "Unqualified Leads", extra: true, cell: r => leads(r, r.unqualified, "Unqualified", UNQUALIFIED_CODES) }
  ];

  const campaignRows = stats.activeCampaignList.slice((campaignPage - 1) * campaignSize, campaignPage * campaignSize);

  return (
    <View style={styles.wrap}>
      <View style={styles.filters}>
        <MultiSelect label="Campaigns" options={campaignOptions} selected={campaignFilter} onChange={setCampaignFilter} />
        <RangePicker value={range} onChange={v => { if (v) onRangeChange(v); }} allTimeRange={allTimeRange} />
        <MultiSelect label="Property" options={propertyOptions} selected={propertyFilter} onChange={setPropertyFilter} />
        <MultiSelect label="Team" options={teamOptions.map(t => ({ value: t.id, label: t.label }))} selected={teamFilter} onChange={setTeamFilter} />
        <MultiSelect label="Source" options={SOURCE_OPTIONS.map(o => o.label)} selected={sourceFilter} onChange={setSourceFilter} />
      </View>

      {!!loadError && <LoadError message={loadError} onRetry={() => setRetryKey(k => k + 1)} />}

      <View style={styles.tiles}>
        {cards.map((c, i) => {
          const active = c.label === "Active Campaigns" && campaignsOpen;
          return (
            <Pressable
              key={c.label}
              onPress={() => pressCard(c)}
              style={({ pressed }) => [styles.tile, i % 3 !== 2 && styles.rightLine, i < 6 && styles.bottomLine, (pressed || active) && styles.tileOn]}
            >
              <Text style={styles.tileLabel} numberOfLines={2}>{c.label}</Text>
              {loading ? <ActivityIndicator size="small" /> : <Text style={[styles.tileValue, { color: c.color }]}>{c.value.toLocaleString("en-IN")}</Text>}
            </Pressable>
          );
        })}
        {[0, 1].map(i => <View key={`blank-${i}`} style={[styles.tile, i === 0 && styles.rightLine]} />)}
      </View>

      {campaignsOpen && (
        <View style={styles.card}>
          <View style={styles.cardHead}>
            <Text style={styles.cardTitle}>Active Campaigns</Text>
            <Pressable onPress={() => setCampaignsOpen(false)} hitSlop={8}><Text style={styles.close}>Close ✕</Text></Pressable>
          </View>
          {campaignRows.length === 0 ? (
            <Text style={rowStyles.empty}>No active campaigns for these filters.</Text>
          ) : (
            <View style={styles.list}>
              {campaignRows.map(c => (
                <View key={c.name} style={styles.campaign}>
                  <Text style={styles.campaignName}>{c.name}</Text>
                  <View style={styles.grid}>
                    <View style={styles.cell}><Text style={styles.cellLabel}>Source</Text><Text style={styles.cellVal}>{c.platform === "GOOGLE" ? "Google" : "Meta"}</Text></View>
                    <View style={styles.cell}><Text style={styles.cellLabel}>Amount Spend</Text><Text style={styles.cellVal}>{formatCurrency(c.spend)}</Text></View>
                  </View>
                </View>
              ))}
            </View>
          )}
          <Pager page={campaignPage} pageSize={campaignSize} total={stats.activeCampaignList.length} onPage={setCampaignPage} onPageSize={setCampaignSize} rowLabel="Campaign" />
        </View>
      )}

      <ProjectReport
        title="Project-wise Lead Report"
        columns={leadColumns}
        rows={stats.byProject}
        loading={loading}
        resetKey={filtersKey}
        emptyText="No leads or ad spend for these filters."
      />
      <ProjectReport
        title="Project-wise Site Visits Report"
        columns={svColumns}
        menu={["booked", "q2sv", "svScheduled", "leadMissed", "qualified", "unqualified"]}
        rows={stats.siteVisitsByProject}
        loading={loading}
        resetKey={filtersKey}
        emptyText="No site visits for these filters."
      />
    </View>
  );
}

const LINE = "#EDEFF3";
const styles = StyleSheet.create({
  wrap: { gap: 12 },
  filters: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  tiles: { flexDirection: "row", flexWrap: "wrap", backgroundColor: colors.white, borderRadius: 16, borderWidth: 1, borderColor: LINE, overflow: "hidden" },
  tile: { width: "33.333%", height: 84, paddingHorizontal: 12, paddingVertical: 10, justifyContent: "space-between" },
  tileOn: { backgroundColor: colors.activeCard },
  rightLine: { borderRightWidth: 1, borderRightColor: LINE },
  bottomLine: { borderBottomWidth: 1, borderBottomColor: LINE },
  tileLabel: { fontSize: 11.5, lineHeight: 15, color: colors.textSoft },
  tileValue: { fontSize: 20, lineHeight: 24, fontWeight: "700" },
  card: { backgroundColor: colors.white, borderRadius: 16, borderWidth: 1, borderColor: LINE, padding: 14, gap: 12 },
  cardHead: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 10 },
  cardTitle: { flex: 1, fontSize: 15, fontWeight: "700", color: colors.text },
  close: { fontSize: 12, fontWeight: "700", color: colors.textFaint },
  colsBtn: { flexDirection: "row", alignItems: "center", gap: 6, height: 34, paddingHorizontal: 10, borderRadius: 9, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.white },
  colsText: { fontSize: 12.5, fontWeight: "600", color: colors.textMid },
  row: { flexDirection: "row" },
  loader: { paddingVertical: 20 },
  list: { gap: 8 },
  project: { borderWidth: 1, borderColor: colors.border, borderRadius: 12, padding: 12, gap: 8 },
  projectName: { fontSize: 14, fontWeight: "700", color: colors.text },
  notSet: { color: colors.textFaint },
  campaign: { borderWidth: 1, borderColor: colors.border, borderRadius: 12, padding: 12, gap: 8 },
  campaignName: { fontSize: 13.5, fontWeight: "600", color: colors.text },
  grid: { flexDirection: "row", flexWrap: "wrap", rowGap: 8 },
  cell: { width: "50%", paddingRight: 8, gap: 1 },
  cellLabel: { fontSize: 11, color: colors.textSoft },
  cellVal: { fontSize: 13, color: colors.textMid },
  link: { color: colors.navy, fontWeight: "700", textDecorationLine: "underline" },
  more: { height: 40, alignItems: "center", justifyContent: "center" },
  moreText: { fontSize: 13, fontWeight: "600", color: colors.link }
});
