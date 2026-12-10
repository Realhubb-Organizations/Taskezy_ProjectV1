"use client";

import React, { Suspense, useState, useRef, useMemo, useEffect } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { createPortal } from "react-dom";
import { useApp, Lead } from "@/context/AppContext";
import { ArrowLeft, ChevronRight, ChevronDown, Search, Minus, X, Copy, Users, Plus, Check, Trash2, AlertTriangle, GripVertical, Building2 } from "lucide-react";
import { ResponsiveContainer, LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, ReferenceLine } from "recharts";
import UploadLeadsModal from "@/components/crm/UploadLeadsModal";
import LeadDetailDrawer from "@/components/crm/LeadDetailDrawer";
import { useDataCallingProperties } from "@/lib/useDataCallingProperties";
import { LineSkeleton, TableRowsSkeleton } from "@/components/ui/Skeletons";
import { SearchableMultiSelect, SearchableSelect } from "@/components/ui/SearchableDropdown";
import TablePagination, { usePagination } from "@/components/ui/TablePagination";
import DateRangePicker, { DateRangeValue, toIsoDate } from "@/components/ui/DateRangePicker";
import DateRangeSelect from "@/components/ui/DateRangeSelect";
import { canChangeLeadStatus, canReassignThisLead, canUploadLeads, isLeadAssignableUser, otherManagers, splitEvenly, uploadAssignableUsers, STATUS_LOCKED_HINT } from "@/lib/leadAssignment";
import { nextCallFor } from "@/lib/followups";
import NextCallCell from "@/components/crm/NextCallCell";
import { useDialog } from "@/components/ui/DialogProvider";
import LeadNoteCell from "@/components/crm/LeadNoteCell";
import LeadRowActionsMenu from "@/components/crm/LeadRowActionsMenu";
import { isPhoneLayout } from "@/lib/viewport";
import { dateRangeLabel } from "@/lib/dateRangeLabel";
import { apiBulkDeleteLeads, apiBulkReassignLeads, apiBulkSetLeadProperty, apiDeleteLead, apiGetDataCallingAgentHistory, apiGetDataCallingCallDays, apiGetDataCallingDeletedLeads, type ApiDeletedDataCallingLead, type DataCallingAgentHistory } from "@/lib/apiClient";
import { dbCodeToFrontendStatus } from "@/lib/leadStatusMapping";
import { useLiveRefresh } from "@/lib/useLiveRefresh";
import { maskPhone, maskEmail } from "@/lib/maskPII";
import { ExcelIcon } from "@/components/icons/ContactIcons";
import { canTriggerLeadCall, triggerLeadCall, triggerLeadWhatsApp } from "@/lib/callTrigger";
import { CallSubStatus, NOT_REACHABLE_SUB_STATUS_OPTIONS, anySubStatusOf, isQualifiedCall, isUnqualifiedCall, ncLabel, normalizeCallResult, subStatusOptionsFor } from "@/lib/callSubStatus";
import { AnalyticsPerformanceRow, callResultAt, computeAnalyticsPerformanceRows, isCallNotQualified, withCallsMade as setRowCallsMade } from "@/lib/dataCallingResults";
import { DateSortButton, sortByDate, type SortDir } from "@/components/ui/DateSortButton";
import MissedCountBadge from "@/components/crm/MissedCountBadge";
import { ROW_CALL_STATUS_OPTIONS, useCallStatusUpdate } from "@/components/crm/useCallStatusUpdate";
import { StatusHeaderFilter } from "@/components/finance/stShared";
import SettingsButton from "@/components/ui/SettingsButton";
import { isInPreset, presetFromLabel, type DatePreset } from "@/lib/datePresets";


function formatDateTime(iso?: string): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (isNaN(d.getTime())) return iso;
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

// leads.assigned_agent_id is NOT NULL at the DB level (leads.repository.ts
// inner-joins users on it), so assignedAgent is always some real agent's
// name even for a lead nobody has actually started working yet — that
// pipeline state is tracked via isUnassignedInSystem instead (see
// AppContext.tsx — the backend's internal UNASSIGNED sentinel, not one of
// the 14 user-facing Lead Status values). That's the real signal the bulk
// Assign button keys off; a missing/placeholder assignedAgent is kept as a
// defensive fallback only.
function isUnassignedLead(l: Lead): boolean {
  return !!l.isUnassignedInSystem || !l.assignedAgent || l.assignedAgent === "Not Assigned";
}

// Togglable columns for the Data Calling table, driven by its own Filter
// drawer (same bordered-card pattern as the Campaigns page). Lead Name/
// Email/Status/Next Call Date are always shown (the table's identity +
// core contact-workflow columns), same convention as every other table in
// this app keeping its primary column(s) outside the toggle list.
// "Qualified Leads"/"Unqualified Leads"/"CPL"/"Qualified %age" are
// aggregate concepts that don't have a real per-lead-row meaning, so those
// cells honestly render "—" rather than a fabricated number when shown.
type DataCallingColumnKey =
  | "email" | "nextCallDate"
  | "property" | "date" | "qualifiedLeads" | "dataCallSource" | "unqualifiedLeads"
  | "cpl" | "assignedTo" | "usageCount" | "notes" | "qualifiedPercent" | "actions" | "qualificationStatus" | "uploadedBy";

const DATA_CALLING_COLUMNS: { key: DataCallingColumnKey; label: string }[] = [
  { key: "email", label: "Email" },
  { key: "nextCallDate", label: "Next Call Date" },
  { key: "property", label: "Property" },
  { key: "date", label: "Date" },
  { key: "qualifiedLeads", label: "Qualified Leads" },
  { key: "dataCallSource", label: "Data Call Source" },
  { key: "unqualifiedLeads", label: "Unqualified Leads" },
  { key: "cpl", label: "CPL" },
  { key: "assignedTo", label: "Assigned To" },
  { key: "usageCount", label: "Usage Count" },
  { key: "notes", label: "Notes" },
  { key: "qualifiedPercent", label: "Qualified %age" },
  { key: "actions", label: "Actions" },
  { key: "qualificationStatus", label: "Sub-status" },
  { key: "uploadedBy", label: "Uploaded By" }
];

const DATA_CALLING_DEFAULT_VISIBLE_COLUMNS: Record<DataCallingColumnKey, boolean> = {
  email: true, nextCallDate: true,
  property: true, date: true, qualifiedLeads: false, dataCallSource: false, unqualifiedLeads: false,
  cpl: false, assignedTo: true, usageCount: false, notes: true, qualifiedPercent: false, actions: false,
  qualificationStatus: true, uploadedBy: true
};

// This table's actual column sequence before drag-reorder shipped — NOT
// the same as DATA_CALLING_COLUMNS's own declaration order above, which
// differs. Used as the default columnOrder so a user who's never dragged
// anything sees exactly today's layout, not a silently reshuffled one.
const DATA_CALLING_DEFAULT_COLUMN_ORDER: DataCallingColumnKey[] = [
  "email", "qualificationStatus", "assignedTo", "date", "notes", "nextCallDate",
  "property", "dataCallSource", "uploadedBy", "usageCount", "qualifiedLeads",
  "unqualifiedLeads", "cpl", "qualifiedPercent", "actions"
];

// The Analytics tab's Source Performance table's extra togglable columns —
// the exact same label set (and default on/off state) as the Campaigns
// page's own Campaign Name table Filter drawer, reused here for visual and
// interaction consistency across the app's ads/leads breakdown tables. Most
// have no real backing field for a calling source (no ad spend, click, or
// impression tracking exists at that level here), so they honestly render
// "—" rather than a fabricated number, same convention as Campaigns.
type AnalyticsColumnKey =
  | "cpl" | "date" | "status" | "ctr" | "siteVisit" | "clicks"
  | "adSetName" | "impressions" | "source" | "qcpl" | "unqualifiedLeads" | "qualifiedLeads" | "callsMade";

const ANALYTICS_COLUMNS: { key: AnalyticsColumnKey; label: string }[] = [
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
  { key: "qualifiedLeads", label: "Qualified Leads" },
  // Optional: once per lead per day. The fixed "Unique Calls Made" column counts each lead once.
  { key: "callsMade", label: "Calls Made" }
];

const ANALYTICS_DEFAULT_VISIBLE_COLUMNS: Record<AnalyticsColumnKey, boolean> = {
  cpl: true, date: false, status: true, ctr: false, siteVisit: true, clicks: false,
  adSetName: false, impressions: false, source: false, qcpl: false,
  unqualifiedLeads: true, qualifiedLeads: true, callsMade: false
};

const ANALYTICS_CHART_METRICS = ["Qualified", "RNR", "Calls Made", "Total Leads", "Not Qualified"] as const;
type AnalyticsChartMetric = typeof ANALYTICS_CHART_METRICS[number];

function analyticsLeadMatchesMetric(l: Lead, metric: AnalyticsChartMetric): boolean {
  switch (metric) {
    case "Qualified": return isQualifiedCall(l);
    case "RNR": return l.callStatus === "RNR";
    case "Calls Made": return false; // counted from the Call button's records (chartData)
    case "Total Leads": return true;
    case "Not Qualified": return isCallNotQualified(l);
  }
}

// What the call came to, e.g. "Connected · Qualified" — shown in the lead
// lists instead of the lead status, which Data Calling never changes (it
// reads "New Lead" on almost every lead here).
function callResultLabel(l: Pick<Lead, "callStatus" | "callSubStatus">): string {
  if (!l.callStatus) return "—";
  const sub = anySubStatusOf(l);
  return sub ? `${l.callStatus} · ${sub}` : l.callStatus;
}

/** The different Call Results in a list, in a fixed order, for the Call Result column filter. */
const CALL_RESULT_ORDER = [
  "Connected · Qualified", "Connected · Unqualified", "Connected", "Call Back", "RNR",
  ...NOT_REACHABLE_SUB_STATUS_OPTIONS.map(r => `Not Reachable · ${r}`), "Not Reachable", "—"
];
function callResultOptionsOf(leads: Pick<Lead, "callStatus" | "callSubStatus">[]): string[] {
  const present = new Set(leads.map(callResultLabel));
  return CALL_RESULT_ORDER.filter(r => present.has(r));
}

// A deleted Data Calling lead, for the analytics only (it isn't on the list
// and can't be opened) — counted as it was when deleted.
// Old snapshots (before migration 068) are read as the new results.
function deletedLeadForAnalytics(r: ApiDeletedDataCallingLead): Lead {
  const { callStatus, callSubStatus } = normalizeCallResult(r.call_status, r.call_sub_status);
  return {
    id: r.id,
    name: r.name ?? "—",
    phone: "",
    status: dbCodeToFrontendStatus(r.status_code ?? "NEW_LEAD"),
    assignedAgent: r.assigned_agent_name ?? undefined,
    assignedAgentId: r.assigned_agent_id ?? undefined,
    source: r.source ?? undefined,
    subSource: r.sub_source ?? undefined,
    callStatus,
    callSubStatus,
    callStatusAt: r.call_status_at ?? undefined,
    createdAtStr: r.created_at ?? undefined,
    deletedFromDataCalling: true
  } as Lead;
}

// A lead's Data Calling property; older uploads only have a main one.
const dcPropertyOf = (l: Lead) => l.dataCallingProperty || l.property;

// A Performance-table number's own page (?perf=…): whose row, which number.
type PerfMetric = "total" | "calls" | "connected" | "qualified" | "rnr" | "unqualified" | "siteVisits";
interface PerfDetail { by: "salesperson" | "source"; name: string; metric: PerfMetric; label: string }
const PERF_METRICS: PerfMetric[] = ["total", "calls", "connected", "qualified", "rnr", "unqualified", "siteVisits"];
function parsePerfDetail(raw: string | null): PerfDetail | null {
  if (!raw) return null;
  try {
    const d = JSON.parse(raw) as PerfDetail;
    return d && (d.by === "salesperson" || d.by === "source") && typeof d.name === "string" && PERF_METRICS.includes(d.metric) && typeof d.label === "string" ? d : null;
  } catch {
    return null;
  }
}
// Where the Analytics tab was scrolled when a number was opened, for Back.
let savedAnalyticsScroll = 0;

export default function DataCallingPage() {
  // useSearchParams needs a Suspense boundary for the static build.
  return (
    <Suspense fallback={null}>
      <DataCallingPageContent />
    </Suspense>
  );
}

function DataCallingPageContent() {
  // Data Calling is the bulk-uploaded cold-outreach pipeline, kept separate
  // from the rest of the CRM's real, ad-driven leads — dataCallingLeads is
  // the ONLY-bulk-upload view AppContext derives for exactly this page (see
  // AppContext.tsx), aliased to `leads` here so the rest of this large file
  // needs no other changes.
  const {
    dataCallingLeads: leads, leads: mainLeads, properties, users, currentUser, activeRole, updateLeadStatus, reassignLead,
    bulkImportLeads, removeLeadsLocally, removeFromDataCallingLocally, isDataLoading, recordCallEnded, recordWhatsAppOpened
  } = useApp();
  const { toast, confirm, prompt: promptDialog } = useDialog();
  // Bulk select + Assign/Reshuffle are an admin-only workflow — a sales
  // agent has no one to hand leads off to in that sense, so the checkbox
  // column and both toolbar buttons stay admin-only.
  const isAdmin = activeRole === "ADMIN";
  // Member-only column-default narrowing (Task A, 2026-10-10) — a sales
  // agent doesn't need Property/Sub-status cluttering the row by default;
  // Admin/Manager keep today's behavior untouched.
  const isMember = currentUser?.role_type === "Member";
  // Owner, the owner's manager (their team's leads) or an admin — same rule
  // the server enforces; every change is recorded in Activity History.
  const canEditLeadStatus = (l: Lead) => canChangeLeadStatus(l, currentUser, users);
  const callAllowed = canTriggerLeadCall(isAdmin, currentUser?.email);
  const handleCall = (lead: Lead) => {
    triggerLeadCall(lead, {
      isAdmin,
      userEmail: currentUser?.email,
      toast,
      onCallEnded: (leadId, startedAt, durationSeconds) => {
        recordCallEnded(leadId, startedAt, durationSeconds).catch((err) =>
          console.warn("Could not record call feedback gate:", err)
        );
      }
    });
  };
  const handleWhatsApp = (lead: Lead) => {
    triggerLeadWhatsApp(lead, {
      isAdmin,
      senderName: currentUser?.name,
      onReturn: (leadId) => {
        recordWhatsAppOpened(leadId).catch((err) => console.warn("Could not record WhatsApp feedback gate:", err));
      }
    });
  };
  // Data Calling Analytics tab — same tier as the main Leads page's Leads
  // Analytics (Admin or Manager); a sales Member doesn't get it (2026-10-09).
  // The tab switcher button below is the only way to reach "Analytics" (no
  // URL param drives it on this page), so gating that one spot is enough —
  // a Member can never set activeTab to "Analytics" through the UI.
  const canViewDataCallingAnalytics = isAdmin || currentUser?.role_type === "Manager";
  const propertiesList = properties.map(p => p.name);
  // Data Calling's own property list (Properties page → Data Calling
  // Properties) — the upload and Set Property pickers.
  const dataCallingProperties = useDataCallingProperties();
  const bulkUploadPropertiesList = useMemo(() => dataCallingProperties.map(p => ({ id: p.id, name: p.name })), [dataCallingProperties]);
  const bulkUploadAgentsList = useMemo(
    () => uploadAssignableUsers(users, currentUser).map(u => ({ id: u.id, name: u.name })),
    [users, currentUser]
  );

  const [isUploadLeadsOpen, setIsUploadLeadsOpen] = useState(false);
  const [uploadSuccessMsg, setUploadSuccessMsg] = useState("");

  const [activeTab, setActiveTab] = useState<"DataCalling" | "Analytics">("DataCalling");

  // Summary card date range — every one of the 5 cards below respects it
  // (see categoryLeadsInRange), same as the CRM Dashboard/Campaigns pages.
  // "Custom" = summaryCustomRange (picked from the dropdown's own calendar).
  // Metric cards open on All Time (narrow with the picker).
  const [dateRange, setDateRange] = useState<"Today" | "Yesterday" | "This Week" | "This Month" | "All Time" | "Custom">("All Time");
  const [summaryCustomRange, setSummaryCustomRange] = useState<DateRangeValue | null>(null);

  const today = new Date();

  // Shared Date Range rules (lib/datePresets.ts) — same days as the server.
  const mapDateRangeToKey = (dr: typeof dateRange): DatePreset => presetFromLabel(dr);
  const dateInRange = (dateStr: string | undefined, range: DatePreset, refNow: Date, customRange: DateRangeValue | null = null): boolean =>
    isInPreset(dateStr, range, customRange, refNow);
  const leadInSelectedRange = (l: Lead) => dateInRange(l.createdAtStr, mapDateRangeToKey(dateRange), today, summaryCustomRange);
  // Call results (Qualified / Not Qualified / RNR) count on the day the call
  // status was set, not the upload day (lib/dataCallingResults.ts).
  const resultInSelectedRange = (l: Lead) => dateInRange(callResultAt(l), mapDateRangeToKey(dateRange), today, summaryCustomRange);

  // Custom date-range calendar pill (toolbar) — the shared CRM
  // DateRangePicker. Independent of the summary-card preset above; null =
  // no custom range (every lead).
  const [appliedCustomRange, setAppliedCustomRange] = useState<DateRangeValue | null>(null);

  // Data Calling Analytics tab — its own Sub-Source scope, Filter drawer
  // (Source Performance table's extra columns), and chart controls. Shares
  // the page's existing calendar (appliedCustomRange, above) rather than
  // keeping a second date filter, so both tabs stay in sync on "when".
  // [] = every source.
  const [analyticsSubSources, setAnalyticsSubSources] = useState<string[]>([]);

  const [isAnalyticsFilterOpen, setIsAnalyticsFilterOpen] = useState(false);
  // Cost columns (CPL / QCPL) are admin-only: never offered to or shown for
  // managers and agents, and "Select All" can't switch them on either.
  const pickableAnalyticsColumns = isAdmin ? ANALYTICS_COLUMNS : ANALYTICS_COLUMNS.filter(c => c.key !== "cpl" && c.key !== "qcpl");
  const [analyticsVisibleColumns, setAnalyticsVisibleColumns] = useState<Record<AnalyticsColumnKey, boolean>>(
    isAdmin ? ANALYTICS_DEFAULT_VISIBLE_COLUMNS : { ...ANALYTICS_DEFAULT_VISIBLE_COLUMNS, cpl: false, qcpl: false }
  );
  const toggleAnalyticsColumn = (key: AnalyticsColumnKey) => setAnalyticsVisibleColumns(prev => ({ ...prev, [key]: !prev[key] }));
  const toggleSelectAllAnalyticsColumns = () => {
    const allOn = pickableAnalyticsColumns.every(c => analyticsVisibleColumns[c.key]);
    const next: Record<AnalyticsColumnKey, boolean> = { ...analyticsVisibleColumns };
    pickableAnalyticsColumns.forEach(c => { next[c.key] = !allOn; });
    setAnalyticsVisibleColumns(next);
  };

  const [salespersonSearchOpen, setSalespersonSearchOpen] = useState(false);
  const [salespersonSearch, setSalespersonSearch] = useState("");
  const [sourceSearchOpen, setSourceSearchOpen] = useState(false);
  const [sourceSearch, setSourceSearch] = useState("");

  const [analyticsChartMetric, setAnalyticsChartMetric] = useState<AnalyticsChartMetric>("Qualified");

  // Analytics tab's own stat-card drill-down — same click-to-expand pattern
  // as the Data Calling tab's cards above, kept as separate state so the two
  // tabs' drill-downs don't fight over which category/page is open.
  const [analyticsSelectedCategory, setAnalyticsSelectedCategory] = useState<string | null>(null);
  const [analyticsDrillSearchQuery, setAnalyticsDrillSearchQuery] = useState("");
  const [analyticsDrillCallResults, setAnalyticsDrillCallResults] = useState<string[]>([]);
  const [analyticsDrillPage, setAnalyticsDrillPage] = useState(1);
  const [analyticsDrillRowsPerPage, setAnalyticsDrillRowsPerPage] = useState(8);
  const analyticsDrillScrollRef = useRef<HTMLDivElement>(null);
  const analyticsDrillPageRowRefs = useRef<(HTMLTableRowElement | null)[]>([]);
  const analyticsDrillProgrammaticScroll = useRef(false);

  // Scrolls with the shared page <main> now (one scroll plane per screen —
  // see APP_UIUX_AUDIT.md), not this table's own boxed container. See
  // PendingLeadsTable.tsx's identical conversion for the full rationale.
  useEffect(() => {
    const main = analyticsDrillScrollRef.current?.closest("main");
    if (!main) return;
    const handleScroll = () => {
      if (analyticsDrillProgrammaticScroll.current) return;
      const mainTop = main.getBoundingClientRect().top;
      let current = 1;
      for (let i = 0; i < analyticsDrillPageRowRefs.current.length; i++) {
        const row = analyticsDrillPageRowRefs.current[i];
        if (row && row.getBoundingClientRect().top - mainTop <= 4) {
          current = i + 1;
        }
      }
      setAnalyticsDrillPage(prev => (prev !== current ? current : prev));
    };
    main.addEventListener("scroll", handleScroll, { passive: true });
    return () => main.removeEventListener("scroll", handleScroll);
  }, []);

  const goToAnalyticsDrillPage = (page: number, totalPages: number) => {
    const clamped = Math.max(1, Math.min(totalPages, page));
    setAnalyticsDrillPage(clamped);
    const row = analyticsDrillPageRowRefs.current[clamped - 1];
    const main = analyticsDrillScrollRef.current?.closest("main");
    if (!row || !main) return;
    analyticsDrillProgrammaticScroll.current = true;
    const top = clamped === 1 ? 0 : main.scrollTop + row.getBoundingClientRect().top - main.getBoundingClientRect().top;
    main.scrollTo({ top });
    requestAnimationFrame(() => {
      requestAnimationFrame(() => { analyticsDrillProgrammaticScroll.current = false; });
    });
  };

  const toggleAnalyticsCategory = (label: string) => {
    setAnalyticsSelectedCategory(prev => (prev === label ? null : label));
    setAnalyticsDrillSearchQuery("");
    setAnalyticsDrillCallResults([]);
    setAnalyticsDrillPage(1);
  };

  const closeAnalyticsDrill = () => setAnalyticsSelectedCategory(null);

  // A number in the Salesperson / Source Performance tables opens its leads on
  // their own page (?perf=…) with Back. This page stays mounted underneath
  // (hidden), so Back returns to the same filters, range and scroll.
  const router = useRouter();
  const searchParams = useSearchParams();
  const perf = parsePerfDetail(searchParams.get("perf"));
  const openPerfDetail = (by: PerfDetail["by"], name: string, metric: PerfMetric, label: string) => {
    savedAnalyticsScroll = document.querySelector("main")?.scrollTop ?? 0;
    setAnalyticsSelectedCategory(null);
    setAnalyticsDrillSearchQuery("");
    setAnalyticsDrillCallResults([]);
    setAnalyticsDrillPage(1);
    router.push(`/dashboard/crm/data-calling?perf=${encodeURIComponent(JSON.stringify({ by, name, metric, label }))}`, { scroll: false });
  };
  const closePerfDetail = () => {
    if (window.history.length > 1) router.back();
    else router.replace("/dashboard/crm/data-calling");
  };
  const perfOpen = !!perf;
  const wasPerfOpen = useRef(false);
  useEffect(() => {
    if (perfOpen) setActiveTab("Analytics"); // Back lands on the Analytics tab
    const main = document.querySelector("main");
    if (main) {
      if (perfOpen && !wasPerfOpen.current) main.scrollTop = 0;
      if (!perfOpen && wasPerfOpen.current) main.scrollTop = savedAnalyticsScroll;
    }
    wasPerfOpen.current = perfOpen;
  }, [perfOpen]);

  // Each summary card's real underlying lead list — same predicates the
  // numbers below use — so clicking a card can drill into exactly what it
  // counted, same "open the respective card" pattern as the CRM Dashboard
  // and Campaigns page. Every card here now respects Date Range (not just
  // Total, like this page used to do) — same page-wide decision already
  // applied to the Dashboard/Campaigns pages, so a lead outside the
  // selected range no longer silently inflates RNR/Not Qualified/etc.
  // Calls Made — only calls made with the Call button (call_attempts), never
  // a reshuffle, reassignment or status change. Counted as different leads
  // called per day, for the agent who called, on the call's own day.
  const { liveVersion: callsLiveVersion } = useLiveRefresh("leads");
  const [callDays, setCallDays] = useState<[string, string, string][]>([]);
  useEffect(() => {
    let cancelled = false;
    apiGetDataCallingCallDays().then(rows => { if (!cancelled) setCallDays(rows); }).catch(() => { /* keep the last numbers */ });
    return () => { cancelled = true; };
  }, [callsLiveVersion]);
  const leadById = useMemo(() => new Map(leads.map(l => [l.id, l])), [leads]);
  // The Analytics tab also counts leads taken off the Data Calling list, so
  // deleting never changes its numbers: qualified leads removed from Data
  // Calling (still in Leads) and deleted ones (as they were when deleted,
  // with their saved call days — migration 066).
  const [deletedDcLeads, setDeletedDcLeads] = useState<Lead[]>([]);
  useEffect(() => {
    let cancelled = false;
    apiGetDataCallingDeletedLeads()
      .then(rows => { if (!cancelled) setDeletedDcLeads(rows.map(deletedLeadForAnalytics)); })
      .catch(() => { /* keep the last list */ });
    return () => { cancelled = true; };
  }, [callsLiveVersion]);
  // Each salesperson's own history (server migration 070): which leads they
  // were given and their own results — kept when leads are reassigned or
  // deleted, so Salesperson Performance never loses a salesperson's past.
  const [agentHistory, setAgentHistory] = useState<DataCallingAgentHistory | null>(null);
  useEffect(() => {
    let cancelled = false;
    apiGetDataCallingAgentHistory()
      .then(h => { if (!cancelled) setAgentHistory(h); })
      .catch(() => { /* keep the last history */ });
    return () => { cancelled = true; };
  }, [callsLiveVersion]);
  const analyticsLeads = useMemo(
    () => [...leads, ...mainLeads.filter(l => !!l.subSource && l.removedFromDataCalling), ...deletedDcLeads],
    [leads, mainLeads, deletedDcLeads]
  );
  const analyticsLeadById = useMemo(() => new Map(analyticsLeads.map(l => [l.id, l])), [analyticsLeads]);
  const userNameById = useMemo(() => new Map(users.map(u => [u.id, u.name])), [users]);
  /** Different leads called per day among `rows` — a lead called twice on one day counts once. */
  const countLeadDays = (rows: [string, string, string][]) => new Set(rows.map(([leadId, , day]) => `${leadId}|${day}`)).size;
  /** Different leads called among `rows` — each lead once, however many times or days. */
  const countLeads = (rows: [string, string, string][]) => new Set(rows.map(([leadId]) => leadId)).size;
  // Calls on leads this page shows, on a day that passes `dayOk`, optionally only these leads.
  // `byId`: which leads count — this list's, or the Analytics tab's (analyticsLeadById).
  const callsWhere = (dayOk: (day: string) => boolean, leadOk: (l: Lead) => boolean = () => true, byId: Map<string, Lead> = leadById) =>
    callDays.filter(([leadId, , day]) => { const l = byId.get(leadId); return !!l && leadOk(l) && dayOk(day); });
  const calledLeads = (rows: [string, string, string][], from: Lead[] = leads) => {
    const ids = new Set(rows.map(([leadId]) => leadId));
    return from.filter(l => ids.has(l.id));
  };
  const summaryCallDayOk = (day: string) => dateInRange(`${day}T12:00:00`, mapDateRangeToKey(dateRange), today, summaryCustomRange);
  const summaryCalls = useMemo(() => callsWhere(summaryCallDayOk), [callDays, leadById, dateRange, summaryCustomRange]);

  const categoryLeads: Record<string, Lead[]> = useMemo(() => ({
    "Total Leads Assigned": leads.filter(l => !!l.assignedAgent),
    // Qualified/Not Qualified is Data Calling's own Connected sub-status
    // (lib/callSubStatus.ts), not a CRM-wide status list — a
    // Connected+Unqualified lead must not also count as "qualified".
    "Qualified Leads": leads.filter(isQualifiedCall),
    "Call Back": leads.filter(l => l.callStatus === "Call Back"),
    "RNR": leads.filter(l => l.callStatus === "RNR"),
    "Not Reachable": leads.filter(l => l.callStatus === "Not Reachable"),
    "Unqualified": leads.filter(isUnqualifiedCall),
    "Not Qualified": leads.filter(isCallNotQualified)
  }), [leads]);

  const categoryLeadsInRange = useMemo(() => {
    const out: Record<string, Lead[]> = {};
    Object.entries(categoryLeads).forEach(([key, list]) => {
      out[key] = list.filter(key === "Total Leads Assigned" ? leadInSelectedRange : resultInSelectedRange);
    });
    // Leads called in the range (the call's day, not the lead's upload day).
    out["Calls Made"] = calledLeads(summaryCalls);
    return out;
  }, [categoryLeads, dateRange, summaryCustomRange, summaryCalls]);

  // Summary metrics — real, no hardcoded fallbacks.
  const summaryMetrics = useMemo(() => ({
    totalAssigned: categoryLeadsInRange["Total Leads Assigned"].length,
    callsMade: countLeadDays(summaryCalls),
    qualifiedLeads: categoryLeadsInRange["Qualified Leads"].length,
    callBack: categoryLeadsInRange["Call Back"].length,
    rnr: categoryLeadsInRange["RNR"].length,
    notReachable: categoryLeadsInRange["Not Reachable"].length,
    unqualified: categoryLeadsInRange["Unqualified"].length,
    notQualified: categoryLeadsInRange["Not Qualified"].length
  }), [categoryLeadsInRange]);

  // Analytics tab derived data — scoped by the page's shared calendar range
  // (appliedCustomRange) and, for everything except Source Performance, by
  // whichever Sub-Source is selected up top. Source Performance deliberately
  // stays unscoped by Sub-Source — it's the breakdown ACROSS every source.
  // Compared as calendar days (YYYY-MM-DD), not instants: new Date("YYYY-MM-DD")
  // is UTC midnight (05:30 IST), which used to drop 00:00–05:29 on the first day.
  const inAppliedRange = (iso: string | undefined): boolean => {
    if (!appliedCustomRange) return true;
    if (!iso) return false;
    const d = new Date(iso);
    if (isNaN(d.getTime())) return false;
    const day = toIsoDate(d);
    return day >= appliedCustomRange.start && day <= appliedCustomRange.end;
  };

  // Leads uploaded in the range (Total Leads, site visits) …
  const analyticsDateFilteredLeads = useMemo(
    () => analyticsLeads.filter(l => inAppliedRange(l.createdAtStr)),
    [analyticsLeads, appliedCustomRange]
  );
  // … and leads whose call result was set in the range (Connected, Qualified,
  // Not Qualified, RNR) — lib/dataCallingResults.ts callResultAt.
  const analyticsResultLeads = useMemo(
    () => analyticsLeads.filter(l => inAppliedRange(callResultAt(l))),
    [analyticsLeads, appliedCustomRange]
  );

  const dataCallSources = useMemo(
    () => Array.from(new Set(analyticsLeads.map(l => l.source).filter((s): s is string => !!s))).sort(),
    [analyticsLeads]
  );

  const subSourceScopedLeads = useMemo(
    () => analyticsSubSources.length === 0
      ? analyticsDateFilteredLeads
      : analyticsDateFilteredLeads.filter(l => !!l.source && analyticsSubSources.includes(l.source)),
    [analyticsDateFilteredLeads, analyticsSubSources]
  );
  const subSourceScopedResultLeads = useMemo(
    () => analyticsSubSources.length === 0
      ? analyticsResultLeads
      : analyticsResultLeads.filter(l => !!l.source && analyticsSubSources.includes(l.source)),
    [analyticsResultLeads, analyticsSubSources]
  );

  // Analytics Calls Made: Sub-Source scope + the calendar applied to the call's day.
  const analyticsCallDayOk = (day: string) => !appliedCustomRange || (day >= appliedCustomRange.start && day <= appliedCustomRange.end);
  const inAnalyticsSubSource = (l: Lead) => analyticsSubSources.length === 0 || (!!l.source && analyticsSubSources.includes(l.source));
  const analyticsCalls = useMemo(
    () => callsWhere(analyticsCallDayOk, inAnalyticsSubSource, analyticsLeadById),
    [callDays, analyticsLeadById, appliedCustomRange, analyticsSubSources]
  );

  const analyticsSummaryMetrics = useMemo(() => ({
    totalAssigned: subSourceScopedLeads.filter(l => !!l.assignedAgent).length,
    callsMade: countLeadDays(analyticsCalls),
    qualifiedLeads: subSourceScopedResultLeads.filter(isQualifiedCall).length,
    callBack: subSourceScopedResultLeads.filter(l => l.callStatus === "Call Back").length,
    rnr: subSourceScopedResultLeads.filter(l => l.callStatus === "RNR").length,
    notReachable: subSourceScopedResultLeads.filter(l => l.callStatus === "Not Reachable").length,
    unqualified: subSourceScopedResultLeads.filter(isUnqualifiedCall).length,
    notQualified: subSourceScopedResultLeads.filter(isCallNotQualified).length
  }), [subSourceScopedLeads, subSourceScopedResultLeads, analyticsCalls]);

  // Real underlying lead list behind each Analytics stat card, keyed the
  // same way as the Data Calling tab's own categoryLeadsInRange — so
  // clicking a card here drills into exactly what it counted.
  const analyticsCategoryLeads: Record<string, Lead[]> = useMemo(() => ({
    "Total Leads Assigned": subSourceScopedLeads.filter(l => !!l.assignedAgent),
    "Calls Made": calledLeads(analyticsCalls, analyticsLeads),
    "Qualified Leads": subSourceScopedResultLeads.filter(isQualifiedCall),
    "Call Back": subSourceScopedResultLeads.filter(l => l.callStatus === "Call Back"),
    "RNR": subSourceScopedResultLeads.filter(l => l.callStatus === "RNR"),
    "Not Reachable": subSourceScopedResultLeads.filter(l => l.callStatus === "Not Reachable"),
    "Unqualified": subSourceScopedResultLeads.filter(isUnqualifiedCall),
    "Not Qualified": subSourceScopedResultLeads.filter(isCallNotQualified)
  }), [subSourceScopedLeads, subSourceScopedResultLeads, analyticsCalls, analyticsLeads]);

  // Salesperson Performance's leads, one copy per salesperson who had the
  // lead (Bhavuk, Dec 2026): a lead counts for everyone it was given to, on
  // the day they were given it, and each one's results stay theirs — a
  // reassigned lead starts fresh for the new salesperson (server migration
  // 070). The current owner's copy is the lead itself; an earlier owner's
  // copy carries that owner's own last result and status.
  const { salespersonUploaded, salespersonCalled } = useMemo(() => {
    if (!agentHistory) return { salespersonUploaded: subSourceScopedLeads, salespersonCalled: subSourceScopedResultLeads };
    const resultOf = new Map(agentHistory.results.map(r => [`${r[0]}|${r[1]}`, r]));
    const copyFor = (base: Lead, agentId: string): Lead | null => {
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
        status: dbCodeToFrontendStatus(r?.[5] ?? "NEW_LEAD")
      } as Lead;
    };
    const uploaded: Lead[] = [];
    agentHistory.assignments.forEach(([leadId, agentId, assignedAt]) => {
      const base = analyticsLeadById.get(leadId);
      if (!base || !inAnalyticsSubSource(base) || !inAppliedRange(assignedAt)) return;
      const copy = copyFor(base, agentId);
      if (copy) uploaded.push(copy);
    });
    // The current owners' results, as before, plus earlier owners' own results.
    const called: Lead[] = [...subSourceScopedResultLeads];
    agentHistory.results.forEach(([leadId, agentId]) => {
      const base = analyticsLeadById.get(leadId);
      if (!base || base.assignedAgentId === agentId || !inAnalyticsSubSource(base)) return;
      const copy = copyFor(base, agentId);
      if (copy?.callStatus && inAppliedRange(callResultAt(copy))) called.push(copy);
    });
    return { salespersonUploaded: uploaded, salespersonCalled: called };
  }, [agentHistory, analyticsLeadById, userNameById, subSourceScopedLeads, subSourceScopedResultLeads, appliedCustomRange, analyticsSubSources]);

  // Manager sees only their own direct reports' rows here — never other
  // managers' teams, and never a row for themself (this table is about
  // "my team's performance", not "my own"). Admin's rows are exactly what
  // they've always been, untouched. The underlying leads are already
  // server-scoped to the Manager's own+team (see scopeForCaller in
  // leads.service.ts), so this is a belt-and-braces narrowing to just
  // direct reports, not the primary access control. See
  // project_crm_role_based_lead_scoping memory (2026-10-10).
  const myTeamMemberNames = useMemo(
    () => new Set(users.filter(u => u.managerId === currentUser?.id).map(u => u.name)),
    [users, currentUser]
  );
  // Calls Made per row from the Call button — an agent's calls stay theirs
  // after their leads are reshuffled to someone else.
  const withCallsMade = (rows: AnalyticsPerformanceRow[], keyOf: (call: [string, string, string]) => string | undefined) => {
    const byKey = new Map<string, [string, string, string][]>();
    analyticsCalls.forEach(c => {
      const key = keyOf(c);
      if (!key) return;
      if (!byKey.has(key)) byKey.set(key, []);
      byKey.get(key)!.push(c);
    });
    const withBoth = (row: AnalyticsPerformanceRow, calls: [string, string, string][]) =>
      setRowCallsMade(row, countLeadDays(calls), countLeads(calls));
    const out = rows.map(r => withBoth(r, byKey.get(r.name) ?? []));
    byKey.forEach((calls, name) => {
      if (!out.some(r => r.name === name)) {
        out.push(withBoth({ name, totalLeads: 0, callsMade: 0, connected: 0, qualifiedLeads: 0, unqualifiedLeads: 0, rnr: 0, siteVisits: 0, qualificationRate: "0.0%" }, calls));
      }
    });
    return out;
  };
  const salespersonRows = useMemo(() => {
    const rows = withCallsMade(
      computeAnalyticsPerformanceRows(salespersonUploaded, salespersonCalled, l => l.assignedAgent),
      ([, agentId]) => userNameById.get(agentId)
    );
    return isAdmin ? rows : rows.filter(r => myTeamMemberNames.has(r.name));
  }, [salespersonUploaded, salespersonCalled, isAdmin, myTeamMemberNames, analyticsCalls, userNameById]);
  const filteredSalespersonRows = useMemo(() => {
    const q = salespersonSearch.trim().toLowerCase();
    return q ? salespersonRows.filter(r => r.name.toLowerCase().includes(q)) : salespersonRows;
  }, [salespersonRows, salespersonSearch]);

  const sourceRows = useMemo(
    () => withCallsMade(
      computeAnalyticsPerformanceRows(analyticsDateFilteredLeads, analyticsResultLeads, l => l.source),
      ([leadId]) => analyticsLeadById.get(leadId)?.source
    ),
    [analyticsDateFilteredLeads, analyticsResultLeads, analyticsCalls, analyticsLeadById]
  );
  // The leads behind a Salesperson / Source Performance number — the same
  // lists and rules those numbers are counted from (computeAnalyticsPerformanceRows
  // + withCallsMade), so each list matches its number.
  const perfRowLeads = (by: PerfDetail["by"], name: string, metric: PerfMetric): Lead[] => {
    const inRow = (l: Lead) => (by === "salesperson" ? l.assignedAgent === name : l.source === name);
    const uploaded = (by === "salesperson" ? salespersonUploaded : analyticsDateFilteredLeads).filter(inRow);
    const called = (by === "salesperson" ? salespersonCalled : analyticsResultLeads).filter(inRow);
    switch (metric) {
      case "total": return uploaded;
      case "siteVisits": return uploaded.filter(l => l.status === "Site Visit Scheduled" || l.status === "Site Visit Done");
      case "connected": return called.filter(l => l.callStatus === "Connected");
      case "qualified": return called.filter(isQualifiedCall);
      case "rnr": return called.filter(l => l.callStatus === "RNR");
      case "unqualified": return called.filter(isCallNotQualified);
      case "calls": return calledLeads(
        analyticsCalls.filter(([leadId, agentId]) => (by === "salesperson" ? userNameById.get(agentId) : analyticsLeadById.get(leadId)?.source) === name),
        analyticsLeads
      );
    }
  };
  /** A Performance-table number that opens its leads (0 stays plain). */
  const perfNum = (value: number | undefined, by: PerfDetail["by"], name: string, metric: PerfMetric, label: string) =>
    value ? (
      <button type="button" onClick={() => openPerfDetail(by, name, metric, label)} className="text-[#0B1E6E] hover:underline">
        {value.toLocaleString()}
      </button>
    ) : (value ?? 0).toLocaleString();

  const filteredSourceRows = useMemo(() => {
    const q = sourceSearch.trim().toLowerCase();
    return q ? sourceRows.filter(r => r.name.toLowerCase().includes(q)) : sourceRows;
  }, [sourceRows, sourceSearch]);

  // Salesperson/Source Performance pagination — back to page 1 whenever the
  // table's own search or the page-wide scope (date range, Sub-Source) changes.
  const salespersonPagination = usePagination(
    filteredSalespersonRows,
    10,
    JSON.stringify([salespersonSearch, analyticsSubSources, appliedCustomRange])
  );
  const sourcePagination = usePagination(
    filteredSourceRows,
    10,
    JSON.stringify([sourceSearch, appliedCustomRange])
  );

  // Performance Line Graph — one point per real calendar day, either the
  // last 7 days (default) or the applied custom range (capped at 31 points
  // so a huge range doesn't render an unreadable chart).
  const chartDays = useMemo(() => {
    const end = appliedCustomRange ? new Date(appliedCustomRange.end) : new Date();
    const start = appliedCustomRange
      ? new Date(appliedCustomRange.start)
      : new Date(end.getFullYear(), end.getMonth(), end.getDate() - 6);
    const days: Date[] = [];
    const cursor = new Date(start.getFullYear(), start.getMonth(), start.getDate());
    const last = new Date(end.getFullYear(), end.getMonth(), end.getDate());
    while (cursor <= last && days.length < 31) {
      days.push(new Date(cursor));
      cursor.setDate(cursor.getDate() + 1);
    }
    return days;
  }, [appliedCustomRange]);

  const chartData = useMemo(() => {
    return chartDays.map(day => {
      const dayStr = day.toDateString();
      // Calls Made: different leads called with the Call button that day.
      const value = analyticsChartMetric === "Calls Made"
        ? countLeadDays(callsWhere(d => d === toIsoDate(day), inAnalyticsSubSource, analyticsLeadById))
        : analyticsChartMetric === "Total Leads"
          // Total Leads: the upload day. Call results: the day the result was set.
          ? subSourceScopedLeads.filter(l => l.createdAtStr && new Date(l.createdAtStr).toDateString() === dayStr).length
          : subSourceScopedResultLeads.filter(l => {
            const at = callResultAt(l);
            return !!at && new Date(at).toDateString() === dayStr && analyticsLeadMatchesMetric(l, analyticsChartMetric);
          }).length;
      return {
        label: day.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" }),
        value
      };
    });
  }, [chartDays, subSourceScopedLeads, subSourceScopedResultLeads, analyticsChartMetric, callDays, analyticsLeadById, analyticsSubSources]);

  const chartAverage = chartData.length > 0
    ? chartData.reduce((sum, d) => sum + d.value, 0) / chartData.length
    : 0;

  // Stat-card drill-down — clicking a card shows the real leads it counted,
  // same scroll-spy + synced-pagination pattern as the Campaigns page's
  // drill-down: rows render continuously in a capped-height scroll
  // container, scrolling past a page boundary advances drillPage, and the
  // pagination arrows scroll that page's first row back to the top.
  const [selectedCategory, setSelectedCategory] = useState<string | null>(null);
  const [drillSearchQuery, setDrillSearchQuery] = useState("");
  const [drillCallResults, setDrillCallResults] = useState<string[]>([]);
  const [drillPage, setDrillPage] = useState(1);
  const [drillRowsPerPage, setDrillRowsPerPage] = useState(8);
  const drillScrollRef = useRef<HTMLDivElement>(null);
  const drillPageRowRefs = useRef<(HTMLTableRowElement | null)[]>([]);
  const drillProgrammaticScroll = useRef(false);

  // Scrolls with the shared page <main> now (one scroll plane per screen —
  // see APP_UIUX_AUDIT.md), not this table's own boxed container. See
  // PendingLeadsTable.tsx's identical conversion for the full rationale.
  useEffect(() => {
    const main = drillScrollRef.current?.closest("main");
    if (!main) return;
    const handleScroll = () => {
      if (drillProgrammaticScroll.current) return;
      const mainTop = main.getBoundingClientRect().top;
      let current = 1;
      for (let i = 0; i < drillPageRowRefs.current.length; i++) {
        const row = drillPageRowRefs.current[i];
        if (row && row.getBoundingClientRect().top - mainTop <= 4) {
          current = i + 1;
        }
      }
      setDrillPage(prev => (prev !== current ? current : prev));
    };
    main.addEventListener("scroll", handleScroll, { passive: true });
    return () => main.removeEventListener("scroll", handleScroll);
  }, []);

  const goToDrillPage = (page: number, totalPages: number) => {
    const clamped = Math.max(1, Math.min(totalPages, page));
    setDrillPage(clamped);
    const row = drillPageRowRefs.current[clamped - 1];
    const main = drillScrollRef.current?.closest("main");
    if (!row || !main) return;
    drillProgrammaticScroll.current = true;
    const top = clamped === 1 ? 0 : main.scrollTop + row.getBoundingClientRect().top - main.getBoundingClientRect().top;
    main.scrollTo({ top });
    requestAnimationFrame(() => {
      requestAnimationFrame(() => { drillProgrammaticScroll.current = false; });
    });
  };

  const toggleCategory = (label: string) => {
    setSelectedCategory(prev => (prev === label ? null : label));
    setDrillSearchQuery("");
    setDrillCallResults([]);
    setDrillPage(1);
  };

  // Table filters
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");

  // "Status" here means Call Status (migration 030) — Data Calling's own
  // independent field, "—" covers a lead that hasn't been called yet.
  const CALL_STATUS_NONE = "—";
  const [statusFilters, setStatusFilters] = useState<string[]>([]);
  const statusOptions = useMemo(() => Array.from(new Set(leads.map(l => l.callStatus || CALL_STATUS_NONE))).sort(), [leads]);

  // Qualification Status filter — fully derived from Call Status (see
  // callStatusMapping.ts), not an independently stored field. "—" covers
  // every lead whose call status doesn't resolve to Qualified/Unqualified.
  const [subStatusFilters, setSubStatusFilters] = useState<string[]>([]);
  const SUB_STATUS_NONE = "—";
  const qualificationStatusOf = (l: Lead): string =>
    anySubStatusOf(l) ?? SUB_STATUS_NONE;
  const subStatusOptions = useMemo(
    () => Array.from(new Set(leads.map(qualificationStatusOf))).sort(),
    [leads]
  );

  const [assignedFilters, setAssignedFilters] = useState<string[]>([]);
  // Managers: only themselves and their direct reports — for both the
  // Assigned To filter and the per-row reassign picker that share this list
  const isTeamManager = currentUser?.role_type === "Manager" && currentUser?.role !== "ADMIN";
  // (the team roster itself, so it isn't empty before anyone has leads).
  const assignedOptions = useMemo(() => {
    if (isTeamManager && currentUser) {
      const team = users.filter(u => u.managerId === currentUser.id && u.status !== "INACTIVE").map(u => u.name);
      return Array.from(new Set([currentUser.name, ...team])).sort();
    }
    return Array.from(new Set(leads.map(l => l.assignedAgent).filter(Boolean))).sort();
  }, [leads, isTeamManager, currentUser, users]);
  // Per-row reassign picker: a manager can also hand a lead to any other
  // manager (they look after different locations) — the filter above stays team-only.
  const reassignOptions = useMemo(
    () => isTeamManager && currentUser
      ? Array.from(new Set([...assignedOptions, ...otherManagers(users, currentUser.id).map(u => u.name)])).sort()
      : assignedOptions,
    [assignedOptions, isTeamManager, currentUser, users]
  );

  // Data Call Source filter — bulk upload's per-batch sub-source (e.g.
  // "Kashmiri Data") when set, else the ingestion source (Meta, Google Ads
  // Sheet, Bulk Upload, etc.). This is what lets an admin pull up one bulk
  // upload batch to filter → select all → Assign/Reshuffle as a group.
  const [dataCallSourceFilters, setDataCallSourceFilters] = useState<string[]>([]);
  // Property column-header filter.
  const [propertyFilters, setPropertyFilters] = useState<string[]>([]);
  // "Not set" picks leads with no property linked yet.
  const PROPERTY_NOT_SET = "Not set";
  const propertyFilterOptions = useMemo(() => {
    const names = Array.from(new Set(leads.map(dcPropertyOf).filter(Boolean) as string[])).sort();
    return leads.some(l => !dcPropertyOf(l)) ? [PROPERTY_NOT_SET, ...names] : names;
  }, [leads]);
  const dataCallSourceOptions = useMemo(
    () => Array.from(new Set(leads.map(l => l.subSource || l.source).filter(Boolean) as string[])).sort(),
    [leads]
  );

  const [isFilterOpen, setIsFilterOpen] = useState(false);
  // Manager/Member actually work this table by calling/WhatsApping leads
  // straight from the row, so the Actions column (added 2026-10-10) starts
  // visible for them instead of buried behind the Filter panel. Admin's
  // default is untouched — same as every other column here. See
  // project_crm_role_based_lead_scoping memory.
  // Phones / the app: Lead Name, Status, Actions, Notes only (Actions moves
  // before Notes there); the Filter panel turns the rest back on.
  const [phoneLayout] = useState(isPhoneLayout);
  // Admin's checkbox / row-menu columns are laptop-only; the phone table
  // matches the 4-column design.
  const showAdminCols = isAdmin && !phoneLayout;
  // Columns a role never gets — not offered in the Filter panel and never
  // shown. Managers keep Data Call Source, but only as the source icon
  // (see the header/cell below); agents don't get it at all.
  const hiddenColumnsForRole: DataCallingColumnKey[] = isAdmin
    ? []
    : [
        "cpl", "usageCount", "qualifiedLeads", "unqualifiedLeads", "uploadedBy", "qualifiedPercent",
        ...(isMember ? (["dataCallSource"] as DataCallingColumnKey[]) : [])
      ];
  const [visibleColumns, setVisibleColumns] = useState<Record<DataCallingColumnKey, boolean>>(() => {
    const withoutHidden = (cols: Record<DataCallingColumnKey, boolean>) => {
      const next = { ...cols };
      hiddenColumnsForRole.forEach(k => { next[k] = false; });
      return next;
    };
    if (phoneLayout) {
      const none = Object.fromEntries(DATA_CALLING_COLUMNS.map(c => [c.key, false])) as Record<DataCallingColumnKey, boolean>;
      return { ...none, actions: true, notes: true };
    }
    return isAdmin
      ? { ...DATA_CALLING_DEFAULT_VISIBLE_COLUMNS, actions: true }
      : isMember
        ? withoutHidden({ ...DATA_CALLING_DEFAULT_VISIBLE_COLUMNS, actions: true, property: false })
        : withoutHidden({ ...DATA_CALLING_DEFAULT_VISIBLE_COLUMNS, actions: true });
  });
  const pickableColumns = DATA_CALLING_COLUMNS.filter(c => !hiddenColumnsForRole.includes(c.key));
  const toggleColumn = (key: DataCallingColumnKey) => setVisibleColumns(prev => ({ ...prev, [key]: !prev[key] }));
  const toggleSelectAllColumns = () => {
    const allOn = pickableColumns.every(c => visibleColumns[c.key]);
    const next: Record<DataCallingColumnKey, boolean> = { ...visibleColumns };
    pickableColumns.forEach(c => { next[c.key] = !allOn; });
    setVisibleColumns(next);
  };

  // Column order — draggable from both the Filter panel's column list and
  // the live table's own headers, same taskezy_-prefixed localStorage
  // convention and array+filter+sort+map approach already shipped for the
  // Leads page table (LeadDashboard.tsx). Lead Name and Status (and, on
  // phone, the early Action column) stay fixed first; only the togglable
  // DATA_CALLING_COLUMNS set below is reorderable.
  const COLUMN_ORDER_STORAGE_KEY = "taskezy_data_calling_column_order";
  const [columnOrder, setColumnOrderState] = useState<DataCallingColumnKey[]>(() => DATA_CALLING_DEFAULT_COLUMN_ORDER);
  useEffect(() => {
    try {
      const stored = window.localStorage.getItem(COLUMN_ORDER_STORAGE_KEY);
      if (!stored) return;
      const parsed: unknown = JSON.parse(stored);
      if (!Array.isArray(parsed)) return;
      const validKeys = new Set(DATA_CALLING_COLUMNS.map(c => c.key));
      const kept = parsed.filter((k): k is DataCallingColumnKey => validKeys.has(k as DataCallingColumnKey));
      // A column shipped after the user last saved an order is appended at
      // the end, so it doesn't silently vanish from the table.
      const missing = DATA_CALLING_DEFAULT_COLUMN_ORDER.filter(k => !kept.includes(k));
      setColumnOrderState([...kept, ...missing]);
    } catch {
      // Corrupt/inaccessible storage — fall back to the default order.
    }
  }, []);
  const persistColumnOrder = (next: DataCallingColumnKey[]) => {
    setColumnOrderState(next);
    try {
      window.localStorage.setItem(COLUMN_ORDER_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Storage full/unavailable — the new order still works for this session.
    }
  };
  const [draggedColumnKey, setDraggedColumnKey] = useState<DataCallingColumnKey | null>(null);
  const handleColumnDragStart = (key: DataCallingColumnKey) => (e: React.DragEvent) => {
    setDraggedColumnKey(key);
    e.dataTransfer.effectAllowed = "move";
  };
  const handleColumnDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = "move";
  };
  const handleColumnDrop = (targetKey: DataCallingColumnKey) => (e: React.DragEvent) => {
    e.preventDefault();
    if (!draggedColumnKey || draggedColumnKey === targetKey) return;
    const order = [...columnOrder];
    const from = order.indexOf(draggedColumnKey);
    const to = order.indexOf(targetKey);
    if (from === -1 || to === -1) return;
    order.splice(from, 1);
    order.splice(to, 0, draggedColumnKey);
    persistColumnOrder(order);
    setDraggedColumnKey(null);
  };
  const handleColumnDragEnd = () => setDraggedColumnKey(null);
  // Only this small handle (not the whole <th>/button) is draggable — some
  // headers hold a SearchableMultiSelect filter that must stay clickable.
  const ColumnDragHandle = ({ columnKey }: { columnKey: DataCallingColumnKey }) => (
    <span
      draggable
      onDragStart={handleColumnDragStart(columnKey)}
      onDragEnd={handleColumnDragEnd}
      onClick={(e) => e.stopPropagation()}
      title="Drag to reorder"
      className="shrink-0 cursor-grab active:cursor-grabbing text-slate-300 hover:text-slate-500"
    >
      <GripVertical className="h-3 w-3" />
    </span>
  );
  // "actions" renders in its own fixed early slot on phone (right after
  // Status, unchanged) rather than in this reorderable block — excluded
  // here only for that layout, matching the existing phoneLayout split.
  const visibleColumnList = DATA_CALLING_COLUMNS
    .filter(c => !hiddenColumnsForRole.includes(c.key) && visibleColumns[c.key] && (c.key !== "actions" || !phoneLayout))
    .sort((a, b) => columnOrder.indexOf(a.key) - columnOrder.indexOf(b.key));

  const [rowsPerPage, setRowsPerPage] = useState(100);
  const [currentPage, setCurrentPage] = useState(1);

  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const toggleSelectRow = (id: string) => setSelectedIds(prev => {
    const next = new Set(prev);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });

  // ---- Admin delete (single from the row's trash icon, bulk from the
  // toolbar) — same archive-then-delete endpoints as the Leads page ----
  const [deleteTarget, setDeleteTarget] = useState<{ ids: string[]; name?: string; isAll?: boolean } | null>(null);
  const [deleteSubmitting, setDeleteSubmitting] = useState(false);
  const [deleteError, setDeleteError] = useState("");
  const closeDeleteDialog = () => { if (!deleteSubmitting) { setDeleteTarget(null); setDeleteError(""); } };
  const confirmDelete = async () => {
    if (!deleteTarget || deleteSubmitting) return;
    setDeleteSubmitting(true);
    setDeleteError("");
    const ids = deleteTarget.ids;
    try {
      // A lead that's also in Leads (qualified) is only removed from Data
      // Calling here — it stays in Leads (the server decides, migration 065).
      let removedIds = ids;
      let keptInLeads: string[] = [];
      if (ids.length === 1) {
        const res = await apiDeleteLead(ids[0], { fromDataCalling: true });
        const name = deleteTarget.name ? `: ${deleteTarget.name}` : "";
        if (res.removedFromDataCalling) {
          keptInLeads = ids;
          toast(`Removed from Data Calling${name}. It's still in Leads.`, "success");
        } else {
          toast(`Deleted lead${name}.`, "success");
        }
      } else {
        const res = await apiBulkDeleteLeads(ids, { fromDataCalling: true });
        keptInLeads = res.removedFromDataCalling ?? [];
        removedIds = ids.filter(id => !res.blocked.some(b => b.id === id));
        const parts = [`Deleted ${res.deleted} lead${res.deleted === 1 ? "" : "s"}.`];
        if (keptInLeads.length > 0) parts.push(`${keptInLeads.length} removed from Data Calling only (still in Leads).`);
        if (res.blocked.length > 0) parts.push(`${res.blocked.length} skipped because they have invoices.`);
        toast(parts.join(" "), res.blocked.length > 0 ? "warning" : "success");
      }
      const kept = new Set(keptInLeads);
      removeLeadsLocally(removedIds.filter(id => !kept.has(id)));
      removeFromDataCallingLocally(keptInLeads);
      setSelectedIds(prev => {
        const next = new Set(prev);
        removedIds.forEach(id => next.delete(id));
        return next;
      });
      if (selectedLead && removedIds.includes(selectedLead.id)) setSelectedLead(null);
      setDeleteTarget(null);
    } catch (err) {
      setDeleteError(err instanceof Error ? err.message : "Could not delete the lead(s). Please try again.");
    } finally {
      setDeleteSubmitting(false);
    }
  };

  // Bulk "Assign" toolbar button — only surfaces once the selection actually
  // contains an unassigned lead (per product decision: it's for handing out
  // fresh/unassigned leads, not for reassigning already-worked ones).
  // "Reshuffle" is the mirror image — only surfaces once the selection
  // contains a lead that's already assigned to someone, for handing an
  // already-worked lead to a different agent.
  const selectedUnassignedIds = useMemo(
    () => leads.filter(l => selectedIds.has(l.id) && isUnassignedLead(l)).map(l => l.id),
    [leads, selectedIds]
  );
  const selectedAssignedIds = useMemo(
    () => leads.filter(l => selectedIds.has(l.id) && !isUnassignedLead(l)).map(l => l.id),
    [leads, selectedIds]
  );

  // Assign/Reshuffle share one modal. `assignFlowMode` picks which of the
  // two button clicks opened it, which in turn picks the target lead set,
  // the modal's copy, and whether confirming also clears "Unassigned"
  // status. Data Calling never picks agents by property: any agent can be
  // chosen directly. A Data Calling property is set separately (Set
  // Property below), and never changes who has the lead.
  const [assignFlowMode, setAssignFlowMode] = useState<"assign" | "reshuffle" | null>(null);
  const flowTargetIds = assignFlowMode === "reshuffle" ? selectedAssignedIds : selectedUnassignedIds;
  const [assignSelectedAssigneeIds, setAssignSelectedAssigneeIds] = useState<string[]>([]);

  // Admin's Reshuffle needs no note. Same as the Leads page.
  const adminReshuffle = isAdmin && assignFlowMode === "reshuffle";
  const eligibleAssignees = useMemo(() => users.filter(isLeadAssignableUser), [users]);
  const [assignNote, setAssignNote] = useState("");
  const canConfirmAssign = assignSelectedAssigneeIds.length > 0 && (adminReshuffle || assignNote.trim().length > 0);
  const [assignSubmitting, setAssignSubmitting] = useState(false);
  const [assignError, setAssignError] = useState("");

  const openAssignFlow = (mode: "assign" | "reshuffle") => {
    setAssignSelectedAssigneeIds([]);
    setAssignNote("");
    setAssignError("");
    setAssignFlowMode(mode);
  };
  const closeAssignFlow = () => { if (!assignSubmitting) setAssignFlowMode(null); };

  // Set Property: tags the selected leads with one Data Calling property
  // (or clears it). Admins and the Super Admin only; the server enforces it too.
  const canSetDataCallingProperty = isAdmin;
  const [setPropertyOpen, setSetPropertyOpen] = useState(false);
  const [setPropertyId, setSetPropertyId] = useState("");
  const [setPropertySubmitting, setSetPropertySubmitting] = useState(false);
  const [setPropertyError, setSetPropertyError] = useState("");
  const openSetProperty = () => { setSetPropertyId(""); setSetPropertyError(""); setSetPropertyOpen(true); };
  const confirmSetProperty = async () => {
    if (setPropertySubmitting) return;
    const targetIds = Array.from(selectedIds);
    const propertyId = setPropertyId === PROPERTY_NOT_SET ? null : setPropertyId;
    setSetPropertySubmitting(true);
    setSetPropertyError("");
    try {
      const r = await apiBulkSetLeadProperty(targetIds, propertyId, undefined, "DATA_CALLING");
      if (r.failed.length > 0) {
        setSetPropertyError(`${r.updated > 0 ? `Property set on ${r.updated} lead${r.updated === 1 ? "" : "s"}, but ` : ""}${r.failed.length} could not be changed: ${r.failed[0].reason}`);
        return;
      }
      setSelectedIds(new Set());
      setSetPropertyOpen(false);
      const propertyName = dataCallingProperties.find(p => p.id === propertyId)?.name;
      toast(
        (propertyName ? `Property set to ${propertyName} on ` : "Property removed from ") +
          `${r.updated} lead${r.updated === 1 ? "" : "s"}` + (r.skipped > 0 ? ` (${r.skipped} already had it)` : "") + ".",
        "success"
      );
    } catch (err) {
      setSetPropertyError(err instanceof Error ? err.message : "Could not set the property. Please try again.");
    } finally {
      setSetPropertySubmitting(false);
    }
  };
  // Queued server-side (POST /leads/bulk-reassign — see jobs/queue.ts's
  // bulk-reassign-leads worker) instead of firing one reassignLead call per
  // selected lead from here: that used to be an unawaited fire-and-forget
  // forEach, so a large selection meant hundreds of concurrent requests
  // with no single place to see how many actually went through. The
  // UNASSIGNED->NEW_LEAD promotion for the Assign flow now happens
  // server-side too (leads.service.ts's bulkReassignLeads), so it's no
  // longer a second call from here. Every moved lead still broadcasts
  // leads-changed same as before, so AppContext's existing per-lead
  // refetch listener picks up the change without an explicit refetch here.
  const confirmBulkAssign = async () => {
    if (!canConfirmAssign || !assignFlowMode || assignSubmitting) return;
    // Several assignees: leads are dealt out evenly, one bulk-reassign job each.
    const agentIds = assignSelectedAssigneeIds;
    const agentName = agentIds.length === 1 ? users.find(u => u.id === agentIds[0])?.name || "" : `${agentIds.length} members`;
    // Admin's Reshuffle sends no note: the lead's own note stays, history just says "Reassigned to <agent>".
    const note = adminReshuffle ? undefined : assignNote.trim();
    const targetIds = flowTargetIds;
    const mode = assignFlowMode;

    setAssignSubmitting(true);
    setAssignError("");
    try {
      const shares = splitEvenly(targetIds, agentIds.length);
      const result = { moved: 0, skipped: 0, failed: [] as { reason: string }[] };
      for (let i = 0; i < agentIds.length; i++) {
        if (shares[i].length === 0) continue;
        const r = await apiBulkReassignLeads(shares[i], agentIds[i], note);
        result.moved += r.moved;
        result.skipped += r.skipped;
        result.failed.push(...r.failed);
      }
      setSelectedIds(prev => {
        const next = new Set(prev);
        targetIds.forEach(id => next.delete(id));
        return next;
      });
      setAssignFlowMode(null);
      toast(
        `${mode === "reshuffle" ? "Reshuffled" : "Assigned"} ${result.moved} lead${result.moved === 1 ? "" : "s"} to ${agentName}` +
          (result.skipped > 0 ? ` (${result.skipped} already with ${agentIds.length === 1 ? agentName : "the same member"}, skipped)` : "") +
          (result.failed.length > 0 ? ` — ${result.failed.length} could not be moved.` : ""),
        result.failed.length > 0 ? "error" : "success"
      );
    } catch (err) {
      setAssignError(err instanceof Error ? err.message : "Could not complete this action. Please try again.");
    } finally {
      setAssignSubmitting(false);
    }
  };

  // Individual lead view — same LeadDetailDrawer the main admin dashboard
  // uses, opened by clicking a lead's name, but scoped to Data Calling's
  // own Call Status model (see callStatusOptions/restrictedCallStatuses below).
  const [selectedLead, setSelectedLead] = useState<Lead | null>(null);

  // Every Call Status change opens the shared "Update Call Status" popup
  // (components/crm/useCallStatusUpdate.tsx) instead of committing straight
  // from the row.
  const { openCallStatusChange, callStatusModal } = useCallStatusUpdate();

  const copyToClipboard = (text: string) => {
    if (text) navigator.clipboard?.writeText(text).catch(() => {});
  };

  // Changing "Assigned To" in a row asks for the required note first.
  const reassignWithNote = async (l: Lead, agentName: string) => {
    if (!agentName || agentName === l.assignedAgent) return;
    const note = await promptDialog({
      title: `Reassign to ${agentName}`,
      message: l.name,
      label: "Note (required)",
      placeholder: "Note for the new agent — e.g. Prefers WhatsApp, call after 6 pm",
      confirmLabel: "Reassign",
      multiline: true,
      validate: (v) => (!v ? "Please write a note." : null)
    });
    if (note === null) return;
    try {
      await reassignLead(l.id, agentName, note);
      toast(`${l.name} reassigned to ${agentName}.`, "success");
    } catch (err) {
      toast(err instanceof Error ? err.message : "Could not reassign this lead. Please try again.", "error");
    }
  };

  // Date column sort (DateSortButton); undefined = the normal order.
  const [dateSortDir, setDateSortDir] = useState<SortDir | undefined>(undefined);
  const filteredLeads = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return sortByDate(leads.filter(l => {
      const matchesSearch = !q || l.name.toLowerCase().includes(q);
      const matchesStatus = statusFilters.length === 0 || statusFilters.includes(l.callStatus || CALL_STATUS_NONE);
      const matchesAssigned = assignedFilters.length === 0 || assignedFilters.includes(l.assignedAgent);
      const matchesDataCallSource = dataCallSourceFilters.length === 0 || dataCallSourceFilters.includes(l.subSource || l.source || "");
      const matchesProperty = propertyFilters.length === 0 || propertyFilters.includes(dcPropertyOf(l) || PROPERTY_NOT_SET);
      const matchesSubStatus = subStatusFilters.length === 0 || subStatusFilters.includes(qualificationStatusOf(l));
      const matchesDate = appliedCustomRange
        ? (() => {
            if (!l.createdAtStr) return false;
            const d = new Date(l.createdAtStr);
            if (isNaN(d.getTime())) return false;
            const start = new Date(appliedCustomRange.start);
            const end = new Date(appliedCustomRange.end);
            end.setHours(23, 59, 59, 999);
            return d >= start && d <= end;
          })()
        : true;
      // Also follows the Date Range card above (same range as the stat cards).
      return matchesSearch && matchesStatus && matchesAssigned && matchesDataCallSource && matchesProperty && matchesSubStatus && matchesDate && leadInSelectedRange(l);
    }), dateSortDir, l => l.createdAtStr);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [leads, searchQuery, statusFilters, assignedFilters, dataCallSourceFilters, propertyFilters, subStatusFilters, appliedCustomRange, dateRange, summaryCustomRange, dateSortDir]);

  const totalPages = Math.max(1, Math.ceil(filteredLeads.length / rowsPerPage));
  const currentPageClamped = Math.min(currentPage, totalPages);
  const paginatedLeads = filteredLeads.slice((currentPageClamped - 1) * rowsPerPage, currentPageClamped * rowsPerPage);
  // The table scrolls inside its own box; a new page (or page size) starts
  // at its first row instead of wherever the previous page was scrolled to.
  const tableScrollRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    tableScrollRef.current?.scrollTo({ top: 0 });
  }, [currentPageClamped, rowsPerPage]);


  // WhatsApp / Call buttons — rendered right after Status on phones, at the
  // end of the row elsewhere.
  // WhatsApp / Call (and Delete for admins) behind one "⋯" — right after
  // Status on phones, at the end of the row elsewhere.
  const renderActionsCell = (l: Lead) => (
    <td className="px-4 py-3.5">
      <LeadRowActionsMenu
        onWhatsApp={() => handleWhatsApp(l)}
        onCall={() => handleCall(l)}
        callAllowed={callAllowed}
        onDelete={isAdmin ? () => { setDeleteError(""); setDeleteTarget({ ids: [l.id], name: l.name }); } : undefined}
      />
    </td>
  );

  const allOnPageSelected = paginatedLeads.length > 0 && paginatedLeads.every(l => selectedIds.has(l.id));
  const toggleSelectAllOnPage = () => setSelectedIds(prev => {
    const next = new Set(prev);
    if (allOnPageSelected) paginatedLeads.forEach(l => next.delete(l.id));
    else paginatedLeads.forEach(l => next.add(l.id));
    return next;
  });

  // +1 for admins' checkbox and +1 for their trash-icon column. Sub-status
  // moved from an always-rendered fixed column to a toggleable one (Task A,
  // 2026-10-10), so the fixed base dropped by 1 — it's now counted via the
  // DATA_CALLING_COLUMNS filter below instead.
  // Always-shown: Lead Name and Status (+ Admin's checkbox and row-menu columns).
  const visibleColCount = (showAdminCols ? 3 : 2) + DATA_CALLING_COLUMNS.filter(c => visibleColumns[c.key]).length;

  // The analytics lead list — under the cards (a card's leads), or as a
  // Performance-table number's own page.
  const renderAnalyticsLeadList = (drillTitle: string, allLeads: Lead[], onClose: () => void) => {
        const q = analyticsDrillSearchQuery.trim().toLowerCase();
        const callResultOptions = callResultOptionsOf(allLeads);
        const shownLeads = allLeads.filter(l =>
          (!q || l.name.toLowerCase().includes(q) || l.phone.includes(q) || (l.assignedAgent || "").toLowerCase().includes(q)) &&
          (analyticsDrillCallResults.length === 0 || analyticsDrillCallResults.includes(callResultLabel(l)))
        );
        const shownCount = shownLeads.length;
        const totalPages = Math.max(1, Math.ceil(shownCount / analyticsDrillRowsPerPage));
        const currentPage = Math.min(analyticsDrillPage, totalPages);

        return (
          <div className="bg-white border border-slate-200/80 rounded-2xl shadow-sm overflow-clip animate-fade-in">
            <div className="mobile-sticky-head flex items-center justify-between px-5 py-3.5 border-b border-slate-200/80 gap-3">
              <h3 className="ui-section-title whitespace-nowrap">
                {drillTitle}
                <span className="text-slate-400 font-medium ml-1.5">({shownCount})</span>
              </h3>
              <div className="flex items-center gap-3 flex-1 justify-end">
                <div className="relative w-full max-w-[220px]">
                  <Search className="h-3.5 w-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                  <input
                    value={analyticsDrillSearchQuery}
                    onChange={(e) => { setAnalyticsDrillSearchQuery(e.target.value); setAnalyticsDrillPage(1); }}
                    placeholder="Search name, phone, agent..."
                    className="w-full bg-slate-50 border border-slate-200 rounded-lg pl-8 pr-2.5 py-1.5 text-xs focus:outline-none focus:border-[#0B1E6E]"
                  />
                </div>
                <button type="button" onClick={onClose} className="text-slate-400 hover:text-slate-700 shrink-0">
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>
            <div ref={analyticsDrillScrollRef} className="overflow-x-auto">
              <table className="table-fixed w-full text-left border-collapse min-w-[600px]">
                <colgroup>
                  <col />
                  <col />
                  <col />
                  <col />
                </colgroup>
                <thead className="sticky top-0 bg-white">
                  <tr className="border-b border-slate-100 text-left text-xs font-bold text-slate-800 whitespace-nowrap">
                    <th className="px-4 py-3 whitespace-nowrap">Name</th>
                    <th className="px-4 py-3 whitespace-nowrap">Phone</th>
                    <th className="px-4 py-3 whitespace-nowrap">
                      <StatusHeaderFilter
                        label="Call Result"
                        options={callResultOptions}
                        selected={analyticsDrillCallResults}
                        onChange={(v) => { setAnalyticsDrillCallResults(v); setAnalyticsDrillPage(1); }}
                        renderBadge={(v) => <span className="text-xs text-slate-700">{v}</span>}
                      />
                    </th>
                    <th className="px-4 py-3 whitespace-nowrap">Assigned To</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-[12px] text-slate-700">
                  {isDataLoading && shownLeads.length === 0 ? (
                    <TableRowsSkeleton rows={6} columns={4} />
                  ) : shownLeads.length === 0 ? (
                    <tr>
                      <td colSpan={4} className="px-4 py-6 text-center text-slate-400 italic">
                        No leads found for this category.
                      </td>
                    </tr>
                  ) : (
                    (analyticsDrillPageRowRefs.current = [], shownLeads.map((l, idx) => (
                      <tr
                        key={l.id}
                        ref={idx % analyticsDrillRowsPerPage === 0 ? (el) => { analyticsDrillPageRowRefs.current[Math.floor(idx / analyticsDrillRowsPerPage)] = el; } : undefined}
                        onClick={(e) => {
                          const target = e.target as HTMLElement;
                          if (!e.currentTarget.contains(target)) return;
                          if (target.closest("button, a, input, select, textarea, label, [role='button'], [role='combobox'], [role='listbox']")) return;
                          if (window.getSelection()?.toString()) return;
                          if (l.deletedFromDataCalling) return; // deleted — nothing to open
                          setSelectedLead(l);
                        }}
                        className={l.deletedFromDataCalling ? "" : "cursor-pointer hover:bg-slate-50/50 transition-colors"}
                      >
                        <td className="px-4 py-2.5 font-semibold text-slate-900 [overflow-wrap:anywhere]">
                          {l.name}
                          {l.deletedFromDataCalling && <span className="ml-1.5 text-[10px] font-medium text-slate-400">Deleted</span>}
                        </td>
                        <td className="px-4 py-2.5 font-mono [overflow-wrap:anywhere]">{!l.phone ? "—" : isAdmin ? l.phone : maskPhone(l.phone)}</td>
                        <td className="px-4 py-2.5">{callResultLabel(l)}</td>
                        <td className="px-4 py-2.5 [overflow-wrap:anywhere]">{l.assignedAgent || "—"}</td>
                      </tr>
                    )))
                  )}
                </tbody>
              </table>
            </div>
            <TablePagination
              totalRows={shownCount}
              page={currentPage}
              rowsPerPage={analyticsDrillRowsPerPage}
              onPageChange={(p) => goToAnalyticsDrillPage(p, totalPages)}
              onRowsPerPageChange={(n) => {
                analyticsDrillProgrammaticScroll.current = true;
                setAnalyticsDrillRowsPerPage(n);
                setAnalyticsDrillPage(1);
                const main = analyticsDrillScrollRef.current?.closest("main");
                const el = analyticsDrillScrollRef.current;
                if (main && el) {
                  main.scrollTo({ top: main.scrollTop + el.getBoundingClientRect().top - main.getBoundingClientRect().top });
                }
                requestAnimationFrame(() => {
                  requestAnimationFrame(() => { analyticsDrillProgrammaticScroll.current = false; });
                });
              }}
              rowsPerPageOptions={[8, 25, 50, 100]}
              rowLabel="Lead"
            />
          </div>
        );
  };

  return (
    <div className="space-y-4 pb-8 animate-fade-in text-slate-800">
      {perf && (
        <div className="space-y-4">
          <button type="button" onClick={closePerfDetail} className="ui-btn ui-btn-secondary">
            <ArrowLeft className="h-4 w-4" />
            Back to Data Calling Analytics
          </button>
          {renderAnalyticsLeadList(`${perf.name} · ${perf.label}`, perfRowLeads(perf.by, perf.name, perf.metric), closePerfDetail)}
        </div>
      )}
      <div hidden={!!perf} className="space-y-4">
      {/* Top Toggle Switcher: Data Calling vs Data Calling Analytics */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="ui-toggle">
          <button
            onClick={() => setActiveTab("DataCalling")}
            className={`ui-toggle-item ${activeTab === "DataCalling" ? "ui-toggle-item-active" : ""}`}
          >
            Data Calling
          </button>
          {canViewDataCallingAnalytics && (
            <button
              onClick={() => setActiveTab("Analytics")}
              className={`ui-toggle-item ${activeTab === "Analytics" ? "ui-toggle-item-active" : ""}`}
            >
              Data Calling Analytics
            </button>
          )}
        </div>
        {/* Upload Leads: admins and managers only, not agents. */}
        {canUploadLeads(currentUser) && activeTab === "DataCalling" && (
          <button
            onClick={() => setIsUploadLeadsOpen(true)}
            className="ui-btn ui-btn-primary cursor-pointer shrink-0 ml-auto"
          >
            <Plus className="h-[12.5px] w-[12.5px]" />
            Upload Leads
          </button>
        )}
      </div>

      {uploadSuccessMsg && (
        <div className="p-2.5 bg-emerald-50 border border-emerald-100 text-[11px] text-emerald-700 rounded-xl font-bold flex items-center gap-2 animate-fade-in shadow-sm">
          <Check className="h-3.5 w-3.5 text-emerald-600 shrink-0" />
          <span>{uploadSuccessMsg}</span>
        </div>
      )}

      {/* Date Filter & Metrics — same unified card pattern as the CRM
          Dashboard/Campaigns pages: a header bar (date range) sitting
          directly on the stat columns, no separate padded/shadowed cards. */}
      {activeTab === "DataCalling" && (
      <div className="rounded-t-2xl">
        <div className="flex items-center px-4 py-2.5 text-[12.5px] bg-[#ECECEC] rounded-t-2xl">
          <div className="flex items-center gap-1.5 font-bold text-slate-900">
            <span className="font-normal text-slate-900">Date Range</span>
            <DateRangeSelect
              value={dateRange}
              customValue="Custom"
              customRange={summaryCustomRange}
              onPresetChange={(v) => { setDateRange(v); setSummaryCustomRange(null); }}
              onCustomApply={(range) => { setSummaryCustomRange(range); setDateRange("Custom"); }}
              options={(["Today", "Yesterday", "This Week", "This Month", "All Time"] as const).map(v => ({ value: v, label: v }))}
            />
          </div>
        </div>

        <div className="flex md:grid md:grid-cols-8 gap-[3px] pb-1 overflow-x-auto min-w-full">
          {([
            { label: "Total Leads Assigned", value: summaryMetrics.totalAssigned, color: "text-slate-900" },
            { label: "Calls Made", value: summaryMetrics.callsMade, color: "text-slate-900" },
            { label: "Qualified Leads", value: summaryMetrics.qualifiedLeads, color: "text-rose-600" },
            { label: "Call Back", value: summaryMetrics.callBack, color: "text-blue-600" },
            { label: "RNR", value: summaryMetrics.rnr, color: "text-amber-500" },
            { label: "Not Reachable", value: summaryMetrics.notReachable, color: "text-orange-600" },
            { label: "Unqualified", value: summaryMetrics.unqualified, color: "text-red-500" },
            { label: "Not Qualified", value: summaryMetrics.notQualified, color: "text-red-500" }
          ] as const).map(s => {
            const isActive = selectedCategory === s.label;
            return (
              <button
                key={s.label}
                type="button"
                onClick={() => toggleCategory(s.label)}
                className={`shadow-[0_2px_2px_rgba(0,0,0,0.25)] px-4 py-3.5 flex flex-col justify-between min-h-[108px] min-w-[110px] md:min-w-0 flex-1 text-left group transition-colors ${
                  isActive ? "bg-blue-50" : "bg-white hover:bg-slate-50"
                }`}
              >
                <span className="text-[12.5px] font-normal text-slate-500">{s.label}</span>
                <span className="flex items-center justify-between mt-1.5">
                  <span className={`text-[20px] leading-7 font-bold ${s.color}`}>{isDataLoading ? <LineSkeleton width={32} height={18} /> : s.value}</span>
                  <ChevronRight className={`h-3 w-3 text-slate-600 shrink-0 transition-transform ${isActive ? "rotate-90 text-blue-500" : ""}`} />
                </span>
              </button>
            );
          })}
        </div>
      </div>
      )}

      {/* Sub-Source scope bar + summary cards — the Analytics tab's
          equivalent of the Data Calling tab's own Date Range bar above,
          scoped by data-call source instead of a date preset (the shared
          calendar in the toolbar below covers the "when"). */}
      {activeTab === "Analytics" && (
      <div className="rounded-t-2xl">
        <div className="flex items-center px-4 py-2.5 text-[12.5px] bg-[#ECECEC] rounded-t-2xl">
          <div className="flex items-center gap-1.5 font-bold text-slate-900">
            <span className="font-normal text-slate-500">Sub-Source</span>
            <SearchableMultiSelect
              selected={analyticsSubSources}
              onChange={setAnalyticsSubSources}
              options={dataCallSources}
              placeholder="All Sources"
              searchPlaceholder="Search sources..."
              panelWidth={180}
            />
          </div>
        </div>

        <div className="flex md:grid md:grid-cols-8 gap-[3px] pb-1 overflow-x-auto min-w-full">
          {([
            { label: "Total Leads Assigned", value: analyticsSummaryMetrics.totalAssigned, color: "text-slate-900" },
            { label: "Calls Made", value: analyticsSummaryMetrics.callsMade, color: "text-slate-900" },
            { label: "Qualified Leads", value: analyticsSummaryMetrics.qualifiedLeads, color: "text-rose-600" },
            { label: "Call Back", value: analyticsSummaryMetrics.callBack, color: "text-blue-600" },
            { label: "RNR", value: analyticsSummaryMetrics.rnr, color: "text-amber-500" },
            { label: "Not Reachable", value: analyticsSummaryMetrics.notReachable, color: "text-orange-600" },
            { label: "Unqualified", value: analyticsSummaryMetrics.unqualified, color: "text-red-500" },
            { label: "Not Qualified", value: analyticsSummaryMetrics.notQualified, color: "text-red-500" }
          ] as const).map(s => {
            const isActive = analyticsSelectedCategory === s.label;
            return (
              <button
                key={s.label}
                type="button"
                onClick={() => toggleAnalyticsCategory(s.label)}
                className={`shadow-[0_2px_2px_rgba(0,0,0,0.25)] px-4 py-3.5 flex flex-col justify-between min-h-[108px] min-w-[110px] md:min-w-0 flex-1 text-left group transition-colors ${
                  isActive ? "bg-blue-50" : "bg-white hover:bg-slate-50"
                }`}
              >
                <span className="text-[12.5px] font-normal text-slate-500">{s.label}</span>
                <span className="flex items-center justify-between mt-1.5">
                  <span className={`text-[20px] leading-7 font-bold ${s.color}`}>{isDataLoading ? <LineSkeleton width={32} height={18} /> : s.value}</span>
                  <ChevronRight className={`h-3 w-3 text-slate-600 shrink-0 transition-transform ${isActive ? "rotate-90 text-blue-500" : ""}`} />
                </span>
              </button>
            );
          })}
        </div>
      </div>
      )}

      {/* Analytics stat-card drill-down — same pattern as the Data Calling
          tab's own drill-down, scoped to whichever Sub-Source is selected. */}
      {activeTab === "Analytics" && !perf && analyticsSelectedCategory && renderAnalyticsLeadList(analyticsSelectedCategory, analyticsCategoryLeads[analyticsSelectedCategory] ?? [], closeAnalyticsDrill)}

      {/* Stat-card drill-down — the real leads behind whichever card was
          last clicked, same pattern as the Campaigns page's drill-down. */}
      {activeTab === "DataCalling" && selectedCategory && (() => {
        const q = drillSearchQuery.trim().toLowerCase();
        const categoryList = categoryLeadsInRange[selectedCategory] || [];
        const callResultOptions = callResultOptionsOf(categoryList);
        const shownLeads = categoryList.filter(l =>
          (!q || l.name.toLowerCase().includes(q) || l.phone.includes(q) || (l.assignedAgent || "").toLowerCase().includes(q)) &&
          (drillCallResults.length === 0 || drillCallResults.includes(callResultLabel(l)))
        );
        const shownCount = shownLeads.length;
        const totalPages = Math.max(1, Math.ceil(shownCount / drillRowsPerPage));
        const currentPage = Math.min(drillPage, totalPages);

        return (
          <div className="bg-white border border-slate-200/80 rounded-2xl shadow-sm overflow-clip animate-fade-in">
            <div className="mobile-sticky-head flex items-center justify-between px-5 py-3.5 border-b border-slate-200/80 gap-3">
              <h3 className="ui-section-title whitespace-nowrap">
                {selectedCategory}
                <span className="text-slate-400 font-medium ml-1.5">({shownCount})</span>
              </h3>
              <div className="flex items-center gap-3 flex-1 justify-end">
                <div className="relative w-full max-w-[220px]">
                  <Search className="h-3.5 w-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                  <input
                    value={drillSearchQuery}
                    onChange={(e) => { setDrillSearchQuery(e.target.value); setDrillPage(1); }}
                    placeholder="Search name, phone, agent..."
                    className="w-full bg-slate-50 border border-slate-200 rounded-lg pl-8 pr-2.5 py-1.5 text-xs focus:outline-none focus:border-[#0B1E6E]"
                  />
                </div>
                <button type="button" onClick={() => setSelectedCategory(null)} className="text-slate-400 hover:text-slate-700 shrink-0">
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>
            <div ref={drillScrollRef} className="overflow-x-auto">
              <table className="table-fixed w-full text-left border-collapse min-w-[600px]">
                <colgroup>
                  <col />
                  <col />
                  <col />
                  <col />
                </colgroup>
                <thead className="sticky top-0 bg-white">
                  <tr className="border-b border-slate-100 text-left text-xs font-bold text-slate-800 whitespace-nowrap">
                    <th className="px-4 py-3 whitespace-nowrap">Name</th>
                    <th className="px-4 py-3 whitespace-nowrap">Phone</th>
                    <th className="px-4 py-3 whitespace-nowrap">
                      <StatusHeaderFilter
                        label="Call Result"
                        options={callResultOptions}
                        selected={drillCallResults}
                        onChange={(v) => { setDrillCallResults(v); setDrillPage(1); }}
                        renderBadge={(v) => <span className="text-xs text-slate-700">{v}</span>}
                      />
                    </th>
                    <th className="px-4 py-3 whitespace-nowrap">Assigned To</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-[12px] text-slate-700">
                  {isDataLoading && shownLeads.length === 0 ? (
                    <TableRowsSkeleton rows={6} columns={4} />
                  ) : shownLeads.length === 0 ? (
                    <tr>
                      <td colSpan={4} className="px-4 py-6 text-center text-slate-400 italic">
                        No leads found for this category.
                      </td>
                    </tr>
                  ) : (
                    (drillPageRowRefs.current = [], shownLeads.map((l, idx) => (
                      <tr
                        key={l.id}
                        ref={idx % drillRowsPerPage === 0 ? (el) => { drillPageRowRefs.current[Math.floor(idx / drillRowsPerPage)] = el; } : undefined}
                        onClick={(e) => {
                          const target = e.target as HTMLElement;
                          if (!e.currentTarget.contains(target)) return;
                          if (target.closest("button, a, input, select, textarea, label, [role='button'], [role='combobox'], [role='listbox']")) return;
                          if (window.getSelection()?.toString()) return;
                          setSelectedLead(l);
                        }}
                        className="cursor-pointer hover:bg-slate-50/50 transition-colors"
                      >
                        <td className="px-4 py-2.5 font-semibold text-slate-900 [overflow-wrap:anywhere]">{l.name}</td>
                        <td className="px-4 py-2.5 font-mono [overflow-wrap:anywhere]">{isAdmin ? l.phone : maskPhone(l.phone)}</td>
                        <td className="px-4 py-2.5">{callResultLabel(l)}</td>
                        <td className="px-4 py-2.5 [overflow-wrap:anywhere]">{l.assignedAgent || "—"}</td>
                      </tr>
                    )))
                  )}
                </tbody>
              </table>
            </div>
            <TablePagination
              totalRows={shownCount}
              page={currentPage}
              rowsPerPage={drillRowsPerPage}
              onPageChange={(p) => goToDrillPage(p, totalPages)}
              onRowsPerPageChange={(n) => {
                drillProgrammaticScroll.current = true;
                setDrillRowsPerPage(n);
                setDrillPage(1);
                const main = drillScrollRef.current?.closest("main");
                const el = drillScrollRef.current;
                if (main && el) {
                  main.scrollTo({ top: main.scrollTop + el.getBoundingClientRect().top - main.getBoundingClientRect().top });
                }
                requestAnimationFrame(() => {
                  requestAnimationFrame(() => { drillProgrammaticScroll.current = false; });
                });
              }}
              rowsPerPageOptions={[8, 25, 50, 100]}
              rowLabel="Lead"
            />
          </div>
        );
      })()}

      {/* Action Toolbar (Bulk Assign/Reshuffle, Date Picker Pill, Filter Button) —
              shared by both tabs; the Filter button targets whichever tab's own
              column drawer is relevant, and the calendar always drives the
              same appliedCustomRange so both tabs agree on "when". */}
          <div className="flex flex-wrap items-center justify-end gap-3 pt-1">
            <div className="flex flex-wrap items-center justify-end gap-2.5 ml-auto">
              {activeTab === "DataCalling" && isAdmin && selectedUnassignedIds.length > 0 && (
                <button
                  type="button"
                  onClick={() => openAssignFlow("assign")}
                  className="ui-btn ui-btn-secondary"
                >
                  <Users className="h-4 w-4 text-blue-600" />
                  Assign
                </button>
              )}
              {activeTab === "DataCalling" && isAdmin && selectedAssignedIds.length > 0 && (
                <button
                  type="button"
                  onClick={() => openAssignFlow("reshuffle")}
                  className="ui-btn ui-btn-secondary"
                >
                  <Users className="h-4 w-4 text-blue-600" />
                  Reshuffle
                </button>
              )}
              {activeTab === "DataCalling" && canSetDataCallingProperty && selectedIds.size > 0 && (
                <button
                  type="button"
                  onClick={openSetProperty}
                  className="ui-btn ui-btn-secondary"
                >
                  <Building2 className="h-4 w-4 text-blue-600" />
                  Set Property
                </button>
              )}
              {activeTab === "DataCalling" && isAdmin && selectedIds.size > 0 && (
                <button
                  type="button"
                  onClick={() => { setDeleteError(""); setDeleteTarget({ ids: Array.from(selectedIds) }); }}
                  className="ui-btn ui-btn-secondary text-red-600 hover:bg-red-50"
                >
                  <Trash2 className="h-4 w-4 text-red-600" />
                  Delete ({selectedIds.size})
                </button>
              )}
              {activeTab === "DataCalling" && isAdmin && selectedIds.size > 0 && (
                <button
                  type="button"
                  onClick={() => setSelectedIds(new Set())}
                  className="ui-btn ui-btn-secondary"
                >
                  Clear all
                </button>
              )}
              {/* Only offered once the header checkbox has selected the whole page —
                  never shown up front, so it can't read as a pre-selected action. */}
              {activeTab === "DataCalling" && isAdmin && allOnPageSelected && filteredLeads.length > 0 && (
                <button
                  type="button"
                  onClick={() => { setDeleteError(""); setDeleteTarget({ ids: filteredLeads.map(l => l.id), isAll: true }); }}
                  className="ui-btn ui-btn-secondary text-red-600 hover:bg-red-50"
                >
                  <Trash2 className="h-4 w-4 text-red-600" />
                  Delete All ({filteredLeads.length})
                </button>
              )}
              <DateRangePicker
                value={appliedCustomRange}
                onChange={(v) => {
                  setAppliedCustomRange(v);
                  setCurrentPage(1);
                }}
                // No range picked = every lead, so say so (it used to show
                // today's date here, which read as "filtered to today").
                emptyLabel="All Time"
              />

              <SettingsButton onClick={() => (activeTab === "DataCalling" ? setIsFilterOpen(true) : setIsAnalyticsFilterOpen(true))} />
            </div>
          </div>

          {activeTab === "Analytics" ? (
          <div className="space-y-4">
            {/* Salesperson Performance */}
            <div className="bg-white border border-slate-200/80 rounded-2xl shadow-sm overflow-clip">
              <div className="mobile-sticky-head px-5 py-3.5 border-b border-slate-200/80">
                <h3 className="ui-section-title">Salesperson Performance</h3>
              </div>
              <div className="overflow-x-auto md:overflow-y-auto md:max-h-[55vh]">
                <table className="table-fixed w-full text-left border-collapse min-w-[1050px]">
                  <colgroup>
                    <col />
                    <col />
                    <col />
                    <col />
                    <col />
                    <col />
                    <col />
                  </colgroup>
                  <thead className="sticky top-0 z-10 bg-white">
                    <tr className="border-b border-slate-200/80 text-left text-xs font-bold text-slate-800 whitespace-nowrap">
                      <th className="px-4 py-3 whitespace-nowrap">
                        {salespersonSearchOpen ? (
                          <div className="flex items-center gap-1">
                            <input
                              autoFocus
                              value={salespersonSearch}
                              onChange={(e) => setSalespersonSearch(e.target.value)}
                              placeholder="Filter salesperson..."
                              className="bg-slate-50 border border-blue-400 rounded px-2 py-0.5 text-xs font-normal focus:outline-none w-full min-w-0"
                            />
                            <button onClick={() => { setSalespersonSearch(""); setSalespersonSearchOpen(false); }} className="text-slate-400 hover:text-slate-600">
                              <X className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        ) : (
                          <div className="flex items-center gap-1.5">
                            <span>Salesperson Name</span>
                            <button onClick={() => setSalespersonSearchOpen(true)} className="text-slate-400 hover:text-slate-700" title="Search salesperson">
                              <Search className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        )}
                      </th>
                      <th className="px-4 py-3 whitespace-nowrap">Leads Assgned</th>
                      <th className="px-4 py-3 whitespace-nowrap">Unique Calls Made</th>
                      {analyticsVisibleColumns.callsMade && <th className="px-4 py-3 whitespace-nowrap">Calls Made</th>}
                      <th className="px-4 py-3 whitespace-nowrap">Connected</th>
                      <th className="px-4 py-3 whitespace-nowrap">Qualified Leads</th>
                      <th className="px-4 py-3 whitespace-nowrap">RNR</th>
                      <th className="px-4 py-3 whitespace-nowrap">Qualification Rate</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-[13px] text-slate-700">
                    {isDataLoading && filteredSalespersonRows.length === 0 ? (
                      <TableRowsSkeleton rows={6} columns={7 + (analyticsVisibleColumns.callsMade ? 1 : 0)} />
                    ) : filteredSalespersonRows.length === 0 ? (
                      <tr>
                        <td colSpan={7 + (analyticsVisibleColumns.callsMade ? 1 : 0)} className="px-4 py-8 text-center text-slate-400 italic">No salesperson activity found for this scope.</td>
                      </tr>
                    ) : (
                      salespersonPagination.pageRows.map(r => (
                        <tr key={r.name} className="hover:bg-slate-50/50 transition-colors">
                          <td className="px-4 py-3 font-semibold text-slate-900 [overflow-wrap:anywhere]">{r.name}</td>
                          <td className="px-4 py-3">{perfNum(r.totalLeads, "salesperson", r.name, "total", "Leads Assigned")}</td>
                          <td className="px-4 py-3">{perfNum(r.uniqueCallsMade, "salesperson", r.name, "calls", "Leads Called")}</td>
                          {analyticsVisibleColumns.callsMade && <td className="px-4 py-3">{perfNum(r.callsMade, "salesperson", r.name, "calls", "Leads Called")}</td>}
                          <td className="px-4 py-3">{perfNum(r.connected, "salesperson", r.name, "connected", "Connected")}</td>
                          <td className="px-4 py-3">{perfNum(r.qualifiedLeads, "salesperson", r.name, "qualified", "Qualified Leads")}</td>
                          <td className="px-4 py-3">{perfNum(r.rnr, "salesperson", r.name, "rnr", "RNR")}</td>
                          <td className="px-4 py-3">{r.qualificationRate}</td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
              <TablePagination {...salespersonPagination.paginationProps} rowLabel="Salesperson" />
            </div>

            {/* Performance Line Graph */}
            <div className="bg-white border border-slate-200/80 rounded-2xl shadow-sm p-5">
              <div className="flex items-center justify-between mb-3 gap-2">
                <h3 className="ui-section-title">Performance Line Graph</h3>
                <SearchableMultiSelect
                  selected={analyticsSubSources}
                  onChange={setAnalyticsSubSources}
                  options={dataCallSources}
                  placeholder="All Sources"
                  searchPlaceholder="Search sources..."
                  panelWidth={180}
                  align="right"
                />
              </div>
              {chartData.length === 0 ? (
                <div className="h-[260px] flex items-center justify-center text-xs text-slate-400 italic">No data yet.</div>
              ) : (
                <ResponsiveContainer width="100%" height={260}>
                  <LineChart data={chartData} margin={{ top: 10, right: 10, left: 0, bottom: 0 }}>
                    <CartesianGrid vertical={false} stroke="#e2e8f0" />
                    <XAxis dataKey="label" tick={{ fontSize: 10, fill: "#94a3b8" }} axisLine={false} tickLine={false} />
                    <YAxis tick={{ fontSize: 10, fill: "#94a3b8" }} axisLine={false} tickLine={false} allowDecimals={false} />
                    <Tooltip
                      formatter={(v) => [Number(v), analyticsChartMetric]}
                      labelStyle={{ fontSize: 11, fontWeight: 600 }}
                      contentStyle={{ fontSize: 11, borderRadius: 8, borderColor: "#e2e8f0" }}
                    />
                    <ReferenceLine y={chartAverage} stroke="#6366f1" strokeDasharray="4 4" />
                    <Line type="monotone" dataKey="value" name={analyticsChartMetric} stroke="#6366f1" strokeWidth={2} dot={{ r: 3 }} activeDot={{ r: 5 }} />
                  </LineChart>
                </ResponsiveContainer>
              )}
              <div className="mt-2">
                <SearchableSelect
                  variant="pill"
                  value={analyticsChartMetric}
                  onChange={(v) => setAnalyticsChartMetric(v as AnalyticsChartMetric)}
                  options={[...ANALYTICS_CHART_METRICS]}
                  searchPlaceholder="Search metrics..."
                  panelWidth={140}
                />
              </div>
            </div>

            {/* Source Performance — flat, borderless card, sized to match
                the Salesperson Performance/Performance Line Graph cards
                above rather than standing out oversized. */}
            <div className="bg-white rounded-2xl p-5">
              <h3 className="ui-section-title mobile-sticky-head -mx-5 px-5 -mt-5 pt-5 pb-3 mb-1 rounded-t-2xl">Source Performance</h3>
              <div className="overflow-x-auto md:overflow-y-auto md:max-h-[55vh]">
                <table className="table-fixed w-full text-left border-collapse" style={{ minWidth: (7 + ANALYTICS_COLUMNS.filter(c => c.key !== "qualifiedLeads" && analyticsVisibleColumns[c.key]).length) * 150 }}>
                  <colgroup>
                    <col />
                    <col />
                    <col />
                    {analyticsVisibleColumns.callsMade && <col />}
                    <col />
                    <col />
                    <col />
                    <col />
                    {analyticsVisibleColumns.unqualifiedLeads && <col />}
                    {analyticsVisibleColumns.siteVisit && <col />}
                    {analyticsVisibleColumns.status && <col />}
                    {analyticsVisibleColumns.cpl && <col />}
                    {analyticsVisibleColumns.qcpl && <col />}
                    {analyticsVisibleColumns.ctr && <col />}
                    {analyticsVisibleColumns.clicks && <col />}
                    {analyticsVisibleColumns.impressions && <col />}
                    {analyticsVisibleColumns.adSetName && <col />}
                    {analyticsVisibleColumns.source && <col />}
                    {analyticsVisibleColumns.date && <col />}
                  </colgroup>
                  <thead className="sticky top-0 z-10 bg-white">
                    <tr className="border-b border-slate-200 text-left text-xs font-bold text-slate-800 whitespace-nowrap">
                      <th className="px-4 py-3 whitespace-nowrap">
                        {sourceSearchOpen ? (
                          <div className="flex items-center gap-1">
                            <input
                              autoFocus
                              value={sourceSearch}
                              onChange={(e) => setSourceSearch(e.target.value)}
                              placeholder="Filter source..."
                              className="bg-slate-50 border border-blue-400 rounded px-2 py-0.5 text-xs font-normal focus:outline-none w-full min-w-0"
                            />
                            <button onClick={() => { setSourceSearch(""); setSourceSearchOpen(false); }} className="text-slate-400 hover:text-slate-600">
                              <X className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        ) : (
                          <div className="flex items-center gap-1.5">
                            <span>Sub-Source Name</span>
                            <button onClick={() => setSourceSearchOpen(true)} className="text-slate-400 hover:text-slate-700" title="Search sub-source">
                              <Search className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        )}
                      </th>
                      <th className="px-4 py-3 whitespace-nowrap">Total Leads</th>
                      <th className="px-4 py-3 whitespace-nowrap">Unique Calls Made</th>
                      {analyticsVisibleColumns.callsMade && <th className="px-4 py-3 whitespace-nowrap">Calls Made</th>}
                      <th className="px-4 py-3 whitespace-nowrap">Connected</th>
                      <th className="px-4 py-3 whitespace-nowrap">Qualified Leads</th>
                      <th className="px-4 py-3 whitespace-nowrap">RNR</th>
                      <th className="px-4 py-3 whitespace-nowrap">Qualification Rate</th>
                      {analyticsVisibleColumns.unqualifiedLeads && <th className="px-4 py-3 whitespace-nowrap">Unqualified Leads</th>}
                      {analyticsVisibleColumns.siteVisit && <th className="px-4 py-3 whitespace-nowrap">Site Visits</th>}
                      {analyticsVisibleColumns.status && <th className="px-4 py-3 whitespace-nowrap">Status</th>}
                      {analyticsVisibleColumns.cpl && <th className="px-4 py-3 whitespace-nowrap">CPL</th>}
                      {analyticsVisibleColumns.qcpl && <th className="px-4 py-3 whitespace-nowrap">QCPL</th>}
                      {analyticsVisibleColumns.ctr && <th className="px-4 py-3 whitespace-nowrap">CTR</th>}
                      {analyticsVisibleColumns.clicks && <th className="px-4 py-3 whitespace-nowrap">Clicks</th>}
                      {analyticsVisibleColumns.impressions && <th className="px-4 py-3 whitespace-nowrap">Impressions</th>}
                      {analyticsVisibleColumns.adSetName && <th className="px-4 py-3 whitespace-nowrap">Ad set name</th>}
                      {analyticsVisibleColumns.source && <th className="px-4 py-3 whitespace-nowrap">Source</th>}
                      {analyticsVisibleColumns.date && <th className="px-4 py-3 whitespace-nowrap">Date</th>}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-[13px] text-slate-700">
                    {isDataLoading && filteredSourceRows.length === 0 ? (
                      <TableRowsSkeleton rows={6} columns={7 + ANALYTICS_COLUMNS.filter(c => c.key !== "qualifiedLeads" && analyticsVisibleColumns[c.key]).length} />
                    ) : filteredSourceRows.length === 0 ? (
                      <tr>
                        <td colSpan={7 + ANALYTICS_COLUMNS.filter(c => c.key !== "qualifiedLeads" && analyticsVisibleColumns[c.key]).length} className="px-4 py-8 text-center text-slate-400 italic">
                          No data-call source activity found.
                        </td>
                      </tr>
                    ) : (
                      sourcePagination.pageRows.map(r => (
                        <tr key={r.name} className="hover:bg-slate-50/50 transition-colors">
                          <td className="px-4 py-3 font-medium text-slate-900 [overflow-wrap:anywhere]">{r.name}</td>
                          <td className="px-4 py-3">{perfNum(r.totalLeads, "source", r.name, "total", "Total Leads")}</td>
                          <td className="px-4 py-3">{perfNum(r.uniqueCallsMade, "source", r.name, "calls", "Leads Called")}</td>
                          {analyticsVisibleColumns.callsMade && <td className="px-4 py-3">{perfNum(r.callsMade, "source", r.name, "calls", "Leads Called")}</td>}
                          <td className="px-4 py-3">{perfNum(r.connected, "source", r.name, "connected", "Connected")}</td>
                          <td className="px-4 py-3">{perfNum(r.qualifiedLeads, "source", r.name, "qualified", "Qualified Leads")}</td>
                          <td className="px-4 py-3">{perfNum(r.rnr, "source", r.name, "rnr", "RNR")}</td>
                          <td className="px-4 py-3">{r.qualificationRate}</td>
                          {analyticsVisibleColumns.unqualifiedLeads && <td className="px-4 py-3">{perfNum(r.unqualifiedLeads, "source", r.name, "unqualified", "Not Qualified")}</td>}
                          {analyticsVisibleColumns.siteVisit && <td className="px-4 py-3">{perfNum(r.siteVisits, "source", r.name, "siteVisits", "Site Visits")}</td>}
                          {analyticsVisibleColumns.status && <td className="px-4 py-3 text-slate-300" title="Not applicable — this is an aggregate row, not a single lead">—</td>}
                          {analyticsVisibleColumns.cpl && <td className="px-4 py-3 text-slate-300" title="No spend tracking exists for data-call sources">—</td>}
                          {analyticsVisibleColumns.qcpl && <td className="px-4 py-3 text-slate-300" title="No spend tracking exists for data-call sources">—</td>}
                          {analyticsVisibleColumns.ctr && <td className="px-4 py-3 text-slate-300" title="No click/impression tracking exists for data-call sources">—</td>}
                          {analyticsVisibleColumns.clicks && <td className="px-4 py-3 text-slate-300" title="No click tracking exists for data-call sources">—</td>}
                          {analyticsVisibleColumns.impressions && <td className="px-4 py-3 text-slate-300" title="No impression tracking exists for data-call sources">—</td>}
                          {analyticsVisibleColumns.adSetName && <td className="px-4 py-3 text-slate-300" title="No ad-set tracking exists for data-call sources">—</td>}
                          {analyticsVisibleColumns.source && <td className="px-4 py-3 [overflow-wrap:anywhere]">{r.name}</td>}
                          {analyticsVisibleColumns.date && <td className="px-4 py-3 text-slate-300" title="Not applicable — this is an aggregate row, not a single lead">—</td>}
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
              <TablePagination {...sourcePagination.paginationProps} rowLabel="Source" className="-mx-5 -mb-5 mt-2" />
            </div>
          </div>
          ) : (
          <>
          {/* Main Data Calling Table */}
          <div className="bg-white border border-slate-200/80 rounded-2xl shadow-sm overflow-hidden">
            <div ref={tableScrollRef} className="overflow-x-auto md:overflow-y-auto md:max-h-[55vh]">
              <table className={`table-fixed w-full text-left border-collapse ${phoneLayout ? "[&_th]:px-2.5 [&_td]:px-2.5 [&_th]:py-3 [&_td]:py-4 [&_th]:whitespace-normal [&_th]:uppercase [&_th]:text-[10px] [&_th]:font-semibold [&_th]:tracking-wider [&_th]:text-slate-500 [&_th_button]:uppercase [&_th_button]:text-[10px] [&_th_button]:font-semibold [&_th_button]:tracking-wider [&_th_button]:text-slate-500 [&_th_svg]:hidden [&_th:not(:first-child)]:border-l [&_td:not(:first-child)]:border-l [&_th]:border-slate-100 [&_td]:border-slate-100 [&_td]:align-middle" : ""}`} style={phoneLayout && visibleColCount <= 5 ? undefined : { minWidth: (showAdminCols ? 44 : 0) + (visibleColCount - (showAdminCols ? 1 : 0)) * (phoneLayout ? 110 : 150) }}>
                <colgroup>
                  {showAdminCols && <col className="w-[44px]" />}
                  <col />
                  <col className={phoneLayout ? "w-[118px]" : undefined} />
                  {phoneLayout && visibleColumns.actions && <col className="w-[56px]" />}
                  {/* Togglable, draggable to reorder (both here and in the
                      Filter panel — same columnOrder). */}
                  {visibleColumnList.map(c => (
                    c.key === "actions"
                      ? <col key={c.key} className="w-[80px]" />
                      : c.key === "notes"
                        ? <col key={c.key} className={phoneLayout ? "w-[80px]" : undefined} />
                        : <col key={c.key} />
                  ))}
                </colgroup>
                <thead className="sticky top-0 z-10 bg-white">
                  <tr className="border-b border-slate-200/80 text-left text-xs font-bold text-slate-800 whitespace-nowrap">
                    {showAdminCols && (
                      <th className="px-3.5 py-3 whitespace-nowrap">
                        <input
                          type="checkbox"
                          checked={allOnPageSelected}
                          onChange={toggleSelectAllOnPage}
                          className="h-3.5 w-3.5 rounded border-slate-300 text-[#0B1E6E] focus:ring-0 focus:ring-offset-0"
                        />
                      </th>
                    )}
                    <th className="px-4 py-3 whitespace-nowrap">
                      {searchOpen ? (
                        <div className="flex items-center gap-1">
                          <input
                            autoFocus
                            value={searchQuery}
                            onChange={(e) => { setSearchQuery(e.target.value); setCurrentPage(1); }}
                            placeholder="Filter lead..."
                            className="bg-slate-50 border border-blue-400 rounded px-2 py-0.5 text-xs font-normal focus:outline-none w-full min-w-0"
                          />
                          <button onClick={() => { setSearchQuery(""); setSearchOpen(false); }} className="text-slate-400 hover:text-slate-600">
                            <X className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      ) : (
                        <div className="flex items-center gap-1.5">
                          <button type="button" onClick={() => setSearchOpen(true)} className="text-left">Lead Name</button>
                          <button onClick={() => setSearchOpen(true)} className="text-slate-400 hover:text-slate-700" title="Search lead">
                            <Search className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      )}
                    </th>
                    <th className="px-4 py-3 whitespace-nowrap">
                      <SearchableMultiSelect
                        variant="inline"
                        label="Status"
                        selected={statusFilters}
                        onChange={(next) => { setStatusFilters(next); setCurrentPage(1); }}
                        options={statusOptions}
                        searchPlaceholder="Search status..."
                        panelWidth={180}
                      />
                    </th>
                    {phoneLayout && visibleColumns.actions && <th className="px-4 py-3 whitespace-nowrap">Action</th>}
                    {/* Togglable, draggable to reorder (both here and in the
                        Filter panel — same columnOrder). Same array + filter +
                        sort + map approach already shipped for the Leads page
                        table, since CSS `order` has no effect on <th>/<td>
                        inside a real <table>. */}
                    {([
                      visibleColumns.email && {
                        key: "email" as const,
                        node: <th className="px-4 py-3 whitespace-nowrap" onDragOver={handleColumnDragOver} onDrop={handleColumnDrop("email")}><span className="inline-flex items-center gap-1"><ColumnDragHandle columnKey="email" />Email</span></th>
                      },
                      visibleColumns.qualificationStatus && {
                        key: "qualificationStatus" as const,
                        node: (
                          <th className="px-4 py-3 whitespace-nowrap" onDragOver={handleColumnDragOver} onDrop={handleColumnDrop("qualificationStatus")}>
                            <div className="flex items-center gap-1">
                              <ColumnDragHandle columnKey="qualificationStatus" />
                              <div className="min-w-0 flex-1">
                                <SearchableMultiSelect
                                  variant="inline"
                                  label="Sub-status"
                                  selected={subStatusFilters}
                                  onChange={(next) => { setSubStatusFilters(next); setCurrentPage(1); }}
                                  options={subStatusOptions}
                                  searchPlaceholder="Search sub-status..."
                                  panelWidth={180}
                                />
                              </div>
                            </div>
                          </th>
                        )
                      },
                      visibleColumns.assignedTo && {
                        key: "assignedTo" as const,
                        node: (
                          <th className="px-4 py-3 whitespace-nowrap" onDragOver={handleColumnDragOver} onDrop={handleColumnDrop("assignedTo")}>
                            <div className="flex items-center gap-1">
                              <ColumnDragHandle columnKey="assignedTo" />
                              <div className="min-w-0 flex-1">
                                <SearchableMultiSelect
                                  variant="inline"
                                  label="Assigned To"
                                  selected={assignedFilters}
                                  onChange={(next) => { setAssignedFilters(next); setCurrentPage(1); }}
                                  options={assignedOptions}
                                  searchPlaceholder="Search agents..."
                                  panelWidth={180}
                                />
                              </div>
                            </div>
                          </th>
                        )
                      },
                      visibleColumns.date && {
                        key: "date" as const,
                        node: <th className="px-4 py-3 whitespace-nowrap" onDragOver={handleColumnDragOver} onDrop={handleColumnDrop("date")}><span className="inline-flex items-center gap-1"><ColumnDragHandle columnKey="date" /><DateSortButton dir={dateSortDir} onChange={(d) => { setDateSortDir(d); setCurrentPage(1); }} /></span></th>
                      },
                      visibleColumns.notes && {
                        key: "notes" as const,
                        node: <th className="px-4 py-3 whitespace-nowrap" onDragOver={handleColumnDragOver} onDrop={handleColumnDrop("notes")}><span className="inline-flex items-center gap-1"><ColumnDragHandle columnKey="notes" />Notes</span></th>
                      },
                      visibleColumns.nextCallDate && {
                        key: "nextCallDate" as const,
                        node: <th className="px-4 py-3 whitespace-nowrap" onDragOver={handleColumnDragOver} onDrop={handleColumnDrop("nextCallDate")}><span className="inline-flex items-center gap-1"><ColumnDragHandle columnKey="nextCallDate" />Next Call Date</span></th>
                      },
                      visibleColumns.property && {
                        key: "property" as const,
                        node: (
                          <th className="px-4 py-3 whitespace-nowrap" onDragOver={handleColumnDragOver} onDrop={handleColumnDrop("property")}>
                            <div className="flex items-center gap-1">
                              <ColumnDragHandle columnKey="property" />
                              <div className="min-w-0 flex-1">
                                <SearchableMultiSelect
                                  variant="inline"
                                  label="Property"
                                  options={propertyFilterOptions}
                                  selected={propertyFilters}
                                  onChange={(next) => { setPropertyFilters(next); setCurrentPage(1); }}
                                  searchPlaceholder="Search properties..."
                                  panelWidth={240}
                                />
                              </div>
                            </div>
                          </th>
                        )
                      },
                      visibleColumns.dataCallSource && {
                        key: "dataCallSource" as const,
                        node: (
                          <th className="px-4 py-3 whitespace-nowrap" onDragOver={handleColumnDragOver} onDrop={handleColumnDrop("dataCallSource")}>
                            <div className="flex items-center gap-1">
                              <ColumnDragHandle columnKey="dataCallSource" />
                              <div className="min-w-0 flex-1">
                                {!isAdmin ? "Data Call Source" : <SearchableMultiSelect
                                  variant="inline"
                                  label="Data Call Source"
                                  selected={dataCallSourceFilters}
                                  onChange={(next) => { setDataCallSourceFilters(next); setCurrentPage(1); }}
                                  options={dataCallSourceOptions}
                                  searchPlaceholder="Search sources..."
                                  panelWidth={200}
                                />}
                              </div>
                            </div>
                          </th>
                        )
                      },
                      visibleColumns.uploadedBy && {
                        key: "uploadedBy" as const,
                        node: <th className="px-4 py-3 whitespace-nowrap" onDragOver={handleColumnDragOver} onDrop={handleColumnDrop("uploadedBy")}><span className="inline-flex items-center gap-1"><ColumnDragHandle columnKey="uploadedBy" />Uploaded By</span></th>
                      },
                      visibleColumns.usageCount && {
                        key: "usageCount" as const,
                        node: <th className="px-4 py-3 whitespace-nowrap" onDragOver={handleColumnDragOver} onDrop={handleColumnDrop("usageCount")}><span className="inline-flex items-center gap-1"><ColumnDragHandle columnKey="usageCount" />Usage Count</span></th>
                      },
                      visibleColumns.qualifiedLeads && {
                        key: "qualifiedLeads" as const,
                        node: <th className="px-4 py-3 whitespace-nowrap" onDragOver={handleColumnDragOver} onDrop={handleColumnDrop("qualifiedLeads")}><span className="inline-flex items-center gap-1"><ColumnDragHandle columnKey="qualifiedLeads" />Qualified Leads</span></th>
                      },
                      visibleColumns.unqualifiedLeads && {
                        key: "unqualifiedLeads" as const,
                        node: <th className="px-4 py-3 whitespace-nowrap" onDragOver={handleColumnDragOver} onDrop={handleColumnDrop("unqualifiedLeads")}><span className="inline-flex items-center gap-1"><ColumnDragHandle columnKey="unqualifiedLeads" />Unqualified Leads</span></th>
                      },
                      visibleColumns.cpl && {
                        key: "cpl" as const,
                        node: <th className="px-4 py-3 whitespace-nowrap" onDragOver={handleColumnDragOver} onDrop={handleColumnDrop("cpl")}><span className="inline-flex items-center gap-1"><ColumnDragHandle columnKey="cpl" />CPL</span></th>
                      },
                      visibleColumns.qualifiedPercent && {
                        key: "qualifiedPercent" as const,
                        node: <th className="px-4 py-3 whitespace-nowrap" onDragOver={handleColumnDragOver} onDrop={handleColumnDrop("qualifiedPercent")}><span className="inline-flex items-center gap-1"><ColumnDragHandle columnKey="qualifiedPercent" />Qualified %age</span></th>
                      },
                      !phoneLayout && visibleColumns.actions && {
                        key: "actions" as const,
                        node: <th className="px-4 py-3 whitespace-nowrap" onDragOver={handleColumnDragOver} onDrop={handleColumnDrop("actions")}><span className="inline-flex items-center gap-1"><ColumnDragHandle columnKey="actions" />Actions</span></th>
                      }
                    ] as (false | { key: DataCallingColumnKey; node: React.ReactNode })[])
                      .filter((x): x is { key: DataCallingColumnKey; node: React.ReactNode } => !!x)
                      .sort((a, b) => columnOrder.indexOf(a.key) - columnOrder.indexOf(b.key))
                      .map(({ key, node }) => (
                        <React.Fragment key={key}>{node}</React.Fragment>
                      ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-[12px] font-medium text-slate-700">
                  {isDataLoading && paginatedLeads.length === 0 ? (
                    <TableRowsSkeleton rows={8} columns={visibleColCount} />
                  ) : paginatedLeads.length === 0 ? (
                    <tr>
                      <td colSpan={visibleColCount} className="px-4 py-8 text-center text-slate-400 italic">No leads found matching filter.</td>
                    </tr>
                  ) : (
                    paginatedLeads.map(l => (
                      <tr
                        key={l.id}
                        // Clicking anywhere on the row opens the lead — except
                        // its own controls (checkbox, dropdowns, notes, ⋯ menu),
                        // their portaled panels, or while selecting text.
                        onClick={(e) => {
                          const target = e.target as HTMLElement;
                          if (!e.currentTarget.contains(target)) return;
                          if (target.closest("button, a, input, select, textarea, label, [role='menu'], [role='listbox']")) return;
                          if (window.getSelection()?.toString()) return;
                          setSelectedLead(l);
                        }}
                        className="hover:bg-slate-50/50 transition-colors cursor-pointer"
                      >
                        {showAdminCols && (
                          <td className="px-3.5 py-3.5">
                            <input
                              type="checkbox"
                              checked={selectedIds.has(l.id)}
                              onChange={() => toggleSelectRow(l.id)}
                              className="h-3.5 w-3.5 rounded border-slate-300 text-[#0B1E6E] focus:ring-0 focus:ring-offset-0"
                            />
                          </td>
                        )}
                        <td className="px-4 py-3.5">
                          <button
                            onClick={() => setSelectedLead(l)}
                            className={phoneLayout ? "block max-w-full line-clamp-2 [overflow-wrap:anywhere] text-left text-[12px] font-bold leading-snug text-slate-900" : "font-semibold text-[#0B1E6E] hover:underline text-left [overflow-wrap:anywhere] block max-w-full"}
                            title={l.name}
                          >
                            {l.name}
                          </button>
                          {l.phone && (
                            <div className={phoneLayout ? "mt-0.5 truncate font-mono text-[11px] text-slate-500" : "flex items-center gap-1 mt-0.5 text-[10px] text-slate-400 font-medium"}>
                              <span className="[overflow-wrap:anywhere]">{isAdmin ? l.phone : maskPhone(l.phone)}</span>
                              {isAdmin && (
                                <button onClick={() => copyToClipboard(l.phone)} className="text-slate-300 hover:text-slate-500 shrink-0" title="Copy phone number">
                                  <Copy className="h-2.5 w-2.5" />
                                </button>
                              )}
                            </div>
                          )}
                          <MissedCountBadge count={l.missedTaskCount} />
                        </td>
                        <td className="px-4 py-3.5 whitespace-nowrap">
                          {canEditLeadStatus(l) ? (
                            <SearchableSelect
                              variant="inline"
                              value={l.callStatus || ""}
                              onChange={(v) => openCallStatusChange(l, v as NonNullable<Lead["callStatus"]>)}
                              options={ROW_CALL_STATUS_OPTIONS}
                              placeholder={phoneLayout ? "Not called" : "Not called yet"}
                              searchPlaceholder="Search call status..."
                              panelWidth={176}
                              className={phoneLayout ? "max-w-full rounded-xl bg-blue-50 px-2 py-1.5 text-[11px] font-semibold text-blue-600 [&_svg]:h-3 [&_svg]:w-3" : "text-slate-900"}
                            />
                          ) : (
                            <span className={phoneLayout ? "inline-block rounded-xl bg-slate-100 px-2 py-1.5 text-[11px] font-semibold text-slate-600" : "text-slate-900"} title={STATUS_LOCKED_HINT}>{l.callStatus || "Not called yet"}</span>
                          )}
                          {/* RNR: calls the current agent has made to this lead (NC = Not Connected). */}
                          {ncLabel(l) && (
                            <span className="ml-1.5 inline-block rounded-full bg-amber-50 border border-amber-200 px-1.5 text-[10.5px] font-semibold text-amber-700 align-middle" title={`${l.rnrCallCount} call${l.rnrCallCount === 1 ? "" : "s"} by the assigned agent, not connected`}>
                              {ncLabel(l)}
                            </span>
                          )}
                        </td>
                        {phoneLayout && visibleColumns.actions && renderActionsCell(l)}
                        {/* Togglable, same order as the header above (columnOrder). */}
                        {([
                          visibleColumns.email && {
                            key: "email" as const,
                            node: (
                              <td className="px-4 py-3.5">
                                {l.email ? (
                                  <div className="flex items-center gap-1">
                                    <span className="min-w-0 [overflow-wrap:anywhere]" title={isAdmin ? l.email : undefined}>{isAdmin ? l.email : maskEmail(l.email)}</span>
                                    {isAdmin && (
                                      <button onClick={() => copyToClipboard(l.email)} className="text-slate-300 hover:text-slate-500 shrink-0" title="Copy email">
                                        <Copy className="h-2.5 w-2.5" />
                                      </button>
                                    )}
                                  </div>
                                ) : "—"}
                              </td>
                            )
                          },
                          visibleColumns.qualificationStatus && {
                            key: "qualificationStatus" as const,
                            node: (
                              <td className="px-4 py-3.5 whitespace-nowrap">
                                {/* Sub-status: Connected (Qualified / Unqualified) and Not Reachable
                                    (Switch Off / Invalid Number / …) — lib/callSubStatus.ts. Call Back /
                                    RNR have none. Same edit rule as Call Status. */}
                                {subStatusOptionsFor(l.callStatus).length > 0 && canEditLeadStatus(l) ? (
                                  <SearchableSelect
                                    variant="inline"
                                    value={anySubStatusOf(l) || ""}
                                    onChange={(v) => openCallStatusChange(l, l.callStatus!, v as CallSubStatus)}
                                    options={subStatusOptionsFor(l.callStatus)}
                                    placeholder="Select"
                                    searchPlaceholder="Search sub-status..."
                                    panelWidth={180}
                                    className={l.callSubStatus === "Qualified" ? "text-emerald-600" : l.callSubStatus === "Unqualified" ? "text-red-500" : anySubStatusOf(l) ? "text-slate-900" : "text-slate-400"}
                                  />
                                ) : anySubStatusOf(l) ? (
                                  <span className={l.callSubStatus === "Qualified" ? "text-emerald-600" : l.callSubStatus === "Unqualified" ? "text-red-500" : "text-slate-900"}>{anySubStatusOf(l)}</span>
                                ) : (
                                  <span
                                    className="text-slate-300 cursor-not-allowed"
                                    title={subStatusOptionsFor(l.callStatus).length > 0 ? STATUS_LOCKED_HINT : "Available when Call Status is Connected or Not Reachable"}
                                  >
                                    —
                                  </span>
                                )}
                              </td>
                            )
                          },
                          visibleColumns.assignedTo && {
                            key: "assignedTo" as const,
                            node: (
                              <td className="px-4 py-3.5">
                                {/* Agents see who has it; only admins/managers can move it. */}
                                {canReassignThisLead(l, currentUser, users) ? (
                                  <SearchableSelect
                                    variant="inline"
                                    value={l.assignedAgent || ""}
                                    onChange={(v) => reassignWithNote(l, v)}
                                    options={reassignOptions}
                                    placeholder="—"
                                    searchPlaceholder="Search agents..."
                                    panelWidth={176}
                                    className="max-w-full text-slate-700"
                                  />
                                ) : (
                                  <span className="text-slate-700 [overflow-wrap:anywhere]">{l.assignedAgent || "—"}</span>
                                )}
                              </td>
                            )
                          },
                          visibleColumns.date && { key: "date" as const, node: <td className="px-4 py-3.5">{formatDateTime(l.createdAtStr)}</td> },
                          visibleColumns.notes && { key: "notes" as const, node: <td className="px-4 py-3.5"><LeadNoteCell lead={l} compact={phoneLayout} /></td> },
                          visibleColumns.nextCallDate && { key: "nextCallDate" as const, node: <td className="px-4 py-3.5"><NextCallCell next={nextCallFor(l)} /></td> },
                          visibleColumns.property && { key: "property" as const, node: <td className="px-4 py-3.5 [overflow-wrap:anywhere]">{dcPropertyOf(l) || "—"}</td> },
                          visibleColumns.dataCallSource && {
                            key: "dataCallSource" as const,
                            node: (
                              <td className="px-4 py-3.5 [overflow-wrap:anywhere]">
                                {/* Managers see only that it's an uploaded-data lead, not the batch name. */}
                                {isAdmin ? (l.subSource || l.source || "—") : <ExcelIcon className="h-4 w-4" />}
                              </td>
                            )
                          },
                          visibleColumns.uploadedBy && { key: "uploadedBy" as const, node: <td className="px-4 py-3.5 [overflow-wrap:anywhere]">{l.uploadedByName || "—"}</td> },
                          visibleColumns.usageCount && { key: "usageCount" as const, node: <td className="px-4 py-3.5">{l.logs ? l.logs.length : 0}</td> },
                          visibleColumns.qualifiedLeads && { key: "qualifiedLeads" as const, node: <td className="px-4 py-3.5 text-slate-300" title="Not applicable — this is a per-lead row, not an aggregate">—</td> },
                          visibleColumns.unqualifiedLeads && { key: "unqualifiedLeads" as const, node: <td className="px-4 py-3.5 text-slate-300" title="Not applicable — this is a per-lead row, not an aggregate">—</td> },
                          visibleColumns.cpl && { key: "cpl" as const, node: <td className="px-4 py-3.5 text-slate-300" title="Not applicable — this is a per-lead row, not an aggregate">—</td> },
                          visibleColumns.qualifiedPercent && { key: "qualifiedPercent" as const, node: <td className="px-4 py-3.5 text-slate-300" title="Not applicable — this is a per-lead row, not an aggregate">—</td> },
                          !phoneLayout && visibleColumns.actions && { key: "actions" as const, node: renderActionsCell(l) }
                        ] as (false | { key: DataCallingColumnKey; node: React.ReactNode })[])
                          .filter((x): x is { key: DataCallingColumnKey; node: React.ReactNode } => !!x)
                          .sort((a, b) => columnOrder.indexOf(a.key) - columnOrder.indexOf(b.key))
                          .map(({ key, node }) => (
                            <React.Fragment key={key}>{node}</React.Fragment>
                          ))}
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>

            <TablePagination
              totalRows={filteredLeads.length}
              countSuffix={dateRangeLabel(dateRange, dateRange === "Custom" ? summaryCustomRange : null)}
              page={currentPageClamped}
              rowsPerPage={rowsPerPage}
              onPageChange={setCurrentPage}
              onRowsPerPageChange={(n) => { setRowsPerPage(n); setCurrentPage(1); }}
              rowLabel="Lead"
            />
          </div>
        </>
      )}

      {/* Filter button's column-visibility drawer — full-height right-docked
          drawer, same pattern as the Campaigns page's Filter drawer. */}
      {isFilterOpen && createPortal(
        <div className="fixed inset-0 z-[100]">
          <div className="fixed inset-0 bg-black/20" onClick={() => setIsFilterOpen(false)} />
          <div className="ui-drawer">
            <div className="ui-drawer-top">
              <button onClick={() => setIsFilterOpen(false)} className="text-slate-400 hover:text-slate-700">
                <X className="h-4.5 w-4.5" />
              </button>
            </div>
            <div className="px-8 pt-9 pb-6 flex-1 overflow-y-auto">
              <h3 className="ui-drawer-title mb-10">Settings</h3>
              <div className="flex items-center justify-between mb-3">
                <span className="ui-drawer-label">Columns</span>
                <button
                  type="button"
                  onClick={toggleSelectAllColumns}
                  className="flex items-center gap-1.5 text-[12.5px] text-black hover:text-[#0A0444]"
                >
                  <span className="h-3.5 w-3.5 rounded-[3px] bg-slate-500 flex items-center justify-center"><Minus className="h-2.5 w-2.5 text-white" strokeWidth={3} /></span>
                  Select All
                </button>
              </div>
              <div className="grid grid-cols-2 gap-x-6 gap-y-5">
                {[...pickableColumns].sort((a, b) => columnOrder.indexOf(a.key) - columnOrder.indexOf(b.key)).map(c => {
                  const isOn = visibleColumns[c.key];
                  return (
                    <button
                        draggable
                        onDragStart={handleColumnDragStart(c.key)}
                        onDragEnd={handleColumnDragEnd}
                      key={c.key}
                      type="button"
                      onClick={() => toggleColumn(c.key)}
                      onDragOver={handleColumnDragOver}
                      onDrop={handleColumnDrop(c.key)}
                      className={`ui-drawer-chip cursor-grab active:cursor-grabbing ${draggedColumnKey === c.key ? "opacity-40" : ""} ${isOn ? "ui-drawer-chip-on" : ""}`}
                    >
                      <span className="truncate">{c.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        </div>,
        document.body
      )}

      {/* Analytics tab's own Filter drawer — extra optional columns for the
          Source Performance table, same exact label set/pattern as the
          Campaigns page's Campaign Name table Filter drawer. */}
      {isAnalyticsFilterOpen && createPortal(
        <div className="fixed inset-0 z-[100]">
          <div className="fixed inset-0 bg-black/20" onClick={() => setIsAnalyticsFilterOpen(false)} />
          <div className="ui-drawer">
            <div className="ui-drawer-top">
              <button onClick={() => setIsAnalyticsFilterOpen(false)} className="text-slate-400 hover:text-slate-700">
                <X className="h-4.5 w-4.5" />
              </button>
            </div>
            <div className="px-8 pt-9 pb-6 flex-1 overflow-y-auto">
              <h3 className="ui-drawer-title mb-10">Settings</h3>
              <div className="flex items-center justify-between mb-3">
                <span className="ui-drawer-label">Columns</span>
                <button
                  type="button"
                  onClick={toggleSelectAllAnalyticsColumns}
                  className="flex items-center gap-1.5 text-[12.5px] text-black hover:text-[#0A0444]"
                >
                  <span className="h-3.5 w-3.5 rounded-[3px] bg-slate-500 flex items-center justify-center"><Minus className="h-2.5 w-2.5 text-white" strokeWidth={3} /></span>
                  Select All
                </button>
              </div>
              <div className="grid grid-cols-2 gap-x-6 gap-y-5">
                {pickableAnalyticsColumns.map(c => {
                  const isOn = analyticsVisibleColumns[c.key];
                  return (
                    <button
                      key={c.key}
                      type="button"
                      onClick={() => toggleAnalyticsColumn(c.key)}
                      className={`ui-drawer-chip ${isOn ? "ui-drawer-chip-on" : ""}`}
                    >
                      {c.label}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        </div>,
        document.body
      )}

      {/* Assign/Reshuffle Leads modal — pick one or more agents directly
          (Data Calling never assigns by property). Same modal for both
          flows; assignFlowMode picks the copy and the target lead set. */}
      {isAdmin && assignFlowMode && createPortal(
        <div className="fixed inset-0 z-[100] flex items-center justify-center p-4">
          <div className="fixed inset-0 bg-slate-900/40" onClick={closeAssignFlow} />
          <div className="relative bg-white rounded-[24px] shadow-[0_4px_4px_rgba(0,0,0,0.25)] w-full max-w-[400px] px-6 pt-8 pb-7">
            <div className="px-6 pb-3 border-b border-slate-200">
              <h3 className="text-[20px] font-bold text-black">
                {assignFlowMode === "reshuffle" ? "Reshuffle Leads" : "Assign Leads"}
              </h3>
            </div>
            <div className="px-6 pt-6 space-y-6">
              <p className="text-xs text-slate-500">
                {assignFlowMode === "reshuffle"
                  ? `Reshuffling ${flowTargetIds.length} assigned lead${flowTargetIds.length > 1 ? "s" : ""}.`
                  : `Assigning ${flowTargetIds.length} unassigned lead${flowTargetIds.length > 1 ? "s" : ""}.`}
              </p>

              {/* Select Assignee */}
              <div className="space-y-2">
                <label className="block text-[12.5px] font-bold text-black">
                  {assignFlowMode === "reshuffle" ? "Select Reshuffle Assignee" : "Select Assignee"}
                </label>
                <SearchableMultiSelect
                  variant="boxed"
                    className="disabled:!bg-[#E5E5E5] disabled:!opacity-100 [&_svg]:text-slate-900"
                  selected={assignSelectedAssigneeIds}
                  onChange={setAssignSelectedAssigneeIds}
                  options={eligibleAssignees.map(u => ({ value: u.id, label: u.name }))}
                  placeholder="Select Member"
                  searchPlaceholder="Search assignee..."
                />
                {assignSelectedAssigneeIds.length > 1 && (
                  <p className="text-[11px] text-slate-400">Leads will be split evenly between the {assignSelectedAssigneeIds.length} selected members.</p>
                )}
              </div>

              {!adminReshuffle && (
              <div className="space-y-2">
                <label htmlFor="dc-assign-note" className="block text-[12.5px] font-bold text-black">
                  Note <span className="text-red-600">*</span>
                </label>
                <textarea
                  id="dc-assign-note"
                  value={assignNote}
                  onChange={(e) => setAssignNote(e.target.value)}
                  rows={3}
                  maxLength={2000}
                  placeholder={assignFlowMode === "reshuffle" ? "Why are these leads being reshuffled? e.g. Agent on leave this week" : "Anything the agent should know? e.g. Call in the evening"}
                  className="w-full bg-white border border-slate-200 rounded-md shadow-md px-3 py-2 text-xs text-slate-800 resize-y focus:outline-none focus:border-[#0B1E6E]"
                />
                <p className="text-[11px] text-slate-400">Required. Saved as the lead&apos;s note and in its activity history.</p>
              </div>
              )}
              {assignError && <p className="text-[11px] text-red-600 font-semibold">{assignError}</p>}
            </div>
            <div className="flex items-center justify-end gap-3 px-6 pt-8">
              <button
                type="button"
                disabled={assignSubmitting}
                onClick={closeAssignFlow}
                className="ui-btn ui-btn-secondary sm:min-w-[110px] disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={!canConfirmAssign || assignSubmitting}
                onClick={confirmBulkAssign}
                className={`ui-btn ui-btn-primary sm:min-w-[110px] ${
 canConfirmAssign && !assignSubmitting ? " " : "!bg-[#B3B3B3] cursor-not-allowed"
 }`}
              >
                {assignSubmitting ? "Working…" : assignFlowMode === "reshuffle" ? "Reshuffle" : "Assign"}
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}

      {/* Set Property modal — tags the selected leads with one Data Calling
          property, or clears it. Never changes who has the lead. */}
      {canSetDataCallingProperty && setPropertyOpen && createPortal(
        <div className="fixed inset-0 z-[100] flex items-center justify-center p-4">
          <div className="fixed inset-0 bg-slate-900/40" onClick={() => { if (!setPropertySubmitting) setSetPropertyOpen(false); }} />
          <div className="relative bg-white rounded-2xl shadow-2xl w-full max-w-md">
            <div className="px-6 pt-6 pb-4 border-b border-slate-100">
              <h3 className="ui-title">Set Property</h3>
            </div>
            <div className="px-6 py-5 space-y-5">
              <p className="text-xs text-slate-500">
                Setting the Data Calling property on {selectedIds.size} lead{selectedIds.size === 1 ? "" : "s"}. Who the leads are assigned to stays the same.
              </p>
              <div className="space-y-1.5">
                <label className="block text-sm font-bold text-slate-800">Data Calling Property</label>
                <SearchableSelect
                  variant="field"
                  value={setPropertyId}
                  onChange={setSetPropertyId}
                  options={[
                    ...dataCallingProperties.map(p => ({ value: p.id, label: p.name })),
                    { value: PROPERTY_NOT_SET, label: "No property (remove)" }
                  ]}
                  placeholder="Select property"
                  searchPlaceholder="Search property..."
                />
              </div>
              {setPropertyError && <p className="text-[11px] text-red-600 font-semibold">{setPropertyError}</p>}
            </div>
            <div className="flex items-center justify-end gap-3 px-6 py-4 border-t border-slate-100">
              <button
                type="button"
                disabled={setPropertySubmitting}
                onClick={() => setSetPropertyOpen(false)}
                className="ui-btn ui-btn-secondary disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={!setPropertyId || setPropertySubmitting}
                onClick={confirmSetProperty}
                className={`ui-btn ui-btn-primary ${setPropertyId && !setPropertySubmitting ? "" : "bg-slate-300 cursor-not-allowed"}`}
              >
                {setPropertySubmitting ? "Working…" : "Set Property"}
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}

      {/* Individual lead view — same drawer the main admin dashboard uses,
          with the real, full 14-value Lead Status (Data Calling leads are
          ordinary leads once promoted, and even pre-promotion there's no
          reason to restrict their main status). Call Status itself (this
          page's real primary action) is edited via the row dropdown above,
          not inside this shared drawer — it knows nothing about
          Data Calling's independent field. */}
      <LeadDetailDrawer
        lead={selectedLead}
        isOpen={selectedLead !== null}
        onClose={() => setSelectedLead(null)}
        onUpdateStatus={updateLeadStatus}
      />

      {/* RNR needs a next-call date (scheduled via the same follow-up
          mechanism Call Back/Follow-up use elsewhere) and Connected needs a
          Qualified/Not Qualified sub-status — neither commits until this is
          filled in, so the row Status dropdown opens this instead of
          setting the status directly for those two. */}
      {/* Delete confirmation — same modal as the Leads page's delete */}
      {isAdmin && deleteTarget && createPortal(
        <div className="fixed inset-0 z-[150] flex items-center justify-center p-4">
          <div className="fixed inset-0 bg-slate-900/40" onClick={closeDeleteDialog} />
          <div className="relative bg-white rounded-2xl shadow-2xl w-full max-w-md">
            <div className="px-6 pt-6 pb-4 border-b border-slate-100">
              <h3 className="ui-title">{deleteTarget.ids.length === 1 ? "Delete Lead" : "Delete Leads"}</h3>
            </div>
            <div className="px-6 py-5 space-y-3">
              <p className="text-sm text-slate-700">
                {deleteTarget.ids.length === 1
                  ? `Permanently delete ${deleteTarget.name ? `"${deleteTarget.name}"` : "this lead"}? This cannot be undone.`
                  : deleteTarget.isAll
                    ? `Permanently delete all ${deleteTarget.ids.length} leads currently shown? This cannot be undone.`
                    : `Permanently delete ${deleteTarget.ids.length} selected leads? This cannot be undone.`}
              </p>
              <p className="text-[11px] text-slate-400">Qualified leads that are already in Leads are only removed from Data Calling — they stay in Leads.</p>
              {deleteTarget.ids.length > 1 && (
                <p className="text-[11px] text-slate-400">Leads with invoices cannot be deleted and will be skipped.</p>
              )}
              {deleteError && (
                <div className="p-2.5 bg-red-50 border border-red-100 text-[11px] text-red-700 rounded-xl font-bold flex items-center gap-2">
                  <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                  <span>{deleteError}</span>
                </div>
              )}
            </div>
            <div className="flex items-center justify-end gap-3 px-6 py-4 border-t border-slate-100">
              <button
                type="button"
                disabled={deleteSubmitting}
                onClick={closeDeleteDialog}
                className="ui-btn ui-btn-secondary disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={deleteSubmitting}
                onClick={confirmDelete}
                className="ui-btn ui-btn-danger disabled:bg-slate-300 disabled:cursor-not-allowed"
              >
                {deleteSubmitting ? "Deleting..." : "Delete"}
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}

      {callStatusModal}

      <UploadLeadsModal
        isOpen={isUploadLeadsOpen}
        onClose={() => setIsUploadLeadsOpen(false)}
        propertiesList={bulkUploadPropertiesList}
        agentsList={bulkUploadAgentsList}
        onSubmit={async (input) => {
          const result = await bulkImportLeads(input);
          setUploadSuccessMsg(
            `${result.created} lead${result.created === 1 ? "" : "s"} imported` +
              (result.duplicates > 0 ? `, ${result.duplicates} duplicate${result.duplicates === 1 ? "" : "s"} skipped` : "") +
              (result.restored > 0 ? `, ${result.restored} restored from previously-deleted leads` : "") +
              (result.skipped.length > 0 ? `, ${result.skipped.length} row${result.skipped.length === 1 ? "" : "s"} skipped` : "") +
              "."
          );
          setTimeout(() => setUploadSuccessMsg(""), 5000);
          return result;
        }}
      />
      </div>
    </div>
  );
}
