// Phone version of the website's "Data Calling Analytics" tab (Admin / Manager)
// on app/(app)/dashboard/crm/data-calling/page.tsx. Same numbers:
//   - counts every Data Calling lead, including ones removed from the list
//     (still in Leads) and deleted ones (as they were), so deleting never
//     changes the numbers
//   - Sub-Source + date scope the cards, Salesperson Performance and the graph;
//     Source Performance is the breakdown across every source (date only)
//   - results count on the day the call status was set; Calls Made / Unique
//     Calls Made from the Call button's records
//   - Managers see only their direct reports in Salesperson Performance
//   - every number opens the leads behind it
import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from "react-native";
import { apiGetDataCallingCallDays, apiGetDataCallingDeletedLeads, apiListAllLeadRows } from "../apiDataCalling";
import {
  CallDay, calledLeads, callResultAt, computePerformanceRows, countLeadDays, countLeads, DcLead, deletedToDcLead,
  isCallNotQualified, isOnLeadsPage, isQualifiedCall, isSiteVisit, isUnqualifiedCall, PerformanceRow, toDcLead, useDcSharedRange, withCallsMade
} from "../dataCalling";
import { CustomRange, DateRangeKey, isAdmin, serverDateBounds, SessionUser, toYMD } from "../helpers";
import { fullName, useDirectory } from "../directory";
import TilesCard, { Tile } from "../components/TilesCard";
import MultiSelect from "../components/MultiSelect";
import Pager, { DEFAULT_PAGE_SIZE, usePagination } from "../components/Pager";
import { SearchMultiSelect, SearchSelect } from "../components/SearchSelect";
import DateRangeBar from "../components/DateRangeBar";
import WebTable, { CellText, ColumnSettingsSheet, HeaderSearch, SettingsButton, WebColumn } from "../components/WebTable";
import DcLeadList from "../components/DcLeadList";
import DcLineChart from "../components/DcLineChart";
import LoadError from "../components/LoadError";
import { colors } from "../theme";

const CHART_METRICS = ["Qualified", "RNR", "Calls Made", "Total Leads", "Not Qualified"] as const;
type ChartMetric = (typeof CHART_METRICS)[number];

// Source Performance's extra togglable columns (website ANALYTICS_COLUMNS) and defaults.
type AnalyticsColKey =
  | "cpl" | "date" | "status" | "ctr" | "siteVisit" | "clicks"
  | "adSetName" | "impressions" | "source" | "qcpl" | "unqualifiedLeads" | "qualifiedLeads" | "callsMade";
const ANALYTICS_COLUMNS: { key: AnalyticsColKey; label: string }[] = [
  { key: "cpl", label: "CPL" }, { key: "date", label: "Date" }, { key: "status", label: "Status" }, { key: "ctr", label: "CTR" },
  { key: "siteVisit", label: "Site Visits" }, { key: "clicks", label: "Clicks" }, { key: "adSetName", label: "Ad set name" },
  { key: "impressions", label: "Impressions" }, { key: "source", label: "Source" }, { key: "qcpl", label: "QCPL" },
  { key: "unqualifiedLeads", label: "Unqualified Leads" }, { key: "qualifiedLeads", label: "Qualified Leads" },
  // Once per lead per day; the fixed "Unique Calls Made" column counts each lead once.
  { key: "callsMade", label: "Calls Made" }
];
const ANALYTICS_DEFAULT_VISIBLE: Record<AnalyticsColKey, boolean> = {
  cpl: true, date: false, status: true, ctr: false, siteVisit: true, clicks: false,
  adSetName: false, impressions: false, source: false, qcpl: false, unqualifiedLeads: true, qualifiedLeads: true, callsMade: false
};

type PerfMetric = "total" | "calls" | "connected" | "qualified" | "rnr" | "unqualified" | "siteVisits";
interface PerfDetail { by: "salesperson" | "source"; name: string; metric: PerfMetric; label: string }

const TILE_COLORS: Record<string, string> = {
  "Total Leads Assigned": "#0F172A", "Calls Made": "#0F172A", "Qualified Leads": "#E11D48", "Call Back": "#2563EB",
  "RNR": "#F59E0B", "Not Reachable": "#EA580C", "Unqualified": "#EF4444", "Not Qualified": "#EF4444"
};

export default function DataCallingAnalyticsScreen({ user, onOpenLead, onBackToDataCalling }: {
  user: SessionUser;
  onOpenLead?: (id: string) => void;
  /** The "Data Calling" half of the switch at the top. */
  onBackToDataCalling: () => void;
}) {
  const { users } = useDirectory();
  const admin = isAdmin(user);
  // Settings (columns): CPL / QCPL are Admin-only, like the website.
  const pickable = admin ? ANALYTICS_COLUMNS : ANALYTICS_COLUMNS.filter(c => c.key !== "cpl" && c.key !== "qcpl");
  const [visible, setVisible] = useState<Record<AnalyticsColKey, boolean>>(
    admin ? ANALYTICS_DEFAULT_VISIBLE : { ...ANALYTICS_DEFAULT_VISIBLE, cpl: false, qcpl: false }
  );
  const [settingsOpen, setSettingsOpen] = useState(false);

  // ---------- data (same three loads as the website) ----------
  const [allLeads, setAllLeads] = useState<DcLead[]>([]);
  const [deleted, setDeleted] = useState<DcLead[]>([]);
  const [callDays, setCallDays] = useState<CallDay[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState("");

  // force: pull-to-refresh / Retry download again; opening the page may reuse
  // the lead list another screen just downloaded (dropped on any lead change).
  const load = useCallback(async (force = true) => {
    setError("");
    try {
      const [rows, days, del] = await Promise.all([
        apiListAllLeadRows({ force }),
        apiGetDataCallingCallDays().catch(() => null),
        apiGetDataCallingDeletedLeads().catch(() => null)
      ]);
      setAllLeads(rows.filter(r => !!r.sub_source).map(toDcLead));
      if (days) setCallDays(days);
      if (del) setDeleted(del.map(deletedToDcLead));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load the analytics.");
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);
  useEffect(() => { load(false); }, [load]);

  // The Data Calling list + leads removed from it that still show in Leads
  // (website mainLeads: not Bulk Upload, and revived or Connected · Qualified) + deleted ones.
  const analyticsLeads = useMemo(
    () => [...allLeads.filter(l => !l.removedFromDataCalling), ...allLeads.filter(l => l.removedFromDataCalling && isOnLeadsPage(l)), ...deleted],
    [allLeads, deleted]
  );
  const leadById = useMemo(() => new Map(analyticsLeads.map(l => [l.id, l])), [analyticsLeads]);
  const userNameById = useMemo(() => new Map(users.map(u => [u.id, fullName(u)])), [users]);

  // ---------- scope ----------
  // Same date as the Data Calling tab's toolbar (website appliedCustomRange), opening on All Time.
  const [{ range, custom: customRange }, setShared] = useDcSharedRange();
  const setRange = (v: DateRangeKey) => setShared({ range: v, custom: null });
  const setCustomRange = (r: CustomRange) => setShared({ range: "custom", custom: r });
  // "This Month" runs 1st → today, like the website's calendar quick range.
  const applied = useMemo<CustomRange | null>(() => {
    const b = serverDateBounds(range, customRange, new Date(), { monthEndsToday: true });
    return b.dateFrom && b.dateTo ? { start: b.dateFrom, end: b.dateTo } : null;
  }, [range, customRange]);
  const [subSources, setSubSources] = useState<string[]>([]);

  const inApplied = useCallback((iso: string | undefined) => {
    if (!applied) return true;
    if (!iso) return false;
    const d = new Date(iso);
    if (isNaN(d.getTime())) return false;
    const day = toYMD(d);
    return day >= applied.start && day <= applied.end;
  }, [applied]);
  const inSubSource = useCallback((l: DcLead) => subSources.length === 0 || (!!l.source && subSources.includes(l.source)), [subSources]);

  const dateLeads = useMemo(() => analyticsLeads.filter(l => inApplied(l.createdAt)), [analyticsLeads, inApplied]);
  const resultLeads = useMemo(() => analyticsLeads.filter(l => inApplied(callResultAt(l))), [analyticsLeads, inApplied]);
  // Sub-Source options are the leads' sources, exactly like the website.
  const sources = useMemo(() => Array.from(new Set(analyticsLeads.map(l => l.source).filter((s): s is string => !!s))).sort(), [analyticsLeads]);
  const scopedLeads = useMemo(() => dateLeads.filter(inSubSource), [dateLeads, inSubSource]);
  const scopedResults = useMemo(() => resultLeads.filter(inSubSource), [resultLeads, inSubSource]);

  const callDayOk = useCallback((day: string) => !applied || (day >= applied.start && day <= applied.end), [applied]);
  const calls = useMemo(
    () => callDays.filter(([leadId, , day]) => { const l = leadById.get(leadId); return !!l && inSubSource(l) && callDayOk(day); }),
    [callDays, leadById, inSubSource, callDayOk]
  );

  // ---------- cards ----------
  const categoryLeads = useMemo<Record<string, DcLead[]>>(() => ({
    "Total Leads Assigned": scopedLeads.filter(l => !!l.assignedAgent),
    "Calls Made": calledLeads(calls, analyticsLeads),
    "Qualified Leads": scopedResults.filter(isQualifiedCall),
    "Call Back": scopedResults.filter(l => l.callStatus === "Call Back"),
    "RNR": scopedResults.filter(l => l.callStatus === "RNR"),
    "Not Reachable": scopedResults.filter(l => l.callStatus === "Not Reachable"),
    "Unqualified": scopedResults.filter(isUnqualifiedCall),
    "Not Qualified": scopedResults.filter(isCallNotQualified)
  }), [scopedLeads, scopedResults, calls, analyticsLeads]);
  const tile = (label: string, value: number): Tile => ({ label, value, color: TILE_COLORS[label] });
  const totalTile = tile("Total Leads Assigned", categoryLeads["Total Leads Assigned"].length);
  const tiles: Tile[] = [
    tile("Calls Made", countLeadDays(calls)),
    ...["Qualified Leads", "Call Back", "RNR", "Not Reachable", "Unqualified", "Not Qualified"].map(k => tile(k, categoryLeads[k].length))
  ];

  // ---------- performance tables ----------
  const addCalls = useCallback((rows: PerformanceRow[], keyOf: (c: CallDay) => string | undefined) => {
    const byKey = new Map<string, CallDay[]>();
    calls.forEach(c => {
      const key = keyOf(c);
      if (!key) return;
      if (!byKey.has(key)) byKey.set(key, []);
      byKey.get(key)!.push(c);
    });
    const both = (r: PerformanceRow, list: CallDay[]) => withCallsMade(r, countLeadDays(list), countLeads(list));
    const out = rows.map(r => both(r, byKey.get(r.name) ?? []));
    byKey.forEach((list, name) => {
      if (!out.some(r => r.name === name)) {
        out.push(both({ name, totalLeads: 0, callsMade: 0, connected: 0, qualifiedLeads: 0, unqualifiedLeads: 0, rnr: 0, siteVisits: 0, qualificationRate: "0.0%" }, list));
      }
    });
    return out;
  }, [calls]);

  const myTeam = useMemo(() => new Set(users.filter(u => u.manager_id === user.id).map(fullName)), [users, user.id]);
  const salespersonRows = useMemo(() => {
    const rows = addCalls(computePerformanceRows(scopedLeads, scopedResults, l => l.assignedAgent), ([, agentId]) => userNameById.get(agentId));
    return admin ? rows : rows.filter(r => myTeam.has(r.name));
  }, [addCalls, scopedLeads, scopedResults, userNameById, admin, myTeam]);
  const sourceRows = useMemo(
    () => addCalls(computePerformanceRows(dateLeads, resultLeads, l => l.source), ([leadId]) => leadById.get(leadId)?.source),
    [addCalls, dateLeads, resultLeads, leadById]
  );
  const [personSearch, setPersonSearch] = useState("");
  const [sourceSearch, setSourceSearch] = useState("");
  const shownPeople = personSearch.trim() ? salespersonRows.filter(r => r.name.toLowerCase().includes(personSearch.trim().toLowerCase())) : salespersonRows;
  const shownSources = sourceSearch.trim() ? sourceRows.filter(r => r.name.toLowerCase().includes(sourceSearch.trim().toLowerCase())) : sourceRows;
  // Website: usePagination(rows, …, [search, sub-sources, range]) on both tables; the app starts at 5 rows (user's choice).
  const peoplePg = usePagination(shownPeople, DEFAULT_PAGE_SIZE, [personSearch, subSources, range, customRange]);
  const sourcePg = usePagination(shownSources, DEFAULT_PAGE_SIZE, [sourceSearch, subSources, range, customRange]);

  const perfLeads = (d: PerfDetail): DcLead[] => {
    const inRow = (l: DcLead) => (d.by === "salesperson" ? l.assignedAgent === d.name : l.source === d.name);
    const uploaded = (d.by === "salesperson" ? scopedLeads : dateLeads).filter(inRow);
    const called = (d.by === "salesperson" ? scopedResults : resultLeads).filter(inRow);
    switch (d.metric) {
      case "total": return uploaded;
      case "siteVisits": return uploaded.filter(isSiteVisit);
      case "connected": return called.filter(l => l.callStatus === "Connected");
      case "qualified": return called.filter(isQualifiedCall);
      case "rnr": return called.filter(l => l.callStatus === "RNR");
      case "unqualified": return called.filter(isCallNotQualified);
      case "calls": return calledLeads(
        calls.filter(([leadId, agentId]) => (d.by === "salesperson" ? userNameById.get(agentId) : leadById.get(leadId)?.source) === d.name),
        analyticsLeads
      );
    }
  };

  // ---------- graph ----------
  const [metric, setMetric] = useState<ChartMetric>("Qualified");
  const chartData = useMemo(() => {
    const end = applied ? new Date(`${applied.end}T00:00:00`) : new Date();
    const start = applied ? new Date(`${applied.start}T00:00:00`) : new Date(end.getFullYear(), end.getMonth(), end.getDate() - 6);
    const days: Date[] = [];
    const cursor = new Date(start.getFullYear(), start.getMonth(), start.getDate());
    const last = new Date(end.getFullYear(), end.getMonth(), end.getDate());
    while (cursor <= last && days.length < 31) { days.push(new Date(cursor)); cursor.setDate(cursor.getDate() + 1); }
    const matches = (l: DcLead) => metric === "Qualified" ? isQualifiedCall(l) : metric === "RNR" ? l.callStatus === "RNR" : metric === "Not Qualified" ? isCallNotQualified(l) : true;
    // Speed: sort the leads / calls into days once, instead of re-reading every
    // lead for each of the (up to 31) days. Same counts as before.
    const callsByDay = new Map<string, CallDay[]>();
    const countByDay = new Map<string, number>();
    if (metric === "Calls Made") {
      callDays.forEach(c => {
        const l = leadById.get(c[0]);
        if (!l || !inSubSource(l)) return;
        const list = callsByDay.get(c[2]);
        if (list) list.push(c); else callsByDay.set(c[2], [c]);
      });
    } else if (metric === "Total Leads") {
      scopedLeads.forEach(l => {
        if (!l.createdAt) return;
        const k = new Date(l.createdAt).toDateString();
        countByDay.set(k, (countByDay.get(k) ?? 0) + 1);
      });
    } else {
      scopedResults.forEach(l => {
        const at = callResultAt(l);
        if (!at || !matches(l)) return;
        const k = new Date(at).toDateString();
        countByDay.set(k, (countByDay.get(k) ?? 0) + 1);
      });
    }
    return days.map(day => {
      const dayStr = day.toDateString();
      const value = metric === "Calls Made"
        ? countLeadDays(callsByDay.get(toYMD(day)) ?? [])
        : countByDay.get(dayStr) ?? 0;
      return {
        label: day.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" }),
        short: day.toLocaleDateString("en-GB", { day: "2-digit", month: "short" }),
        value
      };
    });
  }, [applied, metric, callDays, leadById, inSubSource, scopedLeads, scopedResults]);

  // ---------- drill-downs ----------
  const [openCategory, setOpenCategory] = useState<string | null>(null);
  const [perf, setPerf] = useState<PerfDetail | null>(null);
  if (openCategory || perf) {
    return (
      <>
        <DcLeadList
          title={perf ? `${perf.name} · ${perf.label}` : openCategory!}
          backLabel="Data Calling Analytics"
          leads={perf ? perfLeads(perf) : categoryLeads[openCategory!] ?? []}
          user={user}
          loading={loading}
          onBack={() => { setOpenCategory(null); setPerf(null); }}
          onOpenLead={onOpenLead}
        />
      </>
    );
  }

  const num = (value: number | undefined, by: PerfDetail["by"], name: string, m: PerfMetric, label: string) =>
    value ? (
      <Pressable onPress={() => setPerf({ by, name, metric: m, label })} hitSlop={6}>
        <Text style={styles.link}>{value.toLocaleString()}</Text>
      </Pressable>
    ) : <CellText>{(value ?? 0).toLocaleString()}</CellText>;

  // ---------- tables (website column sets) ----------
  const NUM_W = 120;
  const salespersonColumns: WebColumn<PerformanceRow>[] = [
    {
      key: "name", width: 160,
      header: <HeaderSearch label="Salesperson Name" value={personSearch} onChange={setPersonSearch} placeholder="Filter salesperson..." />,
      render: r => <CellText strong>{r.name}</CellText>
    },
    { key: "total", width: NUM_W, header: "Leads Assigned", render: r => num(r.totalLeads, "salesperson", r.name, "total", "Leads Assigned") },
    { key: "unique", width: NUM_W, header: "Unique Calls Made", render: r => num(r.uniqueCallsMade, "salesperson", r.name, "calls", "Leads Called") },
    ...(visible.callsMade ? [{ key: "calls", width: NUM_W, header: "Calls Made", render: (r: PerformanceRow) => num(r.callsMade, "salesperson", r.name, "calls", "Leads Called") }] : []),
    { key: "connected", width: NUM_W, header: "Connected", render: r => num(r.connected, "salesperson", r.name, "connected", "Connected") },
    { key: "qualified", width: NUM_W, header: "Qualified Leads", render: r => num(r.qualifiedLeads, "salesperson", r.name, "qualified", "Qualified Leads") },
    { key: "rnr", width: 90, header: "RNR", render: r => num(r.rnr, "salesperson", r.name, "rnr", "RNR") },
    { key: "rate", width: NUM_W, header: "Qualification Rate", render: r => <CellText>{r.qualificationRate}</CellText> }
  ];
  const dash = () => <CellText faint>—</CellText>;
  const optional: { key: AnalyticsColKey; header: string; render: (r: PerformanceRow) => React.ReactNode }[] = [
    { key: "unqualifiedLeads", header: "Unqualified Leads", render: r => num(r.unqualifiedLeads, "source", r.name, "unqualified", "Not Qualified") },
    { key: "siteVisit", header: "Site Visits", render: r => num(r.siteVisits, "source", r.name, "siteVisits", "Site Visits") },
    // No per-source tracking for these on the website either — always "—".
    { key: "status", header: "Status", render: dash },
    { key: "cpl", header: "CPL", render: dash },
    { key: "qcpl", header: "QCPL", render: dash },
    { key: "ctr", header: "CTR", render: dash },
    { key: "clicks", header: "Clicks", render: dash },
    { key: "impressions", header: "Impressions", render: dash },
    { key: "adSetName", header: "Ad set name", render: dash },
    { key: "source", header: "Source", render: r => <CellText>{r.name}</CellText> },
    { key: "date", header: "Date", render: dash }
  ];
  const sourceColumns: WebColumn<PerformanceRow>[] = [
    {
      key: "name", width: 160,
      header: <HeaderSearch label="Sub-Source Name" value={sourceSearch} onChange={setSourceSearch} placeholder="Filter source..." />,
      render: r => <CellText>{r.name}</CellText>
    },
    { key: "total", width: NUM_W, header: "Total Leads", render: r => num(r.totalLeads, "source", r.name, "total", "Total Leads") },
    { key: "unique", width: NUM_W, header: "Unique Calls Made", render: r => num(r.uniqueCallsMade, "source", r.name, "calls", "Leads Called") },
    ...(visible.callsMade ? [{ key: "calls", width: NUM_W, header: "Calls Made", render: (r: PerformanceRow) => num(r.callsMade, "source", r.name, "calls", "Leads Called") }] : []),
    { key: "connected", width: NUM_W, header: "Connected", render: r => num(r.connected, "source", r.name, "connected", "Connected") },
    { key: "qualified", width: NUM_W, header: "Qualified Leads", render: r => num(r.qualifiedLeads, "source", r.name, "qualified", "Qualified Leads") },
    { key: "rnr", width: 90, header: "RNR", render: r => num(r.rnr, "source", r.name, "rnr", "RNR") },
    { key: "rate", width: NUM_W, header: "Qualification Rate", render: r => <CellText>{r.qualificationRate}</CellText> },
    ...optional.filter(o => visible[o.key] && pickable.some(p => p.key === o.key)).map(o => ({ key: o.key, width: NUM_W, header: o.header, render: o.render }))
  ];

  return (
    <>
      <ScrollView
        style={styles.page}
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); load(); }} />}
      >
        <View style={styles.segment}>
          <Pressable onPress={onBackToDataCalling} style={styles.segBtn}><Text style={styles.segText}>Data Calling</Text></Pressable>
          <View style={[styles.segBtn, styles.segOn]}><Text style={[styles.segText, styles.segTextOn]}>Analytics</Text></View>
        </View>

        <View style={styles.chips}>
          <MultiSelect label="Sub-Source" allLabel="All Sources" options={sources} selected={subSources} onChange={setSubSources} />
        </View>

        {!!error && <LoadError message={error} onRetry={() => { setLoading(true); load(); }} />}

        <TilesCard
          total={totalTile}
          tiles={tiles}
          loading={loading}
          range={range}
          customRange={customRange}
          onPresetChange={setRange}
          onCustomApply={setCustomRange}
          onOpenTile={setOpenCategory}
        />

        {/* Website toolbar: date + Settings (the Source Performance columns), right-aligned. */}
        <View style={styles.toolbar}>
          <DateRangeBar variant="button" range={range} customRange={customRange} onPresetChange={setRange} onCustomApply={setCustomRange} />
          <SettingsButton onPress={() => setSettingsOpen(true)} />
        </View>

        <WebTable
          title="Salesperson Performance"
          columns={salespersonColumns}
          rows={peoplePg.pageRows}
          rowKey={r => r.name}
          loading={loading}
          empty={<Text style={styles.muted}>No salesperson activity found for this scope.</Text>}
          footer={loading ? null : <Pager {...peoplePg.pagerProps} layout="table" rowLabel="Salesperson" />}
        />

        {/* Performance Line Graph */}
        <View style={styles.card}>
          <View style={styles.cardHead}>
            <Text style={styles.cardTitle}>Performance Line Graph</Text>
            <SearchMultiSelect variant="toolbar" label="Sub-Source" placeholder="All Sources" options={sources} selected={subSources} onChange={setSubSources} />
          </View>
          <DcLineChart data={chartData} />
          <View style={styles.metricRow}>
            <SearchSelect variant="toolbar" label="Metric" options={[...CHART_METRICS]} value={metric} onChange={v => { if (v) setMetric(v as ChartMetric); }} clearable={false} searchable={false} />
          </View>
          <Text style={styles.caption}>{applied ? "Selected dates" : "Last 7 days"} · dashed line = average</Text>
        </View>

        <WebTable
          title="Source Performance"
          columns={sourceColumns}
          rows={sourcePg.pageRows}
          rowKey={r => r.name}
          loading={loading}
          empty={<Text style={styles.muted}>No data-call source activity found.</Text>}
          footer={loading ? null : <Pager {...sourcePg.pagerProps} layout="table" rowLabel="Source" />}
        />
      </ScrollView>

      <ColumnSettingsSheet
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        columns={pickable}
        visible={visible}
        onToggle={k => setVisible(v => ({ ...v, [k]: !v[k as AnalyticsColKey] }))}
        onToggleAll={() => {
          const allOn = pickable.every(c => visible[c.key]);
          setVisible(v => ({ ...v, ...Object.fromEntries(pickable.map(c => [c.key, !allOn])) }));
        }}
      />
    </>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.page },
  content: { padding: 16, paddingBottom: 32, gap: 14 },
  segment: { flexDirection: "row", backgroundColor: "#F1F3F6", borderRadius: 11, padding: 3 },
  segBtn: { flex: 1, height: 38, borderRadius: 9, alignItems: "center", justifyContent: "center" },
  segOn: { backgroundColor: colors.white, elevation: 1 },
  segText: { fontSize: 13, fontWeight: "600", color: colors.textSoft },
  segTextOn: { color: colors.navy, fontWeight: "700" },
  chips: { flexDirection: "row", gap: 8 },
  toolbar: { flexDirection: "row", alignItems: "center", justifyContent: "flex-end", gap: 10, flexWrap: "wrap" },
  card: { backgroundColor: colors.white, borderRadius: 16, borderWidth: 1, borderColor: "#E5E7EB", padding: 16, gap: 12 },
  cardHead: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 },
  cardTitle: { fontSize: 15, fontWeight: "700", color: colors.text, flexShrink: 1 },
  metricRow: { flexDirection: "row" },
  link: { fontSize: 13.5, fontWeight: "600", color: colors.navy, textDecorationLine: "underline" },
  muted: { fontSize: 13, color: colors.textFaint, fontStyle: "italic", textAlign: "center" },
  caption: { fontSize: 11.5, color: colors.textSoft }
});
