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
import { Pressable, RefreshControl, StyleSheet, Text, View } from "react-native";
import { Minus, Plus } from "lucide-react-native";
import { apiGetDataCallingAgentHistory, apiGetDataCallingCallDays, apiGetDataCallingDeletedLeads, apiListAllLeadRows, type DataCallingAgentHistory } from "../apiDataCalling";
import { statusOf } from "../leadStatus";
import {
  CallDay, calledLeads, callResultAt, computePerformanceRows, countLeadDays, countLeads, DcLead, deletedToDcLead,
  isCallNotQualified, isOnLeadsPage, isQualifiedCall, isSiteVisit, isUnqualifiedCall, normalizeCallResult, PerformanceRow, toDcLead, useDcSharedRange, withCallsMade
} from "../dataCalling";
import { CustomRange, DateRangeKey, isAdmin, serverDateBounds, SessionUser, toYMD } from "../helpers";
import { fullName, useDirectory } from "../directory";
import TilesCard, { Tile } from "../components/TilesCard";
import MultiSelect from "../components/MultiSelect";
import Pager, { DEFAULT_PAGE_SIZE, usePagination } from "../components/Pager";
import { SearchMultiSelect, SearchSelect } from "../components/SearchSelect";
import DateRangeBar from "../components/DateRangeBar";
import WebTable, { CellText, ColumnSettingsSheet, HeaderSearch, SettingsButton, WebColumn } from "../components/WebTable";
import { StickyScrollView } from "../components/StickyCards";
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
// Analytics group by sub-source (website list rule: sub-source, else source).
const subOf = (l?: DcLead) => (l ? l.subSource || l.source : undefined);
// "sourceAgent" = one salesperson's numbers inside one sub-source (the +/− rows).
interface PerfDetail { by: "salesperson" | "source" | "sourceAgent"; name: string; source?: string; metric: PerfMetric; label: string }
// A Sub-Source Performance row; `parent` is set on a salesperson sub-row.
type SourceRow = PerformanceRow & { parent?: string }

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
  const [agentHistory, setAgentHistory] = useState<DataCallingAgentHistory | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState("");

  // force: pull-to-refresh / Retry download again; opening the page may reuse
  // the lead list another screen just downloaded (dropped on any lead change).
  const load = useCallback(async (force = true) => {
    setError("");
    try {
      const [rows, days, del, hist] = await Promise.all([
        apiListAllLeadRows({ force }),
        apiGetDataCallingCallDays().catch(() => null),
        apiGetDataCallingDeletedLeads().catch(() => null),
        apiGetDataCallingAgentHistory().catch(() => null)
      ]);
      setAllLeads(rows.filter(r => !!r.sub_source).map(toDcLead));
      if (days) setCallDays(days);
      if (del) setDeleted(del.map(deletedToDcLead));
      if (hist) setAgentHistory(hist);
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
  const inSubSource = useCallback((l: DcLead) => subSources.length === 0 || (subSources.includes(subOf(l) ?? "")), [subSources]);

  const dateLeads = useMemo(() => analyticsLeads.filter(l => inApplied(l.createdAt)), [analyticsLeads, inApplied]);
  const resultLeads = useMemo(() => analyticsLeads.filter(l => inApplied(callResultAt(l))), [analyticsLeads, inApplied]);
  // Sub-Source options are the leads' sources, exactly like the website.
  const sources = useMemo(() => Array.from(new Set(analyticsLeads.map(l => subOf(l)).filter((s): s is string => !!s))).sort(), [analyticsLeads]);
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

  // Salesperson Performance: one copy of a lead per salesperson who had it
  // (website, Dec 2026) — counted on the day they were given it, each keeping
  // their own result; the current owner's copy is the lead itself.
  const { salespersonUploaded, salespersonCalled } = useMemo(() => {
    if (!agentHistory) return { salespersonUploaded: scopedLeads, salespersonCalled: scopedResults };
    const resultOf = new Map(agentHistory.results.map(r => [`${r[0]}|${r[1]}`, r]));
    const copyFor = (base: DcLead, agentId: string): DcLead | null => {
      if (base.assignedAgentId === agentId) return base;
      const agentName = userNameById.get(agentId);
      if (!agentName) return null;
      const r = resultOf.get(`${base.id}|${agentId}`);
      const { callStatus, callSubStatus } = normalizeCallResult(r?.[2], r?.[3]);
      return {
        ...base,
        assignedAgent: agentName,
        assignedAgentId: agentId,
        callStatus,
        callSubStatus,
        callStatusAt: r?.[4] ?? undefined,
        status: statusOf(r?.[5] ?? "NEW_LEAD")
      };
    };
    const uploaded: DcLead[] = [];
    agentHistory.assignments.forEach(([leadId, agentId, assignedAt]) => {
      const base = leadById.get(leadId);
      if (!base || !inSubSource(base) || !inApplied(assignedAt)) return;
      const copy = copyFor(base, agentId);
      if (copy) uploaded.push(copy);
    });
    const called: DcLead[] = [...scopedResults];
    agentHistory.results.forEach(([leadId, agentId]) => {
      const base = leadById.get(leadId);
      if (!base || base.assignedAgentId === agentId || !inSubSource(base)) return;
      const copy = copyFor(base, agentId);
      if (copy?.callStatus && inApplied(callResultAt(copy))) called.push(copy);
    });
    return { salespersonUploaded: uploaded, salespersonCalled: called };
  }, [agentHistory, leadById, userNameById, scopedLeads, scopedResults, inSubSource, inApplied]);

  const myTeam = useMemo(() => new Set(users.filter(u => u.manager_id === user.id).map(fullName)), [users, user.id]);
  const salespersonRows = useMemo(() => {
    const rows = addCalls(computePerformanceRows(salespersonUploaded, salespersonCalled, l => l.assignedAgent), ([, agentId]) => userNameById.get(agentId));
    return admin ? rows : rows.filter(r => myTeam.has(r.name));
  }, [addCalls, salespersonUploaded, salespersonCalled, userNameById, admin, myTeam]);
  const sourceRows = useMemo(
    () => addCalls(computePerformanceRows(dateLeads, resultLeads, l => subOf(l)), ([leadId]) => subOf(leadById.get(leadId))),
    [addCalls, dateLeads, resultLeads, leadById]
  );
  const [personSearch, setPersonSearch] = useState("");
  const [sourceSearch, setSourceSearch] = useState("");
  const shownPeople = personSearch.trim() ? salespersonRows.filter(r => r.name.toLowerCase().includes(personSearch.trim().toLowerCase())) : salespersonRows;
  const shownSources = sourceSearch.trim() ? sourceRows.filter(r => r.name.toLowerCase().includes(sourceSearch.trim().toLowerCase())) : sourceRows;
  // Website: usePagination(rows, …, [search, sub-sources, range]) on both tables; the app starts at 5 rows (user's choice).
  const peoplePg = usePagination(shownPeople, DEFAULT_PAGE_SIZE, [personSearch, subSources, range, customRange]);
  const sourcePg = usePagination(shownSources, DEFAULT_PAGE_SIZE, [sourceSearch, subSources, range, customRange]);
  // Bhavuk: a + against each sub-source expands it into every salesperson
  // working that sub-source, with their own numbers (managers: own team only).
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const toggleSource = (name: string) => setExpanded(prev => {
    const next = new Set(prev);
    if (next.has(name)) next.delete(name); else next.add(name);
    return next;
  });
  const sourceTableRows = useMemo(() => {
    const out: SourceRow[] = [];
    sourcePg.pageRows.forEach(row => {
      out.push(row);
      if (!expanded.has(row.name)) return;
      const inSource = (l: DcLead) => subOf(l) === row.name;
      const people = addCalls(
        computePerformanceRows(dateLeads.filter(inSource), resultLeads.filter(inSource), l => l.assignedAgent),
        ([leadId, agentId]) => (subOf(leadById.get(leadId)) === row.name ? userNameById.get(agentId) : undefined)
      );
      (admin ? people : people.filter(p => myTeam.has(p.name))).forEach(p => out.push({ ...p, parent: row.name }));
    });
    return out;
  }, [sourcePg.pageRows, expanded, addCalls, dateLeads, resultLeads, leadById, userNameById, admin, myTeam]);

  const perfLeads = (d: PerfDetail): DcLead[] => {
    const inRow = (l: DcLead) =>
      d.by === "salesperson" ? l.assignedAgent === d.name
        : d.by === "sourceAgent" ? subOf(l) === d.source && l.assignedAgent === d.name
          : subOf(l) === d.name;
    const uploaded = (d.by === "salesperson" ? salespersonUploaded : dateLeads).filter(inRow);
    const called = (d.by === "salesperson" ? salespersonCalled : resultLeads).filter(inRow);
    switch (d.metric) {
      case "total": return uploaded;
      case "siteVisits": return uploaded.filter(isSiteVisit);
      case "connected": return called.filter(l => l.callStatus === "Connected");
      case "qualified": return called.filter(isQualifiedCall);
      case "rnr": return called.filter(l => l.callStatus === "RNR");
      case "unqualified": return called.filter(isCallNotQualified);
      case "calls": return calledLeads(
        calls.filter(([leadId, agentId]) =>
          d.by === "salesperson" ? userNameById.get(agentId) === d.name
            : d.by === "sourceAgent" ? subOf(leadById.get(leadId)) === d.source && userNameById.get(agentId) === d.name
              : subOf(leadById.get(leadId)) === d.name),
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

  const num = (value: number | undefined, by: PerfDetail["by"], name: string, m: PerfMetric, label: string, source?: string) =>
    value ? (
      <Pressable onPress={() => setPerf({ by, name, source, metric: m, label })} hitSlop={6}>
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
  // Sub-Source table numbers: a sub-row drills into that salesperson within its sub-source.
  const sn = (r: SourceRow, value: number | undefined, m: PerfMetric, label: string) =>
    r.parent ? num(value, "sourceAgent", r.name, m, label, r.parent) : num(value, "source", r.name, m, label);
  const dash = () => <CellText faint>—</CellText>;
  const optional: { key: AnalyticsColKey; header: string; render: (r: SourceRow) => React.ReactNode }[] = [
    { key: "unqualifiedLeads", header: "Unqualified Leads", render: r => sn(r, r.unqualifiedLeads, "unqualified", "Not Qualified") },
    { key: "siteVisit", header: "Site Visits", render: r => sn(r, r.siteVisits, "siteVisits", "Site Visits") },
    // No per-source tracking for these on the website either — always "—".
    { key: "status", header: "Status", render: dash },
    { key: "cpl", header: "CPL", render: dash },
    { key: "qcpl", header: "QCPL", render: dash },
    { key: "ctr", header: "CTR", render: dash },
    { key: "clicks", header: "Clicks", render: dash },
    { key: "impressions", header: "Impressions", render: dash },
    { key: "adSetName", header: "Ad set name", render: dash },
    { key: "source", header: "Source", render: r => <CellText>{r.parent ?? r.name}</CellText> },
    { key: "date", header: "Date", render: dash }
  ];
  const sourceColumns: WebColumn<SourceRow>[] = [
    {
      key: "name", width: 190,
      header: <HeaderSearch label="Sub-Source Name" value={sourceSearch} onChange={setSourceSearch} placeholder="Filter sub-source..." />,
      render: r => r.parent ? (
        <View style={styles.subRowName}><CellText>{r.name}</CellText></View>
      ) : (
        <Pressable onPress={() => toggleSource(r.name)} hitSlop={6} style={styles.expandRow}>
          <View style={styles.expandBox}>
            {expanded.has(r.name) ? <Minus size={12} color={colors.navy} strokeWidth={2.6} /> : <Plus size={12} color={colors.navy} strokeWidth={2.6} />}
          </View>
          <CellText strong>{r.name}</CellText>
        </Pressable>
      )
    },
    { key: "total", width: NUM_W, header: "Total Leads", render: r => sn(r, r.totalLeads, "total", "Total Leads") },
    { key: "unique", width: NUM_W, header: "Unique Calls Made", render: r => sn(r, r.uniqueCallsMade, "calls", "Leads Called") },
    ...(visible.callsMade ? [{ key: "calls", width: NUM_W, header: "Calls Made", render: (r: SourceRow) => sn(r, r.callsMade, "calls", "Leads Called") }] : []),
    { key: "connected", width: NUM_W, header: "Connected", render: r => sn(r, r.connected, "connected", "Connected") },
    { key: "qualified", width: NUM_W, header: "Qualified Leads", render: r => sn(r, r.qualifiedLeads, "qualified", "Qualified Leads") },
    { key: "rnr", width: 90, header: "RNR", render: r => sn(r, r.rnr, "rnr", "RNR") },
    { key: "rate", width: NUM_W, header: "Qualification Rate", render: r => <CellText>{r.qualificationRate}</CellText> },
    ...optional.filter(o => visible[o.key] && pickable.some(p => p.key === o.key)).map(o => ({ key: o.key, width: NUM_W, header: o.header, render: o.render }))
  ];

  return (
    <>
      <StickyScrollView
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
          title="Sub-Source Performance"
          columns={sourceColumns}
          rows={sourceTableRows}
          rowKey={r => (r.parent ? `${r.parent}|${r.name}` : r.name)}
          loading={loading}
          empty={<Text style={styles.muted}>No data-call source activity found.</Text>}
          footer={loading ? null : <Pager {...sourcePg.pagerProps} layout="table" rowLabel="Sub-Source" />}
        />
      </StickyScrollView>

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
  caption: { fontSize: 11.5, color: colors.textSoft },
  expandRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  expandBox: { width: 18, height: 18, borderRadius: 4, borderWidth: 1.2, borderColor: colors.navy, alignItems: "center", justifyContent: "center" },
  subRowName: { paddingLeft: 26 }
});
