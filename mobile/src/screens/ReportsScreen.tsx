// Phone version of the website's Reports page (dashboard/reports/page.tsx).
// Tabs: Team Reports (here — components/reports/TeamReports.tsx), and for
// Admin also Manager Reports (ManagerReportsTab), Marketing Reports
// (MarketingReportsTab) and the Download History button.
// Scoped by the server: Admin = everyone, Manager = their team, Member = themselves.
//   Leads:        KPI cards · Salesperson Leads Report · Salesperson Site
//                 Visit Report · Salesperson Missed Task Report
//   Data Calling: KPI cards (call outcomes) · Salesperson Leads Report ·
//                 Salesperson Data Calling Report · Salesperson Site Visit Report
// Filters as on the website: Campaigns (Leads), Date Range (default last 30
// days), Property (+ "Not set"), Team (Admin), Source (Leads: Meta/Google/Data;
// Data Calling: sub-sources), and the Salesperson Name pick (Admin / Manager).
// Admin sets the company EOD Time; a Manager sets their own team's.
// Every number opens the leads / tasks behind it (onOpenDetail).
import React, { useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from "react-native";
import { ChevronRight, SlidersHorizontal } from "lucide-react-native";
import {
  apiGetReportCampaigns, apiGetTeamReport, apiGetTenantEodTime, apiListTeamDataCallingLeads, apiUpdateMyEodReportTime,
  apiUpdateTenantEodTime, EMPTY_REPORT, MarketingSource, QUALIFIED_STATUS_FILTER, ReportLeadFilters, TeamDataCallingLeadRow,
  TeamReport, TeamReportFilters, TeamReportMode, TeamReportSalespersonRow, TeamSiteVisitLead
} from "../apiReports";
import { displayPhone, isAdmin, isAdminOrManager, SessionUser, toYMD } from "../helpers";
import { fullName, useDirectory } from "../directory";
import { formatDate, formatDateTime, formatPercent, normalizeCallResult, ReportDetail, SiteVisitCardKey } from "../reportDetail";
import RangePicker, { YmdRange } from "../components/RangePicker";
import { TimePickerDialog } from "../components/AppDateTimePickers";
import MultiSelect from "../components/MultiSelect";
import Pager, { DEFAULT_PAGE_SIZE, usePagination } from "../components/Pager";
import LoadError from "../components/LoadError";
import MissedTaskReport from "../components/MissedTaskReport";
import { rowStyles, SvColumnKey } from "../components/ReportRows";
import WebTable, { CellText, HeaderSearch, WebColumn } from "../components/WebTable";
import { LeadNameCell } from "../components/TableCard";
import { ColumnsSheet } from "./campaignsUi";
import DownloadButton from "../components/DownloadButton";
import ReportDownloadHistory from "../components/ReportDownloadHistory";
import ManagerReportsTab from "./ManagerReportsTab";
import MarketingReportsTab from "./MarketingReportsTab";
import { downloadSalespeople, downloadSiteVisits, teamExportFilters } from "../teamReportDownloads";
import { colors } from "../theme";

const NOT_SET = "Not set";
const ALL_TIME_START = "2000-01-01";
const SOURCE_OPTIONS: { value: MarketingSource; label: string }[] = [
  { value: "META", label: "Meta" },
  { value: "GOOGLE", label: "Google" },
  { value: "DATA", label: "Data" }
];
const CALL_BACK_CODES = ["CALL_BACK", "LOW_BUDGET"]; // Low Budget counts as a Call Back
const NOBODY = "00000000-0000-0000-0000-000000000000";

// Website Tailwind colours for the KPI numbers.
const C = { black: "#0F172A", green: "#16A34A", red: "#FF0000", orange: "#FF8C00", blue: "#0084FF" };

const daysAgo = (n: number) => { const d = new Date(); d.setDate(d.getDate() - n); return toYMD(d); };
/** Website reportsAllTimeRange(): everything from 2000 up to today — worked out each time it's used. */
const reportsAllTimeRange = (): YmdRange => ({ start: ALL_TIME_START, end: daysAgo(0) });

export type ReportsTab = "agent" | "manager" | "marketing";

// Salesperson Site Visit Report → Columns (website SV_MENU: left usual, right extra / hidden at first).
const SV_MENU: { key: SvColumnKey; label: string }[] = [
  { key: "missed", label: "SV Missed" },
  { key: "q2sv", label: "Q2SV %age" },
  { key: "missedTasks", label: "SV Missed Tasks" },
  { key: "nextCall", label: "Next Call Date" }
];
const SV_DEFAULT_COLUMNS: Record<SvColumnKey, boolean> = { missed: true, q2sv: true, missedTasks: false, nextCall: false };

const isLeadAssignable = (u: { role: string; status?: string; department: string | null }) => {
  if (u.status === "INACTIVE") return false;
  if (u.role === "AGENT") return !u.department || u.department === "SALES";
  return u.role === "ADMIN" && u.department === "SALES";
};

interface Kpi { key: string; label: string; value: string; color: string; onPress?: () => void }

function KpiGrid({ cards, loading }: { cards: Kpi[]; loading: boolean }) {
  const rows = Math.ceil(cards.length / 3);
  const cells: (Kpi | null)[] = [...cards, ...Array((3 - (cards.length % 3)) % 3).fill(null)];
  return (
    <View style={styles.kpiGrid}>
      {cells.map((c, i) => {
        const edge = [i % 3 !== 2 && styles.rightLine, Math.floor(i / 3) < rows - 1 && styles.bottomLine];
        if (!c) return <View key={`blank-${i}`} style={[styles.kpi, ...edge]} />;
        return (
          <Pressable key={c.key} disabled={!c.onPress} onPress={c.onPress} style={({ pressed }) => [styles.kpi, ...edge, pressed && styles.pressed]}>
            <Text style={styles.kpiLabel} numberOfLines={2}>{c.label}</Text>
            <View style={styles.kpiBottom}>
              {loading ? <ActivityIndicator size="small" /> : <Text style={[styles.kpiValue, { color: c.color }]}>{c.value}</Text>}
              {!!c.onPress && <ChevronRight size={13} color={colors.textFaint} />}
            </View>
          </Pressable>
        );
      })}
    </View>
  );
}

// "EOD Time 19:00 Save" — tapping the time opens the clock.
function EodTime({ label, initial, onSave }: { label: string; initial: string; onSave: (time: string) => Promise<string> }) {
  const [value, setValue] = useState("");
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");
  const shown = value || initial.slice(0, 5);
  const [pickerOpen, setPickerOpen] = useState(false);
  const pick = () => setPickerOpen(true);
  const save = async () => {
    if (!value || saving) return;
    setSaving(true);
    setMessage(await onSave(value));
    setSaving(false);
  };
  return (
    <View style={styles.eodWrap}>
      <View style={styles.eod}>
        <Pressable onPress={pick} style={styles.eodPick} hitSlop={4}>
          <Text style={styles.eodLabel}>{label}</Text>
          <Text style={styles.eodValue}>{shown || "--:--"}</Text>
        </Pressable>
        <Pressable onPress={save} disabled={!value || saving} hitSlop={8}>
          <Text style={[styles.eodSave, (!value || saving) && styles.eodSaveOff]}>{saving ? "Saving…" : "Save"}</Text>
        </Pressable>
      </View>
      {!!message && <Text style={styles.eodMsg}>{message}</Text>}
      <TimePickerDialog open={pickerOpen} title={label} value={shown} fallback="19:00" onClose={() => setPickerOpen(false)} onPick={setValue} />
    </View>
  );
}

export default function ReportsScreen({ user, onOpenLead, onOpenDetail, refreshKey: liveKey = 0, initialAgentId, initialTab, onLeadsChanged }: {
  user: SessionUser;
  onOpenLead: (id: string) => void;
  onOpenDetail: (detail: ReportDetail) => void;
  /** Bumped on live server changes / coming back to the app: reload quietly, keeping filters and pages. */
  refreshKey?: number;
  /** Notification link ?agentId=… — pre-picks that salesperson (website TeamReports initialAgentId). */
  initialAgentId?: string;
  /** Notification link ?tab=… */
  initialTab?: ReportsTab;
  /** A lead's status was changed here — App reloads the other lists and counts. */
  onLeadsChanged?: () => void;
}) {
  const admin = isAdmin(user);
  const manager = !admin && user.roleType === "Manager";
  const { users, properties } = useDirectory();

  // ---- Filters ----
  const [mode, setMode] = useState<TeamReportMode>("LEADS");
  const dataCalling = mode === "DATA_CALLING";
  const [range, setRange] = useState<YmdRange>(() => ({ start: daysAgo(30), end: daysAgo(0) }));
  // Today at the time of use (not frozen when the page opened).
  const allTimeRange = reportsAllTimeRange();
  // A picked "All Time" keeps running up to today after midnight / a live reload.
  const [seenLiveKey, setSeenLiveKey] = useState(liveKey);
  if (seenLiveKey !== liveKey) {
    setSeenLiveKey(liveKey);
    if (range.start === ALL_TIME_START && range.end !== daysAgo(0)) setRange(reportsAllTimeRange());
  }
  const [campaignFilter, setCampaignFilter] = useState<string[]>([]);
  const [propertyFilter, setPropertyFilter] = useState<string[]>([]);
  const [teamFilter, setTeamFilter] = useState<string[]>([]); // manager ids
  const [sourceFilter, setSourceFilter] = useState<string[]>([]); // labels Meta/Google/Data
  const [subSourceFilter, setSubSourceFilter] = useState<string[]>([]);
  // User ids (so two people with the same name stay apart); a notification link can pre-pick one.
  const [salespersonFilter, setSalespersonFilter] = useState<string[]>(() => (initialAgentId ? [initialAgentId] : []));
  const [reloadKey, setReloadKey] = useState(0);
  // What the tabs below reload on: pull-to-refresh / Retry, or a live change.
  const refreshKey = reloadKey + liveKey;
  const [refreshing, setRefreshing] = useState(false);

  // Campaigns that have leads in the picked date range.
  const [leadCampaigns, setLeadCampaigns] = useState<string[]>([]);
  useEffect(() => {
    let cancelled = false;
    apiGetReportCampaigns({ dateFrom: range.start, dateTo: range.end, excludeBulkUpload: true })
      .then(r => { if (!cancelled) setLeadCampaigns(r); })
      .catch(() => { /* keep the last list */ });
    return () => { cancelled = true; };
  }, [range.start, range.end]);
  const campaignOptions = useMemo(() => {
    const byKey = new Map<string, string>();
    [...leadCampaigns, ...campaignFilter].forEach(name => {
      const t = name?.trim();
      if (t && !byKey.has(t.toLowerCase())) byKey.set(t.toLowerCase(), t);
    });
    return Array.from(byKey.values()).sort((a, b) => a.localeCompare(b));
  }, [leadCampaigns, campaignFilter]);
  const propertyOptions = useMemo(() => [...properties.map(p => p.name).sort((a, b) => a.localeCompare(b)), NOT_SET], [properties]);

  // A team = a Manager plus everyone reporting to them (Admin only).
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

  const salespersonPool = useMemo(() => {
    const pool = admin ? users.filter(isLeadAssignable) : manager ? users.filter(u => u.id === user.id || u.manager_id === user.id) : [];
    return pool.map(u => ({ id: u.id, name: fullName(u) })).sort((a, b) => a.name.localeCompare(b.name));
  }, [users, admin, manager, user.id]);

  const agentIds = useMemo(() => {
    const p = salespersonFilter.length > 0 ? salespersonFilter : undefined;
    if (!teamAgentIds) return p;
    if (!p) return teamAgentIds;
    const both = p.filter(id => teamAgentIds.includes(id));
    return both.length > 0 ? both : [NOBODY];
  }, [salespersonFilter, teamAgentIds]);

  // ---- Data ----
  const sourceValues = sourceFilter.map(l => SOURCE_OPTIONS.find(o => o.label === l)?.value).filter((x): x is MarketingSource => !!x);
  const filters: TeamReportFilters = {
    mode,
    dateFrom: range.start,
    dateTo: range.end,
    campaign: !dataCalling && campaignFilter.length > 0 ? campaignFilter : undefined,
    propertyId: properties.filter(p => propertyFilter.includes(p.name)).map(p => p.id),
    noProperty: propertyFilter.includes(NOT_SET) || undefined,
    assignedAgentId: agentIds,
    source: !dataCalling && sourceValues.length > 0 ? sourceValues : undefined,
    subSource: dataCalling && subSourceFilter.length > 0 ? subSourceFilter : undefined
  };
  const filtersKey = JSON.stringify(filters);
  const [report, setReport] = useState<TeamReport>(EMPTY_REPORT);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  // A live reload (liveKey only) refetches quietly: no spinners, numbers stay until the new ones arrive.
  const reportLive = useRef(liveKey);
  useEffect(() => {
    let cancelled = false;
    const quiet = reportLive.current !== liveKey;
    reportLive.current = liveKey;
    if (!quiet) { setLoading(true); setLoadError(""); }
    apiGetTeamReport(filters)
      .then(r => { if (!cancelled) { setReport(r); setLoadError(""); } })
      // Keep the previous numbers on a transient failure, with a Retry above them.
      .catch(err => { if (!cancelled && !quiet) setLoadError(err instanceof Error ? err.message : "Could not load the report."); })
      .finally(() => { if (!cancelled) { setLoading(false); setRefreshing(false); } });
    return () => { cancelled = true; };
    // filtersKey covers every filter value
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filtersKey, reloadKey, liveKey]);

  const [subSourceOptions, setSubSourceOptions] = useState<string[]>([]);
  useEffect(() => { if (report.subSources.length > 0) setSubSourceOptions(report.subSources); }, [report.subSources]);

  // ---- KPI cards → their lists (same filters as the numbers) ----
  const baseDrill: ReportLeadFilters = {
    dateFrom: filters.dateFrom,
    dateTo: filters.dateTo,
    campaign: filters.campaign,
    campaignIgnoreCase: true,
    propertyId: filters.propertyId && filters.propertyId.length > 0 ? filters.propertyId : undefined,
    noProperty: filters.noProperty,
    assignedAgentId: filters.assignedAgentId,
    ...(dataCalling ? { dataCallingOnly: true, subSource: filters.subSource } : { excludeBulkUpload: true, sourceBucket: filters.source })
  };
  // Data Calling results are counted on the day the call status was set.
  const resultDay = (extra: ReportLeadFilters): ReportLeadFilters =>
    ({ resultFrom: filters.dateFrom, resultTo: filters.dateTo, dateFrom: undefined, dateTo: undefined, ...extra });
  const qualifiedDrill: ReportLeadFilters = dataCalling ? resultDay({ callSubStatus: ["Qualified"] }) : { status: [QUALIFIED_STATUS_FILTER] };
  const connectedDrill = resultDay({ callStatus: ["Connected"] });
  const notQualifiedDrill = resultDay({ callNotQualified: true });
  const rnrDrill = resultDay({ callStatus: ["RNR"] });
  const calledDrill = (ids: string[]): ReportLeadFilters => ({
    calledBy: ids.length > 0 ? ids : [NOBODY], calledFrom: filters.dateFrom, calledTo: filters.dateTo,
    assignedAgentId: undefined, dateFrom: undefined, dateTo: undefined
  });
  const callerIds = report.salespeople.filter(r => r.callsMade > 0 && !r.agentId.startsWith("removed:")).map(r => r.agentId);
  const k = report.kpis;
  const fmtN = (n: number) => n.toLocaleString("en-IN");
  const openLeads = (title: string, drill: ReportLeadFilters) => onOpenDetail({ view: "leads", title, filters: { ...baseDrill, ...drill } });
  const openMissedTasks = () => onOpenDetail({ view: "missed-tasks", title: "Missed Tasks", filters, emptyText: "No missed tasks for these filters." });

  const kpiDefs: { label: string; value: number; color: string; drill?: ReportLeadFilters }[] = dataCalling
    ? [
      { label: "Total Leads Assigned", value: k.assigned, color: C.black, drill: { assignedOnly: true } },
      { label: "Call Made", value: k.callsMade, color: C.green, drill: calledDrill(callerIds) },
      { label: "Connected", value: k.connected, color: C.red, drill: connectedDrill },
      { label: "Not Qualified", value: k.notQualified, color: C.orange, drill: notQualifiedDrill },
      { label: "Qualified", value: k.qualified, color: C.blue, drill: qualifiedDrill },
      { label: "RNR", value: k.rnr, color: C.orange, drill: rnrDrill },
      { label: "Missed Tasks", value: k.missedTasks, color: C.blue }
    ]
    : [
      { label: "Total Leads", value: k.totalLeads, color: C.black, drill: {} },
      { label: "Qualified Leads", value: k.qualified, color: C.green, drill: qualifiedDrill },
      { label: "Site Visits", value: k.siteVisits, color: C.red, drill: { status: ["SITE_VISIT_SCHEDULED", "SITE_VISIT_DONE"] } },
      { label: "RNR", value: k.rnr, color: C.orange, drill: { status: ["RNR"] } },
      { label: "Follow Ups", value: k.followUps, color: C.blue, drill: { status: ["FOLLOWUP"] } },
      { label: "Call Backs", value: k.callBacks, color: C.orange, drill: { status: CALL_BACK_CODES } },
      { label: "Missed Tasks", value: k.missedTasks, color: C.blue }
    ];
  const kpiCards: Kpi[] = kpiDefs.map(c => ({
    key: c.label, label: c.label, value: fmtN(c.value), color: c.color,
    onPress: c.label === "Missed Tasks" ? openMissedTasks : () => openLeads(c.label, c.drill ?? {})
  }));

  // ---- Salesperson Leads Report ----
  const leadsOf = (r: TeamReportSalespersonRow, label: string, extra: ReportLeadFilters): ReportDetail =>
    ({ view: "leads", title: `${r.name} · ${label}`, filters: { ...baseDrill, assignedAgentId: [r.agentId], ...extra } });
  const salesColumns: { label: string; value: (r: TeamReportSalespersonRow) => number; detail: (r: TeamReportSalespersonRow) => ReportDetail }[] = dataCalling
    ? [
      { label: "Leads Assigned", value: r => r.assigned, detail: r => leadsOf(r, "Leads Assigned", { assignedOnly: true }) },
      { label: "Call Made", value: r => r.callsMade, detail: r => leadsOf(r, "Call Made", calledDrill([r.agentId])) },
      { label: "Connected", value: r => r.connected, detail: r => leadsOf(r, "Connected", connectedDrill) },
      { label: "Qualified Leads", value: r => r.qualified, detail: r => leadsOf(r, "Qualified Leads", qualifiedDrill) },
      { label: "RNR", value: r => r.rnr, detail: r => leadsOf(r, "RNR", rnrDrill) },
      { label: "Not Qualified", value: r => r.notQualified, detail: r => leadsOf(r, "Not Qualified", notQualifiedDrill) }
    ]
    : [
      { label: "Qualified Leads", value: r => r.qualified, detail: r => leadsOf(r, "Qualified Leads", qualifiedDrill) },
      { label: "Site Visits", value: r => r.siteVisits, detail: r => leadsOf(r, "Site Visits", { status: ["SITE_VISIT_SCHEDULED", "SITE_VISIT_DONE"] }) },
      { label: "RNR", value: r => r.rnr, detail: r => leadsOf(r, "RNR", { status: ["RNR"] }) },
      { label: "Follow Ups", value: r => r.followUps, detail: r => leadsOf(r, "Follow Ups", { status: ["FOLLOWUP"] }) },
      { label: "Call Backs", value: r => r.callBacks, detail: r => leadsOf(r, "Call Backs", { status: CALL_BACK_CODES }) },
      { label: "Missed Tasks", value: r => r.missedTasks, detail: r => ({ view: "missed-tasks", title: `${r.name} · Missed Tasks`, filters: { ...filters, assignedAgentId: [r.agentId] }, emptyText: "No missed tasks." }) }
    ];

  // ---- Salesperson Site Visit Report ----
  const sv = report.siteVisits.kpis;
  const openSvCard = (card: SiteVisitCardKey, title: string) => onOpenDetail({ view: "site-visit-card", title, filters, card });
  const svCards: Kpi[] = [
    { key: "qualified", label: "Qualified Leads", value: fmtN(sv.qualified), color: C.black, onPress: () => openLeads("Qualified Leads", qualifiedDrill) },
    { key: "leads", label: "Total Lead SV", value: fmtN(sv.leads), color: C.green, onPress: () => openSvCard("leads", "Total Lead SV") },
    { key: "scheduled", label: "Total SV Scheduled", value: fmtN(sv.scheduled), color: C.orange, onPress: () => openSvCard("scheduled", "Total SV Scheduled") },
    { key: "done", label: "Site Visit Done", value: fmtN(sv.done), color: C.green, onPress: () => openSvCard("done", "Site Visit Done") },
    { key: "missedLeads", label: "SV Missed Leads", value: fmtN(sv.missedLeads), color: C.blue, onPress: () => openSvCard("missedLeads", "SV Missed Leads") },
    { key: "missedTasks", label: "SV Missed Task", value: fmtN(sv.missedTasks), color: C.red, onPress: () => openSvCard("missedTasks", "SV Missed Task") },
    { key: "avg", label: "Avg. SV Reschedule", value: sv.avgReschedules.toLocaleString("en-IN", { maximumFractionDigits: 1 }), color: C.blue, onPress: () => openSvCard("avg", "Avg. SV Reschedule") }
  ];
  const salespersonById = useMemo(() => new Map(report.salespeople.map(r => [r.agentId, r])), [report.salespeople]);
  const q2svOf = (r: TeamSiteVisitLead) => {
    const s = r.salespersonId ? salespersonById.get(r.salespersonId) : undefined;
    return s ? formatPercent(s.siteVisits, s.qualified) : "—";
  };
  const svRows = report.siteVisits.leads;
  // Website ProjectReportTable: Lead Name search + Columns (Manage Columns).
  const [svSearch, setSvSearch] = useState("");
  const [svCols, setSvCols] = useState<Record<SvColumnKey, boolean>>(SV_DEFAULT_COLUMNS);
  const [svColsOpen, setSvColsOpen] = useState(false);
  const svQuery = svSearch.trim().toLowerCase();
  const svShown = useMemo(() => (svQuery ? svRows.filter(r => r.name.toLowerCase().includes(svQuery)) : svRows), [svRows, svQuery]);
  // Website ProjectReportTable / TablePagination: one page at a time, the app starts at 5 rows (user's choice), Rows per page picks more.
  const svPg = usePagination(svShown, DEFAULT_PAGE_SIZE, `${filtersKey}|${svSearch}`);
  const salesPg = usePagination(report.salespeople, DEFAULT_PAGE_SIZE, filtersKey);

  // Page changes scroll back to the top of that report's card.
  const scrollRef = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const cardY = useRef<Record<string, number>>({});
  const toCard = (k: string) => scrollRef.current?.scrollTo({ y: Math.max(0, (cardY.current[k] ?? 0) - 8), animated: false });
  const onCardLayout = (k: string) => (e: { nativeEvent: { layout: { y: number } } }) => { cardY.current[k] = e.nativeEvent.layout.y; };

  // ---- Salesperson Data Calling Report (server pages) ----
  const [dcRows, setDcRows] = useState<TeamDataCallingLeadRow[]>([]);
  const [dcTotal, setDcTotal] = useState(0);
  const [dcPage, setDcPage] = useState(1);
  const [dcSize, setDcSize] = useState(DEFAULT_PAGE_SIZE);
  const [dcLoading, setDcLoading] = useState(false);
  useEffect(() => { setDcPage(1); }, [filtersKey]);
  const dcLive = useRef(liveKey);
  useEffect(() => {
    if (!dataCalling) return;
    let cancelled = false;
    const quiet = dcLive.current !== liveKey;
    dcLive.current = liveKey;
    if (!quiet) setDcLoading(true);
    apiListTeamDataCallingLeads(filters, dcPage, dcSize)
      .then(r => { if (!cancelled) { setDcRows(r.rows); setDcTotal(r.totalCount); } })
      .catch(() => { /* keep the previous page */ })
      .finally(() => { if (!cancelled) setDcLoading(false); });
    return () => { cancelled = true; };
    // filtersKey covers filters
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dataCalling, filtersKey, dcPage, dcSize, reloadKey, liveKey]);

  // ---- Report tables (website DATA_CALLING_COLUMNS / svColumns) ----
  const leadName = (name: string, phone: string | null, missed: number | undefined, leadId: string) => (
    <LeadNameCell name={name} phone={phone ? displayPhone(phone, user) : null} onOpen={() => onOpenLead(leadId)} missed={isAdminOrManager(user) && missed ? missed : undefined} />
  );
  const dcColumns: WebColumn<TeamDataCallingLeadRow>[] = [
    { key: "name", header: "Lead Name", width: 150, render: r => leadName(r.lead_name, r.phone, r.missed_task_count, r.lead_id) },
    { key: "salesperson", header: "Salesperson", width: 140, render: r => <CellText>{r.assigned_to_name ?? "—"}</CellText> },
    { key: "subSource", header: "Sub-Source", width: 130, render: r => <CellText>{r.sub_source ?? "—"}</CellText> },
    { key: "callStatus", header: "Call Status", width: 120, render: r => <CellText>{normalizeCallResult(r.call_status, r.call_sub_status).callStatus ?? "Not called yet"}</CellText> },
    {
      key: "qualification", header: "Qualification", width: 130,
      render: r => {
        const { callStatus, callSubStatus } = normalizeCallResult(r.call_status, r.call_sub_status);
        const q = callStatus === "Connected" && callSubStatus ? (callSubStatus === "Qualified" ? "Qualified" : "Not Qualified")
          : callStatus === "Not Reachable" && callSubStatus ? callSubStatus : "-";
        return <CellText>{q}</CellText>;
      }
    },
    { key: "lastCalled", header: "Last Called", width: 150, render: r => <CellText>{formatDateTime(r.last_called_at)}</CellText> },
    { key: "nextCall", header: "Next Call Date", width: 150, render: r => <CellText>{formatDateTime(r.next_call_at)}</CellText> }
  ];
  const svColumns: WebColumn<TeamSiteVisitLead>[] = [
    {
      key: "name", width: 160,
      header: <HeaderSearch label="Lead Name" value={svSearch} onChange={setSvSearch} placeholder="Search lead..." />,
      render: r => leadName(r.name, r.phone, r.missedTaskCount, r.leadId)
    },
    { key: "scheduled", header: "SV Schedule Date", width: 130, render: r => <CellText>{formatDate(r.scheduledAt)}</CellText> },
    { key: "done", header: "SV Done Date", width: 120, render: r => <CellText>{r.doneAt ? formatDate(r.doneAt) : r.done ? "Done" : "-"}</CellText> },
    { key: "rescheduled", header: "SV Reschedule Date", width: 140, render: r => <CellText>{formatDate(r.rescheduledAt)}</CellText> },
    { key: "reason", header: "Reschedule Reason", width: 180, render: r => <CellText lines={3}>{r.rescheduleReason || "-"}</CellText> },
    ...(svCols.missed ? [{ key: "missed", header: "SV Missed", width: 100, render: (r: TeamSiteVisitLead) => <CellText>{r.missedCount}</CellText> }] : []),
    { key: "count", header: "Reschedule Count", width: 120, render: r => <CellText strong>{r.rescheduleCount}</CellText> },
    ...(svCols.q2sv ? [{ key: "q2sv", header: "Q2SV %age", width: 100, render: (r: TeamSiteVisitLead) => <CellText>{q2svOf(r)}</CellText> }] : []),
    ...(svCols.missedTasks ? [{ key: "missedTasks", header: "SV Missed Tasks", width: 120, render: (r: TeamSiteVisitLead) => <CellText>{r.allMissedCount}</CellText> }] : []),
    ...(svCols.nextCall ? [{ key: "nextCall", header: "Next Call Date", width: 150, render: (r: TeamSiteVisitLead) => <CellText>{formatDateTime(r.nextCallAt)}</CellText> }] : [])
  ];

  // ---- EOD Time ----
  const [companyEod, setCompanyEod] = useState("");
  useEffect(() => {
    if (admin) apiGetTenantEodTime().then(setCompanyEod).catch(() => {});
  }, [admin]);

  const switchMode = (next: TeamReportMode) => { if (next !== mode) setMode(next); };

  // ---- Main tabs (website reports/page.tsx): Manager and Marketing are Admin only ----
  const [tab, setTab] = useState<ReportsTab>(() => (initialTab && (admin || initialTab === "agent") ? initialTab : "agent"));
  const visibleTabs = ([["agent", "Team Reports"], ["manager", "Manager Reports"], ["marketing", "Marketing Reports"]] as const)
    .filter(([key]) => admin || key === "agent");

  // ---- Downloads (recorded first, for Download History) ----
  const exportFilters = teamExportFilters({
    dataCalling, range, campaigns: campaignFilter, properties: propertyFilter,
    teams: teamFilter.map(id => teamOptions.find(t => t.id === id)?.label ?? id),
    sources: sourceFilter, subSources: subSourceFilter,
    salespeople: salespersonFilter.map(id => { const u = users.find(x => x.id === id); return u ? fullName(u) : id; })
  });
  const downloadSalespeopleCsv = () => downloadSalespeople({ dataCalling, range, exportFilters, columns: salesColumns, rows: report.salespeople });
  const downloadSiteVisitsCsv = () => downloadSiteVisits({ range, exportFilters, report, q2svOf, user });

  return (
    <ScrollView
      ref={scrollRef}
      style={styles.page}
      contentContainerStyle={styles.content}
      keyboardShouldPersistTaps="handled"
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); setReloadKey(x => x + 1); }} />}
    >
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.tabsLine}>
        {visibleTabs.map(([key, label]) => (
          <Pressable key={key} onPress={() => setTab(key)} style={[styles.mainTab, tab === key && styles.mainTabOn]}>
            <Text style={[styles.mainTabText, tab === key && styles.mainTabTextOn]}>{label}</Text>
          </Pressable>
        ))}
      </ScrollView>

      {admin && <ReportDownloadHistory />}

      {tab === "manager" && (
        <ManagerReportsTab user={user} range={range} onRangeChange={setRange} allTimeRange={allTimeRange} refreshKey={reloadKey} liveKey={liveKey} onOpenDetail={onOpenDetail} />
      )}
      {tab === "marketing" && (
        <MarketingReportsTab range={range} onRangeChange={setRange} allTimeRange={allTimeRange} refreshKey={reloadKey} liveKey={liveKey} onOpenDetail={onOpenDetail} />
      )}

      {tab === "agent" && (<>

      {admin && (
        <EodTime
          label="EOD Time"
          initial={companyEod}
          onSave={async t => {
            try { await apiUpdateTenantEodTime(t); setCompanyEod(t); return "Company default EOD report time saved."; }
            catch (e) { return e instanceof Error && e.message ? e.message : "Could not save the EOD report time. Please try again."; }
          }}
        />
      )}
      {manager && (
        <EodTime
          label="Your Team's EOD Time"
          initial=""
          onSave={async t => {
            try { await apiUpdateMyEodReportTime(t); return "Your team's EOD report time saved."; }
            catch (e) { return e instanceof Error && e.message ? e.message : "Could not save the EOD report time. Please try again."; }
          }}
        />
      )}

      <View style={styles.segment}>
        {([["LEADS", "Leads"], ["DATA_CALLING", "Data Calling"]] as const).map(([value, label]) => (
          <Pressable key={value} onPress={() => switchMode(value)} style={[styles.segBtn, mode === value && styles.segOn]}>
            <Text style={[styles.segText, mode === value && styles.segTextOn]}>{label}</Text>
          </Pressable>
        ))}
      </View>

      <View style={styles.filters}>
        {!dataCalling && <MultiSelect label="Campaigns" options={campaignOptions} selected={campaignFilter} onChange={setCampaignFilter} />}
        <RangePicker value={range} onChange={v => { if (v) setRange(v); }} allTimeRange={allTimeRange} />
        <MultiSelect label="Property" options={propertyOptions} selected={propertyFilter} onChange={setPropertyFilter} />
        {admin && <MultiSelect label="Team" options={teamOptions.map(t => ({ value: t.id, label: t.label }))} selected={teamFilter} onChange={setTeamFilter} />}
        {dataCalling
          ? <MultiSelect label="Source" options={subSourceOptions} selected={subSourceFilter} onChange={setSubSourceFilter} />
          : <MultiSelect label="Source" options={SOURCE_OPTIONS.map(o => o.label)} selected={sourceFilter} onChange={setSourceFilter} />}
      </View>

      {!!loadError && <LoadError message={loadError} onRetry={() => setReloadKey(k => k + 1)} />}

      <View style={styles.tilesCard}>
        <KpiGrid cards={kpiCards} loading={loading} />
      </View>

      {/* Salesperson Leads Report */}
      <View style={styles.card} onLayout={onCardLayout("sales")}>
        <View style={styles.titleRow}>
          <Text style={[styles.cardTitle, styles.titleFlex]}>Salesperson Leads Report</Text>
          <DownloadButton onDownload={downloadSalespeopleCsv} />
        </View>
        {salespersonPool.length > 0 && (
          <View style={styles.row}>
            <MultiSelect label="Salesperson Name" options={salespersonPool.map(s => ({ value: s.id, label: s.name }))} selected={salespersonFilter} onChange={setSalespersonFilter} />
          </View>
        )}
        <ScrollView horizontal showsHorizontalScrollIndicator={false}>
          <View>
            <View style={[styles.tRow, styles.tHead]}>
              <Text style={[styles.tName, styles.th]}>Salesperson Name</Text>
              {salesColumns.map(c => <Text key={c.label} style={[styles.tNum, styles.th]}>{c.label}</Text>)}
            </View>
            {loading && report.salespeople.length === 0 ? (
              <ActivityIndicator style={styles.loader} color={colors.primary} />
            ) : report.salespeople.length === 0 ? (
              <Text style={[rowStyles.empty, styles.tableEmpty]}>No leads for these filters.</Text>
            ) : (
              salesPg.pageRows.map((r, i) => {
                const removed = r.agentId.startsWith("removed:");
                return (
                  <View key={r.agentId} style={[styles.tRow, i < salesPg.pageRows.length - 1 && styles.tLine]}>
                    <Text style={[styles.tName, styles.tdName]} numberOfLines={2}>{r.name}</Text>
                    {salesColumns.map(c => (
                      // A removed agent keeps their counts but has no account to open a list for.
                      <Pressable key={c.label} disabled={removed} onPress={() => onOpenDetail(c.detail(r))} style={styles.tNum} hitSlop={4}>
                        <Text style={[styles.td, !removed && styles.tdLink]}>{fmtN(c.value(r))}</Text>
                      </Pressable>
                    ))}
                  </View>
                );
              })
            )}
          </View>
        </ScrollView>
        <Pager {...salesPg.pagerProps} onPage={p => { toCard("sales"); salesPg.setPage(p); }} rowLabel="Row" />
      </View>

      {dataCalling && (
        <View onLayout={onCardLayout("dc")}>
          {/* Website PagedReportCard with DATA_CALLING_COLUMNS. */}
          <WebTable
            columns={dcColumns}
            rows={dcRows}
            rowKey={r => r.lead_id}
            onRowPress={r => onOpenLead(r.lead_id)}
            loading={dcLoading && dcRows.length === 0}
            title="Salesperson Data Calling Report"
            empty={<Text style={styles.emptyText}>No Data Calling leads for these filters.</Text>}
            footer={<Pager layout="table" page={dcPage} pageSize={dcSize} total={dcTotal} onPage={p => { toCard("dc"); setDcPage(p); }} onPageSize={n => { setDcSize(n); setDcPage(1); }} rowLabel="Row" />}
          />
        </View>
      )}

      {/* Salesperson Site Visit Report (website ProjectReportTable: Lead Name 🔍, Columns) */}
      <View onLayout={onCardLayout("sv")}>
        <WebTable
          columns={svColumns}
          rows={svPg.pageRows}
          rowKey={r => r.leadId}
          onRowPress={r => onOpenLead(r.leadId)}
          loading={loading && svRows.length === 0}
          toolbar={
            <View style={styles.tableTop}>
              <View style={styles.titleRow}>
                <Text style={[styles.cardTitle, styles.titleFlex]}>Salesperson Site Visit Report</Text>
                <DownloadButton onDownload={downloadSiteVisitsCsv} />
                <Pressable onPress={() => setSvColsOpen(true)} style={styles.colsBtn} hitSlop={4}>
                  <SlidersHorizontal size={14} color={colors.navy} />
                  <Text style={styles.colsText}>Columns</Text>
                </Pressable>
              </View>
              <View style={styles.innerTiles}><KpiGrid cards={svCards} loading={loading} /></View>
            </View>
          }
          empty={<Text style={styles.emptyText}>{svQuery ? `No lead matches "${svSearch.trim()}".` : "No site visits for these filters."}</Text>}
          footer={<Pager {...svPg.pagerProps} layout="table" onPage={p => { toCard("sv"); svPg.setPage(p); }} rowLabel="Lead" />}
        />
        <ColumnsSheet
          open={svColsOpen}
          onClose={() => setSvColsOpen(false)}
          columns={SV_MENU}
          visible={svCols}
          onToggle={k => setSvCols(prev => ({ ...prev, [k]: !prev[k] }))}
          onToggleAll={() => {
            const allOn = SV_MENU.every(c => svCols[c.key]);
            setSvCols(Object.fromEntries(SV_MENU.map(c => [c.key, !allOn])) as Record<SvColumnKey, boolean>);
          }}
        />
      </View>

      {!dataCalling && (
        <View onLayout={onCardLayout("missed")}>
          <MissedTaskReport filters={filters} baseDrill={baseDrill} refreshKey={refreshKey} onChanged={() => { setReloadKey(x => x + 1); onLeadsChanged?.(); }} user={user} onOpenLead={onOpenLead} exportFilters={exportFilters} onPageChange={() => toCard("missed")} />
        </View>
      )}
      </>)}
    </ScrollView>
  );
}

const LINE = "#EDEFF3";
const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.page },
  content: { padding: 16, gap: 12, paddingBottom: 32 },
  tabsLine: { flexGrow: 1, flexDirection: "row", gap: 20, borderBottomWidth: 1, borderBottomColor: colors.border },
  mainTab: { paddingBottom: 10, marginBottom: -1, borderBottomWidth: 2, borderBottomColor: "transparent" },
  mainTabOn: { borderBottomColor: colors.navy },
  mainTabText: { fontSize: 14, fontWeight: "600", color: colors.textSoft },
  mainTabTextOn: { color: colors.navy, fontWeight: "700" },
  eodWrap: { gap: 4 },
  eod: { flexDirection: "row", alignItems: "center", alignSelf: "flex-start", gap: 12, height: 36, paddingHorizontal: 12, borderRadius: 10, borderWidth: 1, borderColor: "#CBD5E1", backgroundColor: colors.white },
  eodPick: { flexDirection: "row", alignItems: "center", gap: 8 },
  eodLabel: { fontSize: 12, fontWeight: "700", color: colors.textSoft },
  eodValue: { fontSize: 13, fontWeight: "600", color: colors.textMid },
  eodSave: { fontSize: 12, fontWeight: "700", color: colors.navy },
  eodSaveOff: { color: "#9CA3AF" },
  eodMsg: { fontSize: 12, color: colors.textSoft },
  disabled: { opacity: 0.4 },
  segment: { flexDirection: "row", backgroundColor: "#F1F3F6", borderRadius: 11, padding: 3 },
  segBtn: { flex: 1, height: 38, borderRadius: 9, alignItems: "center", justifyContent: "center" },
  segOn: { backgroundColor: colors.white, elevation: 1 },
  segText: { fontSize: 13, fontWeight: "600", color: colors.textSoft },
  segTextOn: { color: colors.navy, fontWeight: "700" },
  filters: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  tilesCard: { backgroundColor: colors.white, borderRadius: 16, borderWidth: 1, borderColor: LINE, overflow: "hidden" },
  innerTiles: { borderRadius: 12, borderWidth: 1, borderColor: LINE, overflow: "hidden" },
  kpiGrid: { flexDirection: "row", flexWrap: "wrap" },
  kpi: { width: "33.333%", height: 84, paddingHorizontal: 12, paddingVertical: 10, justifyContent: "space-between" },
  rightLine: { borderRightWidth: 1, borderRightColor: LINE },
  bottomLine: { borderBottomWidth: 1, borderBottomColor: LINE },
  pressed: { backgroundColor: colors.activeCard },
  kpiLabel: { fontSize: 11.5, lineHeight: 15, color: colors.textSoft },
  kpiBottom: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  kpiValue: { fontSize: 20, lineHeight: 24, fontWeight: "700" },
  card: { backgroundColor: colors.white, borderRadius: 16, borderWidth: 1, borderColor: LINE, padding: 14, gap: 12 },
  cardTitle: { fontSize: 15, fontWeight: "700", color: colors.text },
  titleRow: { flexDirection: "row", alignItems: "center", gap: 10 },
  titleFlex: { flex: 1 },
  row: { flexDirection: "row" },
  loader: { paddingVertical: 20 },
  list: { gap: 8 },
  tRow: { flexDirection: "row", alignItems: "center", minHeight: 46 },
  tHead: { minHeight: 36, borderBottomWidth: 1, borderBottomColor: colors.border },
  tLine: { borderBottomWidth: 1, borderBottomColor: "#F1F5F9" },
  th: { fontSize: 11, fontWeight: "700", color: colors.textSoft },
  tName: { width: 128, paddingRight: 8 },
  tNum: { width: 78, paddingHorizontal: 4, alignItems: "center", textAlign: "center" },
  tdName: { fontSize: 13, fontWeight: "600", color: colors.text },
  td: { fontSize: 13, color: colors.textMid, textAlign: "center" },
  tdLink: { color: colors.navy, fontWeight: "700", textDecorationLine: "underline" },
  tableEmpty: { width: 128 + 78 * 6 },
  colsBtn: { flexDirection: "row", alignItems: "center", gap: 5, height: 32, paddingHorizontal: 10, borderRadius: 8, borderWidth: 1, borderColor: colors.border },
  colsText: { fontSize: 12.5, fontWeight: "600", color: colors.navy },
  moreBtn: { height: 40, alignItems: "center", justifyContent: "center" },
  moreText: { fontSize: 13, fontWeight: "600", color: colors.link },
  tableTop: { paddingHorizontal: 14, paddingTop: 14, paddingBottom: 12, gap: 12 },
  emptyText: { textAlign: "center", color: colors.textFaint, fontStyle: "italic", fontSize: 12.5 }
});
