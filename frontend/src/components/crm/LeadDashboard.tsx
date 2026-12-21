"use client";

import React, { useState, useEffect, useRef, useMemo } from "react";
import { createPortal } from "react-dom";
import { useRouter, useSearchParams } from "next/navigation";
import { useApp, Lead, LeadStatus, mapApiLeadToFrontendLead } from "@/context/AppContext";
import { isMarketing, isViewOnly } from "@/lib/viewOnlyAccess";
import { useDialog } from "@/components/ui/DialogProvider";
import { isSuperAdminUser } from "@/lib/superAdmin";
import { Sliders, Sparkles, Plus, Check, ChevronDown, ChevronRight, Search, X, Minus, Download, RotateCcw, Users, Trash2, AlertTriangle, Building2, ClipboardList, Upload, GripVertical, CirclePlus, CircleMinus, ArrowLeft } from "lucide-react";
import { STATUS_OPTIONS, PICKABLE_STATUS_OPTIONS, frontendStatusToDbCode, withDeadLeadGate, nextStatusOptions } from "@/lib/leadStatusMapping";
import { type LeadSummaryStats } from "@/lib/leadSummaryStats";
import { FROM_NOTIFICATIONS_PARAM, FROM_NOTIFICATIONS_VALUE } from "@/lib/reportDetail";
import { apiListLeadsPage, apiExportLeads, apiGetLead, apiGetLeadStats, apiGetLeadAnalyticsStats, apiGetDistinctCampaigns, apiDeleteLead, apiBulkDeleteLeads, apiBulkReassignLeads, apiBulkSetLeadProperty, apiSetLeadProperty, apiSearchLeadsByPhones, apiGetLeadAnalyticsPropertyStats, apiGetRnrCallAverages, type LeadListFilters, type AgentAnalyticsStats, type PropertyAnalyticsStats } from "@/lib/apiClient";
import { useServerLeadList } from "@/lib/useServerLeadList";
import { PlatformLabel } from "@/components/icons/ContactIcons";
import { CollapsibleCell } from "@/components/ui/ExpandChevron";
import { isPhoneLayout } from "@/lib/viewport";
import { dateRangeLabel } from "@/lib/dateRangeLabel";
import { openOnRowClick, LEAD_ROW_CLASS } from "@/lib/rowClick";
import { canTriggerLeadCall, triggerLeadCall, triggerLeadWhatsApp } from "@/lib/callTrigger";
import { LineSkeleton, TableRowsSkeleton } from "@/components/ui/Skeletons";
import Tooltip from "@/components/ui/Tooltip";
import { SearchableMultiSelect, SearchableSelect } from "@/components/ui/SearchableDropdown";
import { canChangeLeadStatus, canUploadLeads, eligibleAssignees, isUnassignedLead, splitEvenly, uploadAssignableUsers, STATUS_LOCKED_HINT } from "@/lib/leadAssignment";
import DateRangePicker, { type DateRangeValue, todayIso } from "@/components/ui/DateRangePicker";
import DateRangeSelect from "@/components/ui/DateRangeSelect";
import TablePagination, { usePagination } from "@/components/ui/TablePagination";
import AddLeadModal, { type BulkLeadUploadSubmitInput, type BulkLeadUploadSubmitResult } from "./AddLeadModal";
import LeadDetailDrawer from "./LeadDetailDrawer";
import LeadDrillDownPanel from "./LeadDrillDownPanel";
import LeadScheduleModal from "./LeadScheduleModal";
import { useLeadStatusScheduler } from "@/lib/leadScheduler";
import { DateTimeLines, dateTimeParts } from "@/components/ui/DateTimeLines";
import { nextCallFor } from "@/lib/followups";
import NextCallCell from "./NextCallCell";
import LeadNoteCell from "./LeadNoteCell";
import LeadRowActionsMenu from "./LeadRowActionsMenu";
import { maskPhone, maskEmail } from "@/lib/maskPII";
import { DateSortButton, type SortDir } from "@/components/ui/DateSortButton";
import { useLiveRefresh } from "@/lib/useLiveRefresh";
import { useBackgroundRefresh } from "@/lib/liveRefresh";
import MissedCountBadge from "@/components/crm/MissedCountBadge";
import { QUALIFIED_STATUS_FILTER, UNQUALIFIED_STATUS_FILTER } from "@/lib/qualifiedLeads";
import SettingsButton from "@/components/ui/SettingsButton";
import { presetBounds, presetForPickedRange, type DateBounds, type DatePreset } from "@/lib/datePresets";

// The admin leads table's togglable columns (beyond the always-shown Lead
// Name/Email/Assigned To) — driven by the Filter panel's Settings modal.
// "Ad Set Name" and "Property Match" have no real backing field on Lead yet
// (no ad-set-level ingestion, no property-match scoring anywhere in the app),
// so their cells honestly render "—" for every row rather than inventing data.
type AdminColumnKey =
  | "email" | "assignedTo"
  | "date" | "property" | "reassignedTo" | "source"
  | "status" | "nextCallDate" | "actions" | "adSetName" | "campaign"
  | "notes" | "propertyMatch";

const ADMIN_COLUMNS: { key: AdminColumnKey; label: string; width: number }[] = [
  { key: "email", label: "Email", width: 180 },
  { key: "assignedTo", label: "Assigned To", width: 160 },
  { key: "date", label: "Date", width: 130 },
  { key: "property", label: "Property", width: 170 },
  { key: "reassignedTo", label: "Reassign From", width: 160 },
  { key: "source", label: "Source", width: 170 },
  { key: "status", label: "Status", width: 150 },
  { key: "nextCallDate", label: "Next Call Date", width: 130 },
  { key: "actions", label: "Actions", width: 120 },
  { key: "adSetName", label: "Ad Set Name", width: 170 },
  { key: "campaign", label: "Campaign", width: 170 },
  { key: "notes", label: "Notes", width: 240 },
  { key: "propertyMatch", label: "Property Match", width: 140 }
];

const ADMIN_DEFAULT_VISIBLE_COLUMNS: Record<AdminColumnKey, boolean> = {
  email: true, assignedTo: true,
  date: true, property: false, reassignedTo: false, source: false,
  status: true, nextCallDate: true, actions: false, adSetName: false, campaign: true,
  notes: true, propertyMatch: false
};

// Every number (and the manager/team-member name) in the Leads Analytics
// breakdown table drills into the Leads tab pre-filtered to exactly the
// leads that number represents — this is the shared clickable-cell look.
function StatCell({ value, onClick, className = "" }: { value: string | number; onClick: () => void; className?: string }) {
  return (
    <button type="button" onClick={onClick} className={`hover:underline hover:text-[#0B1E6E] transition-colors text-left ${className}`}>
      {value}
    </button>
  );
}

// Client-side pagination for a list rendered inside another row (e.g. a
// manager's expanded team) — each instance keeps its own page state, so
// every expanded manager pages independently.
function PaginatedSubList<T>({ items, rowLabel, children }: { items: T[]; rowLabel: string; children: (pageRows: T[]) => React.ReactNode }) {
  const { pageRows, paginationProps } = usePagination(items, 10);
  return (
    <>
      {children(pageRows)}
      {/* A team that fits on one page needs no footer. */}
      {items.length > 10 && <TablePagination {...paginationProps} rowLabel={rowLabel} className="!px-0 !pb-0" />}
    </>
  );
}

// The same lead-quality categorization used by the stat cards up top,
// pulled out to module scope so both the per-agent breakdown math and the
// drill-down click handlers (which need to set the Leads tab's status
// filter to "whichever statuses this number represents") share one
// definition instead of drifting apart.
// The one qualified / unqualified rule (lib/qualifiedLeads.ts) — drill-downs use its markers.
const UNQUALIFIED_STATUSES = [UNQUALIFIED_STATUS_FILTER];
const SITE_VISIT_STATUSES: LeadStatus[] = ["Site Visit Scheduled", "Site Visit Done"];

// The Leads Analytics per-agent table's togglable columns — Member Name
// itself stays pinned (same role as Lead Name in the Leads table), the rest
// are driven by the same Filter panel, switched to this set while that tab
// is active. "Team Total Leads" only applies to top-level Manager rows
// (self + every direct report's total) — the nested Team Member sub-table
// skips it since a leaf member's team total is just their own total.
type AnalyticsColumnKey = "teamTotal" | "total" | "qualified" | "unqualified" | "siteVisits" | "qlPct" | "ql2svPct";

const ANALYTICS_COLUMNS: { key: AnalyticsColumnKey; label: string }[] = [
  { key: "teamTotal", label: "Team Total Leads" },
  { key: "total", label: "Total Leads Assigned" },
  { key: "qualified", label: "Qualified Leads" },
  { key: "unqualified", label: "Unqualified Leads" },
  { key: "siteVisits", label: "Site Visit Leads" },
  { key: "qlPct", label: "QL's %age" },
  { key: "ql2svPct", label: "QL2SV %age" }
];

const ANALYTICS_DEFAULT_VISIBLE_COLUMNS: Record<AnalyticsColumnKey, boolean> = {
  teamTotal: false, total: true, qualified: true, unqualified: true, siteVisits: true, qlPct: true, ql2svPct: true
};
// The Property card's columns — same as the member table's, minus the team-only one.
const PROPERTY_COLUMN_KEYS = ["total", "qualified", "unqualified", "siteVisits", "qlPct", "ql2svPct"] as const;

export default function LeadDashboard() {
  const {
    leads,
    addLead,
    updateLeadStatus,
    editLead,
    currentUser,
    properties,
    users,
    reassignLead,
    isDataLoading,
    leadsChangedSignal,
    removeLeadsLocally,
    recordCallEnded,
    recordWhatsAppOpened,
    bulkImportLeads
  } = useApp();
  const { toast, prompt: promptDialog } = useDialog();

  const router = useRouter();
  const searchParams = useSearchParams();

  // Drawer / Modals State
  const [selectedLead, setSelectedLead] = useState<Lead | null>(null);
  const [isAddOpen, setIsAddOpen] = useState(false);
  const [successMsg, setSuccessMsg] = useState("");

  // Deep-link support: notifications route here with ?openLead=<id> to jump
  // straight to a lead — fetched directly by id (a 404 means deleted or no
  // longer visible to this user, same silent-no-op as before) instead of
  // scanning the bulk leads array.
  // Opened from a notification: closing that lead's panel goes to the CRM
  // Dashboard instead of leaving them on the Leads page.
  const closeLeadToDashboard = useRef(false);
  useEffect(() => {
    const openLeadId = searchParams.get("openLead");
    if (openLeadId) {
      closeLeadToDashboard.current = searchParams.get(FROM_NOTIFICATIONS_PARAM) === FROM_NOTIFICATIONS_VALUE;
      apiGetLead(openLeadId)
        .then(row => setSelectedLead(mapApiLeadToFrontendLead(row)))
        .catch(() => { closeLeadToDashboard.current = false; /* not found / not visible to this user — no-op, same as before */ });
      router.replace("/dashboard/crm");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams]);

  // Scoping check: is the current user a Sales Member?
  const isSalesMember = currentUser?.role_type === "Member" && currentUser?.role !== "ADMIN";
  const isManager = currentUser?.role_type === "Manager" && currentUser?.role !== "ADMIN";
  // Admin-only UI within the (now shared) Leads console — the top Campaigns
  // quick-filter stays admin-exclusive; a Sales Member gets the same Leads
  // table and stat bar without it.
  // Marketing / HR get the admin's page too, minus everything that changes a
  // lead (upload, delete, status, notes, property; HR can't assign either).
  const viewOnly = isViewOnly(currentUser);
  const isAdmin = currentUser?.role === "ADMIN" || viewOnly;
  // Campaign names (Campaigns filters, Campaign column) are shown only to
  // people Tech Admin gave "View campaigns in Reports" (Settings → Manage
  // Users → Access Control) — same switch as the Reports pages. Tech Admin
  // always has it (server sends can_view_campaigns = true for them).
  const canSeeCampaigns = !!currentUser?.canViewCampaigns;
  // Lead property editing (single + bulk) and the bulk phone-number search
  // are Super-Admin-only among admins — every other admin is blocked, per
  // explicit product decision. Managers are unaffected (unconditional for
  // single-lead edit, toggle-gated for bulk — see canBulkChangeProperty).
  const isSuperAdmin = isSuperAdminUser(currentUser?.email);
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
  // The Leads Analytics tab (and its "View Detailed Analytics" links) is
  // the one piece of this admin-only UI a Manager also gets — now safe to
  // show, since (2026-10-09) a Manager's `scopedLeads` below is restricted
  // to their own team, same as everywhere else on this page: the breakdown
  // can't expose any lead a Manager couldn't already see on the plain
  // Leads tab. See project_crm_role_based_lead_scoping memory.
  const canViewLeadsAnalytics = isAdmin || currentUser?.role_type === "Manager";
  // Bulk select + Assign/Reshuffle (same workflow as Data Calling) — Admin,
  // Marketing and Manager only; who they can pick is scoped in lib/leadAssignment.ts.
  const canBulkAssign = (isAdmin && !viewOnly) || isMarketing(currentUser) || currentUser?.role_type === "Manager";
  // Bulk "Change Property" — Super Admin always (every other admin is
  // blocked); a Manager needs the Access Control toggle (Settings > Manage
  // Users, Super Admin only), off by default. The server re-checks this
  // independently (leads.service.ts's assertBulkPropertyChangeAllowed),
  // this just hides the button.
  const canBulkChangeProperty = isSuperAdmin || (!viewOnly && !!currentUser?.canBulkChangeLeadProperty);

  // Data scoping based on role. The backend's own GET /api/v1/leads already
  // restricts what a sales Member/Manager's session ever receives (see
  // leads.service.ts's scopeForCaller) — this client-side pass is a second,
  // defense-in-depth layer (and covers any locally-seeded/demo leads that
  // never went through that endpoint), not the real security boundary.
  const myTeamNames = isManager && currentUser
    ? new Set([currentUser.name, ...users.filter(u => u.managerId === currentUser.id).map(u => u.name)])
    : null;
  const scopedLeads = leads.filter(l => {
    if (isSalesMember) {
      return l.assignedAgent.toLowerCase() === currentUser?.name.toLowerCase();
    }
    if (myTeamNames) {
      return myTeamNames.has(l.assignedAgent);
    }
    return true;
  });

  const today = new Date();
  const todayStr = today.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });

  // Extract properties lists for Bulk Upload assignments
  const propertiesList = properties.map(p => p.name);
  // Real sales roster (agents + managers/TLs), not a hardcoded seed-data
  // snapshot — matches the same department === "SALES" scoping already used
  // for the Properties team-member picker.
  // A manager only ever deals with themselves and their direct reports, so
  // every agent picker/filter on this page (Assigned To, analytics Member,
  // per-agent rows) is limited to that team for them.
  const agentsList = users
    .filter(u => u.department === "SALES" && u.status !== "INACTIVE")
    .filter(u => !myTeamNames || myTeamNames.has(u.name))
    .map(u => u.name);

  // Booked only starts the Sales PNL approval — no deal value is asked here;
  // the agreement value is entered later when the booking is created.
  const handleUpdateLeadStatus = async (leadId: string, status: LeadStatus) => {
    await updateLeadStatus(leadId, status);
    setServerLeads(prev => prev.map(l => (l.id === leadId ? { ...l, status } : l)));

    // Update the drawer only if it still shows this lead (another may be open by the time the server answers).
    setSelectedLead(prev => (prev?.id === leadId ? { ...prev, status } : prev));

    setSuccessMsg(`Status updated to: ${status}`);
    setTimeout(() => setSuccessMsg(""), 3000);
  };

  // RNR/Call Back/Followup/Site Visit Scheduled are gated behind a
  // blocking popup (LeadScheduleModal below) before handleUpdateLeadStatus
  // actually runs — every other status still commits immediately.
  const statusScheduler = useLeadStatusScheduler(handleUpdateLeadStatus);

  // Per-row Status editor cell — the shared searchable single-select (the
  // full status list runs ~18 options deep). Shared by the main Leads table
  // and the Analytics drilldown table.
  // Clicking anywhere on a row opens the lead, except on the row's own controls
  // (checkbox, status dropdown, WhatsApp/Call/Delete) or while selecting text.
  // React events from portaled dropdown panels still bubble here, so anything
  // outside the row's own DOM is ignored too.
  const handleLeadRowClick = (e: React.MouseEvent<HTMLTableRowElement>, lead: Lead) => {
    const target = e.target as HTMLElement;
    if (!e.currentTarget.contains(target)) return;
    if (target.closest("button, a, input, select, textarea, label, [role='button'], [role='combobox'], [role='listbox']")) return;
    if (window.getSelection()?.toString()) return;
    setSelectedLead(lead);
  };

  const renderStatusCell = (l: Lead) => {
    // Owner, the owner's manager (their team's leads) or an admin — same
    // rule the server enforces; every change lands in Activity History.
    if (!canChangeLeadStatus(l, currentUser, users)) {
      return <span className={phoneLayout ? "inline-block rounded-xl bg-slate-100 px-2 py-1.5 text-[11px] font-semibold text-slate-600" : "inline-block max-w-[110px] text-[11px] text-slate-700"} title={STATUS_LOCKED_HINT}>{l.status}</span>;
    }
    // Only statuses the transition matrix allows from this lead's current
    // one are offered — e.g. Site Visit Done only shows once the lead is on
    // Site Visit Scheduled (or Different Location), not from every status.
    // The backend re-enforces this independently (leadStatusTransitions.ts).
    const allOptions = [l.status, ...nextStatusOptions(l.status, isAdmin).map(c => c.status)];
    return (
      <SearchableSelect
        variant="inline"
        options={withDeadLeadGate(allOptions, l, isAdmin)}
        value={l.status}
        onChange={(v) => statusScheduler.requestChange(l, v as LeadStatus)}
        searchPlaceholder="Search status..."
        panelWidth={176}
        className={phoneLayout ? "max-w-full rounded-xl bg-blue-50 px-2 py-1.5 text-[11px] font-semibold text-blue-600 [&_svg]:h-3 [&_svg]:w-3" : "max-w-[110px] text-[11px] text-slate-700"}
      />
    );
  };

  // Property cell: the Super Admin and any manager can link, change or
  // clear a lead's property (every other admin is blocked — see
  // leads.service.ts's setLeadProperty); the server logs every change in
  // Activity History.
  const NO_PROPERTY = "Not set";
  const canAssignProperty = isSuperAdmin || isManager;
  const handlePropertyChange = async (l: Lead, name: string) => {
    if (name === (l.property || NO_PROPERTY)) return;
    const propertyId = name === NO_PROPERTY ? null : properties.find(p => p.name === name)?.id ?? null;
    try {
      const updated = mapApiLeadToFrontendLead(await apiSetLeadProperty(l.id, propertyId));
      setServerLeads(prev => prev.map(r => (r.id === l.id ? { ...r, ...updated } : r)));
      toast(propertyId ? `Property set to ${name}.` : "Property removed.", "success");
    } catch (err) {
      toast(err instanceof Error ? err.message : "Could not change the property. Please try again.", "error");
    }
  };

  const handleAddManualLead = async (data: {
    name: string;
    phone: string;
    email: string;
    agent: string;
    source: string;
    property: string;
    note: string;
    status?: LeadStatus;
  }) => {
    const res = await addLead({
      name: data.name,
      phone: data.phone,
      email: data.email,
      assignedAgent: data.agent,
      // The chosen Source (Meta Ads, Google Ads, …) is the lead's source — it
      // used to be saved as its campaign, leaving source empty ("—" in Reports).
      source: data.source,
      property: data.property || undefined,
      initialStatus: data.status,
      initialNote: data.note,
      leadScore: 85,
      createdAtStr: new Date().toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" })
    });

    if (res.success) {
      setIsAddOpen(false);
      setSuccessMsg(`Successfully ingested lead for: ${data.name}`);
      setTimeout(() => setSuccessMsg(""), 4000);
    } else {
      toast(`Ingestion failed: ${res.error}`, "error");
    }
    return res.success;
  };

  // Real bulk-import now — this used to inject 3 hardcoded fake leads
  // (Rohit Sharma, Virat Kohli, Jasprit Bumrah) into the database on every
  // click regardless of the uploaded file, then claim success. A real
  // `source` (not "Bulk Upload") is what keeps these leads out of Data
  // Calling and inside the normal CRM Leads pipeline — see
  // leads.service.ts's bulkImportLeads. The modal shows its own result
  // screen, so this just forwards the call and lets it render that.
  const handleAddBulkLeads = async (input: BulkLeadUploadSubmitInput): Promise<BulkLeadUploadSubmitResult> => {
    return bulkImportLeads({
      source: input.source,
      assignmentMode: input.assignmentMode,
      propertyId: input.propertyId,
      agentIds: input.agentIds,
      leads: input.leads
    });
  };

  // ===========================================================================
  // The Leads console below is shared by every role — scopedLeads already
  // restricts a Sales Member to their own leads (see isSalesMember above),
  // so the same JSX/table is safe to render for anyone; there's no per-row
  // destructive/admin-only action in here to gate. The Leads Analytics tab,
  // the top Campaigns quick-filter stays admin-only (isAdmin, below);
  // Leads Analytics and "View Detailed Analytics" are canViewLeadsAnalytics
  // (Admin or Manager).
  // ===========================================================================

  // Initialized from the URL's ?tab= param (if present) so a refresh/bookmark
  // while on Leads Analytics reopens on that tab, and kept in sync below so
  // the shared page header (getActiveTabName in the app layout) can show
  // "Leads Analytics" instead of always "Leads". Only Admin/Manager can ever
  // reach "analytics" — a Sales Member stays pinned to "leads" even if an
  // old ?tab=analytics link is opened.
  const [adminTab, setAdminTab] = useState<"leads" | "analytics">(
    () => (canViewLeadsAnalytics && searchParams.get("tab") === "analytics" ? "analytics" : "leads")
  );

  useEffect(() => {
    const params = new URLSearchParams(searchParams.toString());
    if (adminTab === "analytics") params.set("tab", "analytics");
    else params.delete("tab");
    // Leaving the analytics tab also leaves its lead-list page.
    if (adminTab !== "analytics") params.delete("drill");
    const query = params.toString();
    router.replace(`/dashboard/crm${query ? `?${query}` : ""}`, { scroll: false });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [adminTab]);
  // Opens on All Time so Total Leads shows every lead (narrow with the picker).
  const [adminDateRange, setAdminDateRange] = useState<"today" | "yesterday" | "week" | "month" | "all" | "custom">("all");
  // Applied range from the calendar badge (DateRangePicker) — an alternative
  // to the preset Today/Yesterday/Week/Month/All buckets; only used while
  // adminDateRange === "custom".
  const [adminCustomRange, setAdminCustomRange] = useState<DateRangeValue | null>(null);
  // Stat card selection. Sales agents (non-admin): filters the main leads
  // table below. Admins: opens the drill-down panel under the cards instead
  // (adminDrillMetric), same as the CRM Dashboard, leaving the table unfiltered.
  const [adminMetric, setAdminMetric] = useState<string | null>(null);
  const [adminDrillMetric, setAdminDrillMetric] = useState<string | null>(null);
  const [adminSearch, setAdminSearch] = useState("");
  const [adminSearchOpen, setAdminSearchOpen] = useState(false);
  // Column-header filters (Assigned To / Status / Campaign). adminCampaignFilter
  // is also driven by the top "Campaigns" quick-filter (next to Upload Leads),
  // which lists the same campaigns grouped by ad platform.
  const [adminStatusFilter, setAdminStatusFilter] = useState<string[]>([]);
  const [adminAssignedFilter, setAdminAssignedFilter] = useState<string[]>([]);
  const [adminCampaignFilter, setAdminCampaignFilter] = useState<string[]>([]);
  // Source column's own filter — a flat 3-way platform bucket (Meta/Google/
  // Data), not the individual-campaign picker above. Expanded into real
  // campaign/source values (via SOURCE_PLATFORM_VALUES below) and unioned
  // into the same `campaign` server filter adminCampaignFilter already
  // uses, so picking "Meta" here shows every Meta lead in one click instead
  // of checking each individual Meta campaign by hand.
  const [adminSourcePlatformFilter, setAdminSourcePlatformFilter] = useState<string[]>([]);
  // Property column-header filter (by name; sent to the server as ids).
  const [adminPropertyFilter, setAdminPropertyFilter] = useState<string[]>([]);
  const [adminPage, setAdminPage] = useState(1);
  // Date column sort (DateSortButton); undefined = the normal order.
  const [adminSortDir, setAdminSortDir] = useState<SortDir | undefined>(undefined);
  const [adminRowsPerPage, setAdminRowsPerPage] = useState(10);
  // Admin-only bulk phone-number search — a real filter on this same table
  // (see the fetch effect below), exclusive with the filters above while
  // active. Declared here (not alongside the rest of its own UI state
  // further down) since the fetch effect needs it before that point.
  const [adminPhoneFilter, setAdminPhoneFilter] = useState<string[] | null>(null);
  const [phoneFilterNotFound, setPhoneFilterNotFound] = useState<string[]>([]);
  const [showPhoneFilterNotFound, setShowPhoneFilterNotFound] = useState(false);

  // ---- Server-paginated Leads tab data (real fetch-per-page, not the old
  // "load every lead into the browser" pattern) ----
  // The table's own rows + stat cards are fetched directly from the server
  // for exactly the current page/filters, instead of deriving from the full
  // `leads` array AppContext still bulk-loads for other consumers (Reports,
  // Analytics, Data Calling, Dashboards) that genuinely need the whole
  // dataset for their own cross-lead aggregations — that full-load stays
  // for now (a separate, larger piece of work), this just stops the admin
  // Leads LIST specifically from needing or exposing it.
  const [serverLeads, setServerLeads] = useState<Lead[]>([]);
  const [serverTotalCount, setServerTotalCount] = useState(0);
  const [serverLeadsLoading, setServerLeadsLoading] = useState(true);
  const [serverStats, setServerStats] = useState<LeadSummaryStats | null>(null);
  // Bumped after a delete to re-run the list + stats fetch with unchanged filters.
  const [leadsRefreshKey, setLeadsRefreshKey] = useState(0);
  // Search fires on every keystroke locally but is debounced before it
  // becomes a real network request — otherwise every character typed would
  // fire its own full server round trip.
  const [debouncedAdminSearch, setDebouncedAdminSearch] = useState("");
  useEffect(() => {
    const t = setTimeout(() => setDebouncedAdminSearch(adminSearch.trim()), 350);
    return () => clearTimeout(t);
  }, [adminSearch]);

  // Plain YYYY-MM-DD bounds for whichever date-range preset is active —
  // the server does the actual comparison, this just emits the dates.
  // Shared by the admin Leads tab's own date range and the Analytics tab's
  // (called directly with analyticsDateRange/analyticsCustomRange below) —
  // same preset semantics, different state.
  const dateRangeToServerBounds = (
    range: DatePreset,
    customRange: { start: string; end: string } | null,
    refNow: Date
  ): DateBounds => presetBounds(range, customRange, refNow);
  const adminServerDateBounds = (): { dateFrom?: string; dateTo?: string } =>
    dateRangeToServerBounds(adminDateRange, adminCustomRange, today);

  // Non-admin's stat-card quick-filter (adminMetric) maps onto the same
  // server status filter rather than a separate client-side predicate — see
  // adminMetricPredicate below for the equivalent labels.
  const ADMIN_METRIC_TO_STATUS: Record<string, LeadStatus> = {
    new: "New Lead", rnr: "RNR", callbacks: "Call Back", followups: "Followup",
    sitevisit_sched: "Site Visit Scheduled", sitevisit_done: "Site Visit Done",
    low_budget: "Low Budget", other_requirement: "Other requirement"
  };

  // Real distinct campaign names (server-scoped the same way scopedLeads
  // was client-side) — shared by this tab's own Campaigns dropdown and the
  // Analytics tab's identical one below, fetched once instead of scanning
  // the bulk leads array twice.
  const [distinctCampaigns, setDistinctCampaigns] = useState<string[]>([]);
  useEffect(() => {
    if (!canSeeCampaigns) { setDistinctCampaigns([]); return; }
    let cancelled = false;
    apiGetDistinctCampaigns({})
      .then(result => { if (!cancelled) setDistinctCampaigns(result); })
      .catch(() => { if (!cancelled) setDistinctCampaigns([]); });
    return () => { cancelled = true; };
  }, [canSeeCampaigns]);
  const adminCampaignsList = distinctCampaigns;

  // Source column's filter — the fixed 3-way bucket shown as icons in the
  // Source column itself (Meta / Google / Data, by the lead's own source —
  // see buildAdminServerFilters' sourceBucket).
  const SOURCE_PLATFORM_OPTIONS = ["Meta", "Google", "Data"];

  const buildAdminServerFilters = (): LeadListFilters => {
    const { dateFrom, dateTo } = adminServerDateBounds();
    const statusCodes = new Set<string>();
    if (!isAdmin && adminMetric && adminMetric !== "total") {
      const mappedStatus = ADMIN_METRIC_TO_STATUS[adminMetric];
      const code = mappedStatus && frontendStatusToDbCode(mappedStatus);
      if (code) statusCodes.add(code);
    }
    adminStatusFilter.forEach(s => {
      const code = frontendStatusToDbCode(s as LeadStatus);
      if (code) statusCodes.add(code);
    });
    // Assigned-agent filter is tracked by display name (matches the
    // dropdown's existing options, sourced from the same name strings
    // leads already carry) — resolved to the real id the API needs via the
    // user roster already loaded in context.
    if (adminAssignedFilter.includes("Unassigned")) statusCodes.add("UNASSIGNED");
    const nameToId = new Map(users.map(u => [u.name, u.id] as const));
    const assignedAgentIds = adminAssignedFilter
      .map(name => nameToId.get(name))
      .filter((id): id is string => !!id);
    const propertyIds = properties.filter(p => adminPropertyFilter.includes(p.name)).map(p => p.id);
    // The Source column's filter goes by the lead's own source (Meta / Google
    // / Data) — the same thing the column's icon shows, and the server's
    // LEAD_SOURCE_BUCKET_SQL. It used to guess from campaign NAMES, which
    // missed most campaigns ("ManaTRL_Aj_Campaign" is a Meta campaign), and
    // when none matched the filter was dropped altogether.
    const sourceBuckets = adminSourcePlatformFilter
      .map(p => (p === "Meta" ? "META" : p === "Google" ? "GOOGLE" : p === "Data" ? "DATA" : null))
      .filter((b): b is "META" | "GOOGLE" | "DATA" => !!b);
    return {
      status: statusCodes.size > 0 ? Array.from(statusCodes) : undefined,
      assignedAgentId: assignedAgentIds.length > 0 ? assignedAgentIds : undefined,
      campaign: adminCampaignFilter.length > 0 ? adminCampaignFilter : undefined,
      sourceBucket: sourceBuckets.length > 0 ? sourceBuckets : undefined,
      propertyId: propertyIds.length > 0 ? propertyIds : undefined,
      noProperty: adminPropertyFilter.includes(NO_PROPERTY) || undefined,
      dateFrom,
      dateTo,
      search: debouncedAdminSearch || undefined,
      // Data Calling leads stay on the Data Calling page until qualified.
      excludeBulkUpload: true
    };
  };

  const adminServerFiltersKey = JSON.stringify(buildAdminServerFilters());
  const mainTableLiveRefresh = useBackgroundRefresh(leadsChangedSignal);
  // Other people's changes, live (lib/liveRefresh.ts).
  const { liveVersion: leadsLive } = useLiveRefresh("leads");

  useEffect(() => {
    // A live update (leadsChangedSignal) refreshes quietly — no loading state.
    const background = mainTableLiveRefresh.isBackground();
    if (adminTab !== "leads") return;
    let cancelled = false;
    if (!background) setServerLeadsLoading(true);

    // Phone-number search is a real filter on this same table, exclusive
    // with every other filter below (the search-by-phones endpoint doesn't
    // combine with status/property/etc.) — see the banner above the table
    // and runPhoneSearch, which sets adminPhoneFilter instead of opening a
    // popup result list.
    if (adminPhoneFilter) {
      apiSearchLeadsByPhones(adminPhoneFilter, adminPage, adminRowsPerPage)
        .then((result) => {
          if (cancelled) return;
          setServerLeads(result.matched.map(mapApiLeadToFrontendLead));
          setServerTotalCount(result.totalCount);
          setPhoneFilterNotFound(result.notFound);
        })
        .catch((err) => {
          if (!cancelled) console.error("Could not run the phone number search:", err);
        })
        .finally(() => {
          if (!cancelled) setServerLeadsLoading(false);
        });
      return () => { cancelled = true; };
    }

    const filters = buildAdminServerFilters();
    // Wait a moment before loading, so ticking several campaigns/statuses in
    // a row sends one request pair for the final selection instead of a
    // burst (which on phones could trip the rate limit / drop the connection).
    const timer = setTimeout(() => {
      Promise.all([
        apiListLeadsPage(adminPage, adminRowsPerPage, { ...filters, sortDir: adminSortDir }, true),
        apiGetLeadStats(filters)
      ])
        .then(([pageResult, stats]) => {
          if (cancelled) return;
          setServerLeads(pageResult.rows.map(mapApiLeadToFrontendLead));
          setServerTotalCount(pageResult.totalCount);
          setServerStats(stats);
        })
        .catch((err) => {
          if (!cancelled) console.error("Could not load the leads list page:", err);
        })
        .finally(() => {
          if (!cancelled) setServerLeadsLoading(false);
        });
    }, 300);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
    // adminServerFiltersKey captures every filter input in one stable string
    // so this effect re-fires exactly when a real filter value changes,
    // without needing every individual filter piece listed separately.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [adminTab, adminPage, adminRowsPerPage, adminServerFiltersKey, adminSortDir, leadsRefreshKey, leadsChangedSignal, adminPhoneFilter]);

  // Filter button → Settings panel for which table columns are shown — both
  // roles get the full-height right-docked drawer (same pattern as the lead
  // quick-view drawer elsewhere in this app); a Sales Member/Manager's
  // column buttons render in the boxed style of the admin Campaigns filter
  // (a bordered box with a navy left accent) instead of admin's plain
  // left-strip style, since they only ever see the Leads columns list.
  const [isColumnsSettingsOpen, setIsColumnsSettingsOpen] = useState(false);

  // Leads Analytics tab's own toolbar — a fully independent set of filters
  // (date range, member, property, campaign) from the Leads tab's, so
  // switching tabs never silently changes what the other tab is scoped to.
  const [analyticsDateRange, setAnalyticsDateRange] = useState<"today" | "yesterday" | "week" | "month" | "all" | "custom">("month");
  const [analyticsCustomRange, setAnalyticsCustomRange] = useState<DateRangeValue | null>(null);

  const [analyticsMemberFilter, setAnalyticsMemberFilter] = useState<string[]>([]);
  const [analyticsPropertyFilter, setAnalyticsPropertyFilter] = useState<string[]>([]);
  const [analyticsCampaignFilter, setAnalyticsCampaignFilter] = useState<string[]>([]);

  const [analyticsPage, setAnalyticsPage] = useState(1);
  const [analyticsRowsPerPage, setAnalyticsRowsPerPage] = useState(100);
  const [rnrSearch, setRnrSearch] = useState("");
  const [expandedManagers, setExpandedManagers] = useState<Set<string>>(new Set());

  const toggleManagerExpand = (agentName: string) => {
    setExpandedManagers(prev => {
      const next = new Set(prev);
      if (next.has(agentName)) next.delete(agentName); else next.add(agentName);
      return next;
    });
  };

  const [analyticsManagerSearchOpen, setAnalyticsManagerSearchOpen] = useState(false);
  const [analyticsManagerSearch, setAnalyticsManagerSearch] = useState("");

  // Every clickable number/name in the breakdown table opens a real drill-down
  // card right there on the Analytics tab (not a tab switch — the admin stays
  // in context) showing exactly the real Lead rows that number represents:
  // who it's assigned to (a manager's whole team, or a single person) and,
  // for the qualified/unqualified/site-visit columns, which real statuses
  // make up that category (statusScope === null means no status filter —
  // "all" leads for that scope).
  // Real server rows for the clicked manager/agent's number (status codes +
  // the Analytics toolbar's own date/property/campaign/member filters) —
  // discrete page-by-page pagination (same pattern as LeadDrillDownPanel),
  // not the old continuous scroll-spy, which needed every row mounted at
  // once and risked undercounting a busy agent/team's real total.
  // What was clicked (who / which statuses / which property); its lead-list
  // filters are worked out live below, so the list page's own date /
  // property / campaign controls keep applying to it.
  const [analyticsDrilldown, setAnalyticsDrilldown] = useState<{
    title: string;
    names: string[] | null; // null = every member (still narrowed by the Member filter)
    statusScope: string[] | null;
    property?: string | null; // a Property card row: its id, or null = no property
  } | null>(null);
  const [drilldownSearchOpen, setDrilldownSearchOpen] = useState(false);
  // Column dropdowns on that list (Status / Assigned To / Campaign) — they
  // only narrow the clicked number's own leads, never widen them.
  const [drilldownStatusPick, setDrilldownStatusPick] = useState<string[]>([]);
  const [drilldownAssignedPick, setDrilldownAssignedPick] = useState<string[]>([]);
  const [drilldownCampaignPick, setDrilldownCampaignPick] = useState<string[]>([]);

  // The lead list is its own page: opening it adds ?drill=1 to the address,
  // so the browser's Back button (or the page's Back link) returns here.
  const drillParams = (drill: boolean) => {
    const params = new URLSearchParams(searchParams.toString());
    if (drill) params.set("drill", "1");
    else params.delete("drill");
    const query = params.toString();
    return `/dashboard/crm${query ? `?${query}` : ""}`;
  };
  const openAnalyticsDrilldown = (assignedNames: string[] | null, statusScope: string[] | null, title: string, property?: string | null) => {
    setAnalyticsDrilldown({ title, names: assignedNames, statusScope, property });
    setDrilldownSearchOpen(false);
    setDrilldownStatusPick([]);
    setDrilldownAssignedPick([]);
    setDrilldownCampaignPick([]);
    if (!searchParams.get("drill")) router.push(drillParams(true), { scroll: false });
    window.scrollTo({ top: 0 });
  };
  const closeAnalyticsDrilldown = () => {
    // Step back over the ?drill=1 entry (the effect below then closes it).
    if (searchParams.get("drill")) router.back();
    else setAnalyticsDrilldown(null);
  };
  // Browser Back (?drill gone) closes the list; a reload on ?drill=1 has
  // nothing to show, so it drops the param.
  useEffect(() => {
    const drillInUrl = !!searchParams.get("drill");
    if (!drillInUrl && analyticsDrilldown) setAnalyticsDrilldown(null);
    if (drillInUrl && !analyticsDrilldown) router.replace(drillParams(false), { scroll: false });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams]);

  const analyticsDrilldownFilters: LeadListFilters = useMemo(() => {
    if (!analyticsDrilldown) return {};
    const { names, statusScope, property } = analyticsDrilldown;
    const memberNames = names
      ? (analyticsMemberFilter.length > 0 ? names.filter(n => analyticsMemberFilter.includes(n)) : names)
      : (analyticsMemberFilter.length > 0 ? analyticsMemberFilter : null);
    // An Assigned To pick narrows the clicked number's members (or everyone).
    const pickedNames = drilldownAssignedPick.length > 0
      ? (memberNames ? drilldownAssignedPick.filter(n => memberNames.includes(n)) : drilldownAssignedPick)
      : memberNames;
    const memberIds = pickedNames ? users.filter(u => pickedNames.includes(u.name)).map(u => u.id) : undefined;
    const propertyFilterIds = properties.filter(p => analyticsPropertyFilter.includes(p.name)).map(p => p.id);
    // Qualified / Unqualified markers pass through as they are (apiClient turns them into server flags).
    const scope = statusScope ? statusScope.map(s => (s.startsWith("@") ? s : frontendStatusToDbCode(s as LeadStatus))).filter((c): c is string => !!c) : [];
    // A Status pick narrows the scope: Qualified/Unqualified markers stay (the
    // server ANDs them), plain codes are intersected with the picked ones.
    const picked = drilldownStatusPick.map(s => frontendStatusToDbCode(s as LeadStatus)).filter((c): c is string => !!c);
    const markers = scope.filter(c => c.startsWith("@"));
    const scopeCodes = scope.filter(c => !c.startsWith("@"));
    const codes = picked.length === 0 ? scopeCodes : scopeCodes.length === 0 ? picked : picked.filter(c => scopeCodes.includes(c));
    // Picked statuses that fall outside the scope match nothing, not everything.
    const status = picked.length > 0 && codes.length === 0 ? ["__NONE__"] : [...markers, ...codes];
    const campaign = drilldownCampaignPick.length > 0
      ? (analyticsCampaignFilter.length > 0 ? drilldownCampaignPick.filter(c => analyticsCampaignFilter.includes(c)) : drilldownCampaignPick)
      : analyticsCampaignFilter;
    return {
      // No matching member = an id matching nobody, so the list is empty rather than unfiltered.
      assignedAgentId: memberIds ? (memberIds.length > 0 ? memberIds : ["00000000-0000-0000-0000-000000000000"]) : undefined,
      ...(property !== undefined
        ? (property === null ? { noProperty: true } : { propertyId: [property] })
        : { propertyId: propertyFilterIds.length > 0 ? propertyFilterIds : undefined }),
      // A Campaign pick outside the toolbar's campaigns matches nothing.
      campaign: drilldownCampaignPick.length > 0 && campaign.length === 0 ? ["__NONE__"] : campaign.length > 0 ? campaign : undefined,
      status: status.length > 0 ? status : undefined,
      // Same leads the Analytics counts are made of — no Data Calling leads
      // unless Connected + Qualified.
      excludeBulkUpload: true,
      ...dateRangeToServerBounds(analyticsDateRange, analyticsCustomRange, today)
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [analyticsDrilldown, analyticsMemberFilter, analyticsPropertyFilter, analyticsCampaignFilter, analyticsDateRange, analyticsCustomRange, users, properties, drilldownStatusPick, drilldownAssignedPick, drilldownCampaignPick]);

  const {
    rows: analyticsDrilldownRows,
    totalCount: analyticsDrilldownTotal,
    loading: analyticsDrilldownLoading,
    search: drilldownSearch,
    setSearch: setDrilldownSearch,
    sortDir: drilldownSortDir,
    setSortDir: setDrilldownSortDir,
    paginationProps: analyticsDrilldownPaginationProps
  } = useServerLeadList(analyticsDrilldownFilters, 10, adminTab === "analytics" && !!analyticsDrilldown);


  const QUALIFIED_STATUS_OPTIONS = [QUALIFIED_STATUS_FILTER];

  // Manager/Member actually work this table by calling/WhatsApping leads
  // straight from the row, so the Actions column starts visible for them
  // instead of buried behind the Filter panel. Admin's default is
  // untouched. See project_crm_role_based_lead_scoping memory (2026-10-10).
  // Managers also start with the Source column on (logo only — see canSeeSource).
  // Phones / the app start with just Status, Actions and Notes beside the
  // lead name (in that order); the Filter panel turns the rest back on.
  const [adminVisibleColumns, setAdminVisibleColumns] = useState<Record<AdminColumnKey, boolean>>(() => {
    if (isPhoneLayout()) {
      const none = Object.fromEntries(ADMIN_COLUMNS.map(c => [c.key, false])) as Record<AdminColumnKey, boolean>;
      return { ...none, status: true, actions: true, notes: true };
    }
    return isAdmin ? ADMIN_DEFAULT_VISIBLE_COLUMNS : { ...ADMIN_DEFAULT_VISIBLE_COLUMNS, actions: true, source: isManager };
  });

  const toggleAdminColumn = (key: AdminColumnKey) => {
    setAdminVisibleColumns(prev => ({ ...prev, [key]: !prev[key] }));
  };

  const allAdminColumnsVisible = ADMIN_COLUMNS.every(c => adminVisibleColumns[c.key]);
  const toggleSelectAllAdminColumns = () => {
    const next = !allAdminColumnsVisible;
    setAdminVisibleColumns(
      ADMIN_COLUMNS.reduce((acc, c) => ({ ...acc, [c.key]: next }), {} as Record<AdminColumnKey, boolean>)
    );
  };

  // Sales Member/Manager never gets a Campaign column or its filter (see the
  // Campaign <th>/<td> guards below) — excluded here too so the <colgroup>'s
  // <col> count still matches the actual rendered <th> count for them.
  // Campaign/Source/Ad Set Name are Admin-only columns (ad-source
  // attribution) — never offered or rendered for Manager/Member, on this
  // list or in the header/cell checks below. See
  // project_crm_role_based_lead_scoping memory (2026-10-09).
  // Exception: managers get Source (the platform logo — Meta, Google, or the
  // Excel icon for Data Calling / bulk uploads), never the campaign name.
  const canSeeSource = isAdmin || isManager;
  const [phoneLayout] = useState(isPhoneLayout);
  // Bulk select is a laptop task; the phone table matches the 4-column design.
  const showBulkSelect = canBulkAssign && !phoneLayout;

  // Column order — drag-and-drop reorderable by everyone (Filter panel's
  // column list and the live table headers both write here), remembered
  // per browser. Unlike adminVisibleColumns above, this IS persisted —
  // same taskezy_-prefixed localStorage convention as AddLeadModal.tsx's
  // custom lead sources, same try/catch-wrapped read/write.
  const COLUMN_ORDER_STORAGE_KEY = "taskezy_leads_column_order";
  const [adminColumnOrder, setAdminColumnOrderState] = useState<AdminColumnKey[]>(() => ADMIN_COLUMNS.map(c => c.key));
  useEffect(() => {
    try {
      const stored = window.localStorage.getItem(COLUMN_ORDER_STORAGE_KEY);
      if (!stored) return;
      const parsed: unknown = JSON.parse(stored);
      if (!Array.isArray(parsed)) return;
      const validKeys = new Set(ADMIN_COLUMNS.map(c => c.key));
      const kept = parsed.filter((k): k is AdminColumnKey => validKeys.has(k as AdminColumnKey));
      // Any column that exists today but wasn't in the stored order (a
      // new column shipped after the user last saved one) is appended at
      // the end, so it doesn't silently vanish from the table.
      const missing = ADMIN_COLUMNS.map(c => c.key).filter(k => !kept.includes(k));
      setAdminColumnOrderState([...kept, ...missing]);
    } catch {
      // Corrupt/inaccessible storage — fall back to the default order.
    }
  }, []);
  const persistColumnOrder = (next: AdminColumnKey[]) => {
    setAdminColumnOrderState(next);
    try {
      window.localStorage.setItem(COLUMN_ORDER_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Storage full/unavailable — the new order still works for this session.
    }
  };

  // Shared drag-and-drop reorder logic — used identically by the Filter
  // panel's column list and the live table's own headers, so dragging in
  // either place updates the exact same adminColumnOrder.
  const [draggedColumnKey, setDraggedColumnKey] = useState<AdminColumnKey | null>(null);
  const handleColumnDragStart = (key: AdminColumnKey) => (e: React.DragEvent) => {
    setDraggedColumnKey(key);
    e.dataTransfer.effectAllowed = "move";
  };
  const handleColumnDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = "move";
  };
  const handleColumnDrop = (targetKey: AdminColumnKey) => (e: React.DragEvent) => {
    e.preventDefault();
    if (!draggedColumnKey || draggedColumnKey === targetKey) return;
    const order = [...adminColumnOrder];
    const from = order.indexOf(draggedColumnKey);
    const to = order.indexOf(targetKey);
    if (from === -1 || to === -1) return;
    order.splice(from, 1);
    order.splice(to, 0, draggedColumnKey);
    persistColumnOrder(order);
    setDraggedColumnKey(null);
  };
  const handleColumnDragEnd = () => setDraggedColumnKey(null);
  // Only this small handle (not the whole <th>) is draggable — several
  // headers already hold a SearchableMultiSelect filter, and making the
  // entire header draggable would fight with clicking/typing into those.
  // onDragOver/onDrop stay on the <th> itself (added per-column below) so
  // dropping anywhere on that header's width still works.
  // Pulled into the heading's left padding (-ml-4 = 16px: the 12px icon + 4px gap),
  // so the heading text lines up with the column's values below it.
  const ColumnDragHandle = ({ columnKey }: { columnKey: AdminColumnKey }) => (
    <span
      draggable
      onDragStart={handleColumnDragStart(columnKey)}
      onDragEnd={handleColumnDragEnd}
      onClick={(e) => e.stopPropagation()}
      title="Drag to reorder"
      className="-ml-4 shrink-0 cursor-grab active:cursor-grabbing text-slate-300 hover:text-slate-500"
    >
      <GripVertical className="h-3 w-3" />
    </span>
  );

  const adminVisibleColumnList = ADMIN_COLUMNS
    .filter(c => adminVisibleColumns[c.key] && (isAdmin || c.key !== "adSetName") && (canSeeCampaigns || c.key !== "campaign") && (c.key !== "source" || canSeeSource))
    .sort((a, b) => adminColumnOrder.indexOf(a.key) - adminColumnOrder.indexOf(b.key));

  const [analyticsVisibleColumns, setAnalyticsVisibleColumns] = useState<Record<AnalyticsColumnKey, boolean>>(ANALYTICS_DEFAULT_VISIBLE_COLUMNS);

  const toggleAnalyticsColumn = (key: AnalyticsColumnKey) => {
    setAnalyticsVisibleColumns(prev => ({ ...prev, [key]: !prev[key] }));
  };

  const allAnalyticsColumnsVisible = ANALYTICS_COLUMNS.every(c => analyticsVisibleColumns[c.key]);
  const toggleSelectAllAnalyticsColumns = () => {
    const next = !allAnalyticsColumnsVisible;
    setAnalyticsVisibleColumns(
      ANALYTICS_COLUMNS.reduce((acc, c) => ({ ...acc, [c.key]: next }), {} as Record<AnalyticsColumnKey, boolean>)
    );
  };

  const DATE_RANGE_OPTIONS: { value: typeof adminDateRange; label: string }[] = [
    { value: "today", label: "Today" },
    { value: "yesterday", label: "Yesterday" },
    { value: "week", label: "This Week" },
    { value: "month", label: "This Month" },
    { value: "all", label: "All Time" }
  ];

  const adminSortedLogs = (l: Lead) => [...(l.logs || [])].sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());
  const adminFormatDateTime = (iso: string | undefined): string => {
    if (!iso) return "—";
    const d = new Date(iso);
    if (isNaN(d.getTime())) return iso;
    return d.toLocaleString("en-IN", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
  };

  // Real counts from the server (same filters as the table itself), not a
  // computation over the full in-memory array — see the serverStats fetch
  // effect above. The admin drill-down panel below (adminDrillMetric) now
  // fetches its own rows from the server too (adminDrillBaseFilters).
  const adminStats: LeadSummaryStats = serverStats ?? {
    totalLeads: 0, newLeads: 0, rnr: 0, callBacks: 0, followUps: 0, siteVisitScheduled: 0, siteVisitDone: 0, lowBudget: 0, otherRequirement: 0
  };

  const adminStatCards: { key: string; label: string; value: number; color: string }[] = [
    { key: "total", label: "Total Leads", value: adminStats.totalLeads, color: "text-slate-900" },
    { key: "new", label: "New Leads", value: adminStats.newLeads, color: "text-[#0084FF]" },
    { key: "rnr", label: "RNR", value: adminStats.rnr, color: "text-[#FF0000]" },
    { key: "callbacks", label: "Call Backs", value: adminStats.callBacks, color: "text-[#FF8C00]" },
    { key: "followups", label: "Follow Ups", value: adminStats.followUps, color: "text-[#0084FF]" },
    { key: "sitevisit_sched", label: "Site Visit Scheduled", value: adminStats.siteVisitScheduled, color: "text-[#FF0000]" },
    { key: "sitevisit_done", label: "Site Visit Done", value: adminStats.siteVisitDone, color: "text-[#015814]" },
    { key: "low_budget", label: "Low Budget", value: adminStats.lowBudget, color: "text-[#B45309]" },
    { key: "other_requirement", label: "Other Requirement", value: adminStats.otherRequirement, color: "text-slate-700" }
  ];

  // Admin drill-down panel's own filters: exactly the filters the cards
  // above are counted with (buildAdminServerFilters — Data Calling leads
  // left out, plus the table's date/agent/property/campaign/source/search
  // filters), narrowed to the clicked card's status. So the list always
  // holds exactly the leads behind the card's number.
  const adminDrillBaseFilters: LeadListFilters = (() => {
    const filters = buildAdminServerFilters();
    if (!adminDrillMetric || adminDrillMetric === "total") return filters;
    const code = frontendStatusToDbCode(ADMIN_METRIC_TO_STATUS[adminDrillMetric]);
    if (!code) return filters;
    // The table's own Status filter already leaves this status out — the
    // card reads 0, so the list must be empty too (no lead has the nil id).
    if (filters.status && !filters.status.includes(code)) {
      return { ...filters, status: [code], leadIds: ["00000000-0000-0000-0000-000000000000"] };
    }
    return { ...filters, status: [code] };
  })();

  // "Unassigned" (leads nobody owns yet) lives here, not under Status.
  const UNASSIGNED_OPTION = "Unassigned";
  // Unassigned leads are outside a manager's scope, so they don't get that option.
  const adminAssignedOptions = isManager ? agentsList : [UNASSIGNED_OPTION, ...agentsList];

  // Same ad-source keyword classification used by the Meta/Google sub-account
  // breakdown above (source="Meta Ads"/"Google Ads") — reused here to split
  // the real campaign list by platform for the grouped Campaigns dropdown.
  // Used to also check the matching lead's own `source` field for a second
  // signal, but that required scanning the bulk leads array for a lookup —
  // name-only keyword matching only, now that leads aren't loaded in bulk.
  const classifyCampaignPlatform = (campaign: string): "Meta" | "Google" | "Other" => {
    if (/meta|facebook|instagram/i.test(campaign)) return "Meta";
    if (/google/i.test(campaign)) return "Google";
    return "Other";
  };
  // Grouped (Meta → Google → Other) options for the Campaigns dropdowns.
  const groupCampaignOptions = (campaigns: string[]) =>
    (["Meta", "Google", "Other"] as const).flatMap(group =>
      campaigns.filter(c => classifyCampaignPlatform(c) === group).map(c => ({ value: c, label: c, group }))
    );
  const adminCampaignOptions = groupCampaignOptions(adminCampaignsList);

  // The table itself now renders exactly one server-fetched page (serverLeads)
  // instead of filtering/slicing the full array — adminFilteredLeads/
  // adminTotalPages/adminCurrentPage below are thin aliases kept so the JSX
  // further down (and anything still reading them) doesn't need a sweeping
  // rename; they just point at server state now instead of a derived array.
  const adminFilteredLeads = serverLeads;
  const adminTotalPages = Math.max(1, Math.ceil(serverTotalCount / adminRowsPerPage));
  const adminCurrentPage = Math.min(adminPage, adminTotalPages);


  // ---- Bulk Assign / Reshuffle (Admin + Marketing + Manager) ----
  // "Assign" appears once the selection holds an unassigned lead, "Reshuffle"
  // once it holds an already-assigned one — same split as Data Calling.
  // Keyed by id, holding the selected table rows themselves, so Assign/
  // Reshuffle work on exactly the leads that were ticked (on any page).
  const [selectedLeads, setSelectedLeads] = useState<Map<string, Lead>>(new Map());
  const toggleLeadSelection = (lead: Lead) => setSelectedLeads(prev => {
    const next = new Map(prev);
    if (next.has(lead.id)) next.delete(lead.id); else next.set(lead.id, lead);
    return next;
  });
  const clearSelected = (ids: string[]) => setSelectedLeads(prev => {
    const next = new Map(prev);
    ids.forEach(id => next.delete(id));
    return next;
  });
  // serverLeads already *is* the current page — no slicing needed anymore.
  const currentPageLeads = serverLeads;
  const allOnPageSelected = currentPageLeads.length > 0 && currentPageLeads.every(l => selectedLeads.has(l.id));
  const toggleSelectAllOnPage = () => setSelectedLeads(prev => {
    const next = new Map(prev);
    if (allOnPageSelected) currentPageLeads.forEach(l => next.delete(l.id));
    else currentPageLeads.forEach(l => next.set(l.id, l));
    return next;
  });
  const selectedLeadList = Array.from(selectedLeads.values());
  const selectedUnassignedLeads = selectedLeadList.filter(l => isUnassignedLead(l));
  const selectedAssignedLeads = selectedLeadList.filter(l => !isUnassignedLead(l));

  const [assignFlowMode, setAssignFlowMode] = useState<"assign" | "reshuffle" | null>(null);
  const [assignPropertyIds, setAssignPropertyIds] = useState<Set<string>>(new Set());
  const [assignAssigneeIds, setAssignAssigneeIds] = useState<string[]>([]);
  const [assignNote, setAssignNote] = useState("");
  const flowTargetLeads = assignFlowMode === "reshuffle" ? selectedAssignedLeads : selectedUnassignedLeads;
  // Admin's Reshuffle: every field is optional — Property alone, Assignee
  // alone, or both; no note. A picked Property is applied to the leads only
  // when the admin may change properties (Super Admin); otherwise it just
  // narrows the assignee list as before.
  // Marketing fills in Property, Assignee and a note, like a manager.
  const adminReshuffle = isAdmin && !viewOnly && assignFlowMode === "reshuffle";
  const reshuffleSetsProperty = adminReshuffle && canBulkChangeProperty;
  const assigneeOptions = eligibleAssignees({
    users,
    properties,
    selectedPropertyIds: assignPropertyIds,
    caller: currentUser,
    targetLeads: flowTargetLeads,
    allWhenNoProperty: adminReshuffle
  });
  const assigneesValid = assignAssigneeIds.every(id => assigneeOptions.some(u => u.id === id));
  const canConfirmAssign = adminReshuffle
    ? assigneesValid && (assignAssigneeIds.length > 0 || (reshuffleSetsProperty && assignPropertyIds.size > 0))
    : assignPropertyIds.size > 0 && assignAssigneeIds.length > 0 && assigneesValid && assignNote.trim().length > 0;

  const [assignSubmitting, setAssignSubmitting] = useState(false);
  const [assignError, setAssignError] = useState("");

  // Notes column pencil saved a note: patch the table's own copy of the row.
  const handleNoteSaved = (leadId: string, note: string, updated: Lead | null) => {
    setServerLeads(prev => prev.map(r => (r.id === leadId ? (updated ? { ...r, ...updated } : { ...r, notes: note }) : r)));
  };

  const openAssignFlow = (mode: "assign" | "reshuffle") => {
    setAssignNote("");
    setAssignPropertyIds(new Set());
    setAssignAssigneeIds([]);
    setAssignError("");
    setAssignFlowMode(mode);
  };
  const closeAssignFlow = () => { if (!assignSubmitting) setAssignFlowMode(null); };
  // Queued server-side (POST /leads/bulk-reassign — see Taskezy-Server's
  // jobs/queue.ts bulk-reassign-leads worker) instead of a client-side
  // Promise.allSettled fan-out: that was still N concurrent requests for a
  // large selection, with no server-side record of how many went through.
  // "Already assigned to this agent" / UNASSIGNED->NEW_LEAD promotion are
  // both handled inside leads.service.ts's bulkReassignLeads now, so they
  // don't need their own pre-filter or second call here. Every moved lead
  // still broadcasts leads-changed same as before, picked up by AppContext's
  // existing per-lead refetch listener without an explicit refetch here.
  // Several assignees: the leads are dealt out evenly (splitEvenly) and
  // sent as one bulk-reassign job per assignee, results added together.
  const confirmBulkAssign = async () => {
    const assignees = assignAssigneeIds.map(id => users.find(u => u.id === id)).filter((u): u is NonNullable<typeof u> => !!u);
    const newPropertyId = reshuffleSetsProperty ? Array.from(assignPropertyIds)[0] : undefined;
    if (!canConfirmAssign || !assignFlowMode || (assignees.length === 0 && !newPropertyId) || assignSubmitting) return;
    const mode = assignFlowMode;
    const targetLeads = flowTargetLeads;
    const assigneeLabel = assignees.length === 1 ? assignees[0].name : `${assignees.length} members`;
    // Admin's Reshuffle sends no note: the lead's own note stays, history just says "Reassigned to <agent>".
    const note = adminReshuffle ? undefined : assignNote.trim();

    setAssignSubmitting(true);
    setAssignError("");
    try {
      // Admin's Reshuffle with a Property: set it first, leaving every other field as it is.
      let propertyUpdated = 0;
      if (newPropertyId) {
        const r = await apiBulkSetLeadProperty(targetLeads.map(l => l.id), newPropertyId);
        propertyUpdated = r.updated;
        if (r.failed.length > 0) {
          if (r.updated > 0) setLeadsRefreshKey(k => k + 1);
          setAssignError(`${r.updated > 0 ? `Property set on ${r.updated} lead${r.updated === 1 ? "" : "s"}, but ` : ""}${r.failed.length} could not be changed: ${r.failed[0].reason}`);
          return;
        }
        if (assignees.length === 0) {
          clearSelected(targetLeads.map(l => l.id));
          if (r.updated > 0) setLeadsRefreshKey(k => k + 1);
          setAssignFlowMode(null);
          const propertyName = properties.find(p => p.id === newPropertyId)?.name ?? "the property";
          setSuccessMsg(`Property set to ${propertyName} on ${r.updated} lead${r.updated === 1 ? "" : "s"}` + (r.skipped > 0 ? ` (${r.skipped} already on it)` : "") + ".");
          setTimeout(() => setSuccessMsg(""), 4000);
          return;
        }
      }
      const shares = splitEvenly(targetLeads.map(l => l.id), assignees.length);
      const result = { moved: 0, skipped: 0, failed: [] as { reason: string }[] };
      for (let i = 0; i < assignees.length; i++) {
        if (shares[i].length === 0) continue;
        const r = await apiBulkReassignLeads(shares[i], assignees[i].id, note);
        result.moved += r.moved;
        result.skipped += r.skipped;
        result.failed.push(...r.failed);
      }
      clearSelected(targetLeads.map(l => l.id));
      if (result.moved > 0 || propertyUpdated > 0) setLeadsRefreshKey(k => k + 1);

      if (result.failed.length > 0) {
        setAssignError(
          `${result.moved > 0 ? `${result.moved} lead${result.moved === 1 ? "" : "s"} moved, but ` : ""}` +
          `${result.failed.length} could not be ${mode === "reshuffle" ? "reshuffled" : "assigned"}: ${result.failed[0].reason}`
        );
        return;
      }
      setAssignFlowMode(null);
      setSuccessMsg(
        `${mode === "reshuffle" ? "Reshuffled" : "Assigned"} ${result.moved} lead${result.moved === 1 ? "" : "s"} to ${assigneeLabel}` +
        (result.skipped > 0 ? ` (${result.skipped} already with ${assignees.length === 1 ? assigneeLabel : "the same member"}, skipped)` : "") + "."
      );
      setTimeout(() => setSuccessMsg(""), 4000);
    } catch (err) {
      setAssignError(err instanceof Error ? err.message : "Could not complete this action. Please try again.");
    } finally {
      setAssignSubmitting(false);
    }
  };

  // ---- Bulk Change Property (same selection, separate toolbar action —
  // not every bulk-selected lead is unassigned/assigned like Assign/
  // Reshuffle needs, Change Property applies to any selected lead). ----
  const [propertyFlowOpen, setPropertyFlowOpen] = useState(false);
  const [bulkPropertyId, setBulkPropertyId] = useState("");
  const [bulkPropertyNote, setBulkPropertyNote] = useState("");
  const [bulkPropertySubmitting, setBulkPropertySubmitting] = useState(false);
  const [bulkPropertyError, setBulkPropertyError] = useState("");
  const openPropertyFlow = () => {
    setBulkPropertyId("");
    setBulkPropertyNote("");
    setBulkPropertyError("");
    setPropertyFlowOpen(true);
  };
  const closePropertyFlow = () => { if (!bulkPropertySubmitting) setPropertyFlowOpen(false); };
  const confirmBulkSetProperty = async () => {
    if (!bulkPropertyId || !bulkPropertyNote.trim() || bulkPropertySubmitting) return;
    const targetIds = selectedLeadList.map(l => l.id);
    setBulkPropertySubmitting(true);
    setBulkPropertyError("");
    try {
      const result = await apiBulkSetLeadProperty(targetIds, bulkPropertyId, bulkPropertyNote.trim());
      clearSelected(targetIds);
      if (result.updated > 0) setLeadsRefreshKey(k => k + 1);
      if (result.failed.length > 0) {
        setBulkPropertyError(
          `${result.updated > 0 ? `${result.updated} lead${result.updated === 1 ? "" : "s"} updated, but ` : ""}` +
          `${result.failed.length} could not be changed: ${result.failed[0].reason}`
        );
        return;
      }
      setPropertyFlowOpen(false);
      setSuccessMsg(
        `Property changed for ${result.updated} lead${result.updated === 1 ? "" : "s"}` +
        (result.skipped > 0 ? ` (${result.skipped} already on that property, skipped)` : "") + "."
      );
      setTimeout(() => setSuccessMsg(""), 4000);
    } catch (err) {
      setBulkPropertyError(err instanceof Error ? err.message : "Could not complete this action. Please try again.");
    } finally {
      setBulkPropertySubmitting(false);
    }
  };

  // ---- Admin-only: bulk phone-number search (paste a list or upload a
  // .csv/.txt file) — shows as a real filter on the table below, not a
  // popup list (see the fetch effect further down, which branches on
  // adminPhoneFilter). Exclusive with the other filters while active. ----
  const [phoneSearchOpen, setPhoneSearchOpen] = useState(false);
  const [phoneSearchInput, setPhoneSearchInput] = useState("");
  const [phoneSearchError, setPhoneSearchError] = useState("");
  const phoneSearchFileRef = useRef<HTMLInputElement>(null);
  const openPhoneSearch = () => {
    setPhoneSearchInput("");
    setPhoneSearchError("");
    setPhoneSearchOpen(true);
  };
  const closePhoneSearch = () => setPhoneSearchOpen(false);
  // Splits on newlines/commas/semicolons/tabs — a pasted column, a one-
  // per-line list, or a plain-text .csv/.txt upload all parse the same
  // way. No format validation here; the server normalizes/matches each
  // token the same lenient way bulk-import rows are, and reports back
  // exactly what didn't match.
  const parsePhoneTokens = (text: string): string[] =>
    Array.from(new Set(text.split(/[\n\r,;\t]+/).map(s => s.trim()).filter(Boolean)));
  const handlePhoneSearchFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => setPhoneSearchInput(prev => (prev ? `${prev}\n${reader.result as string}` : (reader.result as string)));
    reader.readAsText(file);
    e.target.value = "";
  };
  const runPhoneSearch = () => {
    const tokens = parsePhoneTokens(phoneSearchInput);
    if (tokens.length === 0) { setPhoneSearchError("Paste or upload at least one phone number."); return; }
    setShowPhoneFilterNotFound(false);
    setAdminPage(1);
    setAdminPhoneFilter(tokens);
    setPhoneSearchOpen(false);
  };

  // ---- Admin delete (single from row, bulk from toolbar) ----
  const [deleteTarget, setDeleteTarget] = useState<{ ids: string[]; names: string[] } | null>(null);
  const [deleteSubmitting, setDeleteSubmitting] = useState(false);
  const [deleteError, setDeleteError] = useState("");
  const closeDeleteDialog = () => { if (!deleteSubmitting) { setDeleteTarget(null); setDeleteError(""); } };

  // Download (Managers only): every lead matching the table's filters as a
  // CSV. A reason is required; the server logs the export and emails Tech and
  // Sanjeev before it sends the file (Taskezy-Server leadExport.ts).
  const [exportOpen, setExportOpen] = useState(false);
  const [exportReason, setExportReason] = useState("");
  const [exportSubmitting, setExportSubmitting] = useState(false);
  const [exportError, setExportError] = useState("");
  const EXPORT_REASON_MIN = 5;
  const openExportDialog = () => { setExportReason(""); setExportError(""); setExportOpen(true); };
  const closeExportDialog = () => { if (!exportSubmitting) setExportOpen(false); };
  const confirmExport = async () => {
    const reason = exportReason.trim();
    if (reason.length < EXPORT_REASON_MIN) {
      setExportError(`Enter a reason for exporting these leads (at least ${EXPORT_REASON_MIN} characters).`);
      return;
    }
    setExportSubmitting(true);
    setExportError("");
    try {
      const { blob, fileName } = await apiExportLeads({ ...buildAdminServerFilters(), sortDir: adminSortDir }, reason);
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = fileName;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      setExportOpen(false);
    } catch (err) {
      setExportError(err instanceof Error ? err.message : "Couldn't export the leads. Please try again.");
    } finally {
      setExportSubmitting(false);
    }
  };
  const openSingleDelete = (l: Lead) => { setDeleteError(""); setDeleteTarget({ ids: [l.id], names: [l.name] }); };
  const openBulkDelete = () => { setDeleteError(""); setDeleteTarget({ ids: Array.from(selectedLeads.keys()), names: [] }); };
  const confirmDelete = async () => {
    if (!deleteTarget || deleteSubmitting) return;
    setDeleteSubmitting(true);
    setDeleteError("");
    const ids = deleteTarget.ids;
    try {
      let removedIds = ids;
      if (ids.length === 1) {
        await apiDeleteLead(ids[0]);
        setSuccessMsg(`Deleted lead${deleteTarget.names[0] ? `: ${deleteTarget.names[0]}` : ""}.`);
      } else {
        const res = await apiBulkDeleteLeads(ids);
        removedIds = ids.filter(id => !res.blocked.some(b => b.id === id));
        const skippedMsg = res.blocked.length > 0
          ? ` ${res.blocked.length} skipped because they have invoices.`
          : "";
        setSuccessMsg(`Deleted ${res.deleted} lead${res.deleted === 1 ? "" : "s"}.${skippedMsg}`);
      }
      removeLeadsLocally(removedIds);
      setTimeout(() => setSuccessMsg(""), 4000);
      clearSelected(ids);
      if (selectedLead && ids.includes(selectedLead.id)) setSelectedLead(null);
      setDeleteTarget(null);
      setLeadsRefreshKey(k => k + 1);
    } catch (err) {
      setDeleteError(err instanceof Error ? err.message : "Could not delete the lead(s). Please try again.");
    } finally {
      setDeleteSubmitting(false);
    }
  };

  // All rows render continuously in the scroll container (not just the
  // current page's slice) so scrolling moves smoothly across page
  // boundaries instead of stopping dead at the end of each page. Each
  // page's first row is ref'd; scrolling past one updates adminPage (so the
  // "a-b of c" label and Rows-per-page selector track where you actually
  // are), and clicking a pagination arrow scrolls that page's first row to
  // the top of the container — the two stay synced in both directions.
  const adminScrollRef = useRef<HTMLDivElement>(null);
  const adminPageRowRefs = useRef<(HTMLTableRowElement | null)[]>([]);
  const adminProgrammaticScroll = useRef(false);

  // Scroll-spy is moot now that the table renders exactly one server-fetched
  // page at a time (there's only ever one "page" of rows in the DOM to spy
  // on) — left as a no-op rather than torn out, since the JSX below still
  // wires onScroll={handleAdminTableScroll} and removing that wiring isn't
  // worth the extra diff for what's already a large change.
  // True once the table is scrolled sideways, so the sticky Lead Name column
  // shows an edge shadow over the columns passing under it.
  const [adminScrolledX, setAdminScrolledX] = useState(false);
  const handleAdminTableScroll = () => {
    const scrolled = (adminScrollRef.current?.scrollLeft ?? 0) > 0;
    setAdminScrolledX(prev => (prev === scrolled ? prev : scrolled));
  };

  const goToAdminPage = (page: number) => {
    const clamped = Math.max(1, Math.min(adminTotalPages, page));
    setAdminPage(clamped);
    adminScrollRef.current?.scrollTo(0, 0);
  };

  // Same already-loaded properties list used for Bulk Upload, and the same
  // distinctCampaigns fetch the Leads tab's own Campaigns dropdown uses —
  // minor semantic shift from "properties/campaigns with >=1 lead" to "all
  // properties"/"all known campaigns," acceptable for a filter dropdown.
  const analyticsPropertiesList = propertiesList;
  const analyticsCampaignsList = distinctCampaigns;
  // Same Meta/Google grouping as the Leads tab's own Campaigns dropdown
  // (groupCampaignOptions, defined above), reused here rather than
  // re-implemented.
  const analyticsCampaignOptions = groupCampaignOptions(analyticsCampaignsList);

  // Per-agent counts come from the server (GET /leads/analytics-stats —
  // see leads.service.ts's getLeadAnalyticsStats), not a scan over the bulk
  // leads array. Property/Campaign/Date filters are sent to the server;
  // Member stays a client-side pass over this small per-agent array.
  // Asked for only while the Analytics tab is open; kept when you leave it.
  // The Ready flags show loading bars instead of zeros until the first answer.
  const [analyticsStats, setAnalyticsStats] = useState<AgentAnalyticsStats[]>([]);
  const [analyticsReady, setAnalyticsReady] = useState(false);
  useEffect(() => {
    if (adminTab !== "analytics") return;
    let cancelled = false;
    const propertyIds = properties.filter(p => analyticsPropertyFilter.includes(p.name)).map(p => p.id);
    apiGetLeadAnalyticsStats({
      propertyId: propertyIds.length > 0 ? propertyIds : undefined,
      campaign: analyticsCampaignFilter.length > 0 ? analyticsCampaignFilter : undefined,
      ...dateRangeToServerBounds(analyticsDateRange, analyticsCustomRange, today),
      // Meta/Google/qualified-Data-Calling leads only — a Data Calling lead
      // still sitting unqualified (source "Bulk Upload") has no business here.
      excludeBulkUpload: true
    })
      .then(result => { if (!cancelled) setAnalyticsStats(result); })
      .catch(() => { /* leave the previous numbers showing on a transient failure */ })
      .finally(() => { if (!cancelled) setAnalyticsReady(true); });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [adminTab, analyticsPropertyFilter, analyticsCampaignFilter, analyticsDateRange, analyticsCustomRange, properties, leadsLive]);

  // Property card + RNR Analysis averages — same filters, plus the Member filter (server-side here).
  const [propertyStats, setPropertyStats] = useState<PropertyAnalyticsStats[]>([]);
  const [propertySearch, setPropertySearch] = useState("");
  const [rnrSearchOpen, setRnrSearchOpen] = useState(false);
  const [propertySearchOpen, setPropertySearchOpen] = useState(false);
  const [propertyPage, setPropertyPage] = useState(1);
  const [propertyRowsPerPage, setPropertyRowsPerPage] = useState(100);
  const [rnrAverages, setRnrAverages] = useState<{ callsPerLeadPerDay: number | null; callsBeforeDead: number | null }>({ callsPerLeadPerDay: null, callsBeforeDead: null });
  const [propertyReady, setPropertyReady] = useState(false);
  useEffect(() => {
    if (adminTab !== "analytics") return;
    let cancelled = false;
    const propertyIds = properties.filter(p => analyticsPropertyFilter.includes(p.name)).map(p => p.id);
    const memberIds = users.filter(u => analyticsMemberFilter.includes(u.name)).map(u => u.id);
    const filters = {
      propertyId: propertyIds.length > 0 ? propertyIds : undefined,
      campaign: analyticsCampaignFilter.length > 0 ? analyticsCampaignFilter : undefined,
      assignedAgentId: memberIds.length > 0 ? memberIds : undefined,
      ...dateRangeToServerBounds(analyticsDateRange, analyticsCustomRange, today),
      // Same reasoning as apiGetLeadAnalyticsStats above.
      excludeBulkUpload: true
    };
    apiGetLeadAnalyticsPropertyStats(filters)
      .then(result => { if (!cancelled) setPropertyStats(result); })
      .catch(() => { /* keep the previous numbers on a transient failure */ })
      .finally(() => { if (!cancelled) setPropertyReady(true); });
    apiGetRnrCallAverages(filters)
      .then(result => { if (!cancelled) setRnrAverages(result); })
      .catch(() => { /* keep the previous numbers on a transient failure */ });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [adminTab, analyticsPropertyFilter, analyticsCampaignFilter, analyticsMemberFilter, analyticsDateRange, analyticsCustomRange, properties, users, leadsLive]);

  const statsByAgentId = new Map(analyticsStats.map(r => [r.assignedAgentId, r]));
  const userIdByName = new Map(users.map(u => [u.name, u.id]));

  const deriveRates = (total: number, qualified: number, siteVisits: number) => ({
    qlPct: total > 0 ? (qualified / total) * 100 : 0,
    ql2svPct: qualified > 0 ? (siteVisits / qualified) * 100 : 0
  });

  // One agent's stats, honoring the Member filter the same way it always
  // worked (narrows which agents are even considered, not a server param —
  // the grouped-by-agent result is already small enough that filtering it
  // here is cheap).
  const statsForAgentName = (agentName: string) => {
    if (analyticsMemberFilter.length > 0 && !analyticsMemberFilter.includes(agentName)) {
      return { total: 0, qualified: 0, unqualified: 0, siteVisits: 0, ...deriveRates(0, 0, 0) };
    }
    const agentId = userIdByName.get(agentName);
    const row = agentId ? statsByAgentId.get(agentId) : undefined;
    const total = row?.total ?? 0;
    const qualified = row?.qualified ?? 0;
    const siteVisits = row?.siteVisits ?? 0;
    return { total, qualified, unqualified: row?.unqualified ?? 0, siteVisits, ...deriveRates(total, qualified, siteVisits) };
  };

  // Real reporting-line data (User.role_type/managerId) — not a fabricated
  // hierarchy. Members who report to a Manager are matched to them by id,
  // then their own leads (matched by name, same as everywhere else in this
  // file) are aggregated the same way as the top-level rows.
  const salesTeamUsers = users.filter(u => u.department === "SALES" && u.status !== "INACTIVE");
  const NO_TEAM_LABEL = "No manager assigned";

  // Real per-agent lead-quality breakdown for the Leads Analytics tab — same
  // categorization the stat cards above use, just grouped per agent, plus
  // two real conversion rates derived from those same counts (no new data
  // needed): QL's %age = qualified/total, QL2SV %age = of the qualified
  // leads, what share also reached a site-visit status.
  // A manager's row is the whole team: the manager's own leads plus every
  // direct report's — the expanded Team Member rows add up to it (the
  // manager is listed there too when they hold leads themselves).
  const adminManagerRows = agentsList.map(agentName => {
    const own = statsForAgentName(agentName);
    const salesUser = salesTeamUsers.find(u => u.name === agentName);
    const isManager = salesUser?.role_type === "Manager";
    const reports = isManager && salesUser
      ? salesTeamUsers
          .filter(u => u.managerId === salesUser.id)
          .map(member => ({ name: member.name, ...statsForAgentName(member.name) }))
      : [];
    const directReports = [...(own.total > 0 ? [{ name: agentName, ...own }] : []), ...reports];
    const team = directReports.reduce((acc, d) => ({
      total: acc.total + d.total,
      qualified: acc.qualified + d.qualified,
      unqualified: acc.unqualified + d.unqualified,
      siteVisits: acc.siteVisits + d.siteVisits
    }), { total: 0, qualified: 0, unqualified: 0, siteVisits: 0 });
    return { agentName, isManager, directReports, teamTotal: team.total, ...team, ...deriveRates(team.total, team.qualified, team.siteVisits) };
  }).filter(row => row.isManager && row.total > 0);

  // Leads held by anyone outside a manager's team (no manager set, or a
  // non-sales user) are grouped under one "No manager assigned" row so they
  // never silently disappear from this table. Leads parked on an Admin
  // account (e.g. an orphaned sheet-import's fallback holder, see
  // reassignUnassignedSheetLeads) are excluded entirely rather than shown
  // as a named row here — an Admin isn't a salesperson, and this table is a
  // per-agent *performance* breakdown, so listing "Admin" alongside real
  // agents misrepresents it as one (2026-10-09 fix).
  const adminNames = new Set(users.filter(u => u.role === "ADMIN").map(u => u.name));
  const teamCoveredNames = new Set(adminManagerRows.flatMap(r => [r.agentName, ...r.directReports.map(d => d.name)]));
  const nameByAgentId = new Map(users.map(u => [u.id, u.name]));
  const dataAgentNames = Array.from(statsByAgentId.keys()).map(id => nameByAgentId.get(id)).filter((n): n is string => !!n);
  const noTeamNames = Array.from(new Set(
    dataAgentNames.filter(n =>
      !teamCoveredNames.has(n) && !adminNames.has(n) &&
      (analyticsMemberFilter.length === 0 || analyticsMemberFilter.includes(n))
    )
  ));
  const noTeamReports = noTeamNames.map(name => ({ name, ...statsForAgentName(name) }));
  const noTeamTotals = noTeamReports.reduce((acc, d) => ({
    total: acc.total + d.total,
    qualified: acc.qualified + d.qualified,
    unqualified: acc.unqualified + d.unqualified,
    siteVisits: acc.siteVisits + d.siteVisits
  }), { total: 0, qualified: 0, unqualified: 0, siteVisits: 0 });
  const noTeamRow = noTeamReports.length > 0
    ? {
        agentName: NO_TEAM_LABEL,
        isManager: true,
        directReports: noTeamReports,
        teamTotal: noTeamTotals.total,
        ...noTeamTotals,
        ...deriveRates(noTeamTotals.total, noTeamTotals.qualified, noTeamTotals.siteVisits)
      }
    : null;

  const adminAgentBreakdown = [...adminManagerRows, ...(noTeamRow ? [noTeamRow] : [])].filter(row =>
    !analyticsManagerSearch || row.agentName.toLowerCase().includes(analyticsManagerSearch.toLowerCase())
  );

  const analyticsTotalPages = Math.max(1, Math.ceil(adminAgentBreakdown.length / analyticsRowsPerPage));
  const analyticsCurrentPage = Math.min(analyticsPage, analyticsTotalPages);
  const analyticsPageRows = adminAgentBreakdown.slice(
    (analyticsCurrentPage - 1) * analyticsRowsPerPage,
    analyticsCurrentPage * analyticsRowsPerPage
  );

  const handleExportAnalytics = () => {
    // Mirrors whichever columns are currently toggled on in the Filter panel.
    const visibleCols = ANALYTICS_COLUMNS.filter(c => analyticsVisibleColumns[c.key]);
    const header = ["Manager Name", ...visibleCols.map(c => c.label)];
    const cellValue: Record<AnalyticsColumnKey, (r: typeof adminAgentBreakdown[number]) => string | number> = {
      teamTotal: r => r.teamTotal,
      total: r => r.total,
      qualified: r => r.qualified,
      unqualified: r => r.unqualified,
      siteVisits: r => r.siteVisits,
      qlPct: r => `${r.qlPct.toFixed(2)}%`,
      ql2svPct: r => `${r.ql2svPct.toFixed(2)}%`
    };
    const rows = adminAgentBreakdown.map(r => [r.agentName, ...visibleCols.map(c => cellValue[c.key](r))]);
    const csv = [header, ...rows].map(row => row.map(cell => `"${String(cell).replace(/"/g, '""')}"`).join(",")).join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `leads-analytics-${todayIso()}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  // RNR Analysis — only "Total Leads" and "Date" are backed by real data
  // (leads currently in RNR status, most recent activity among them). The
  // per-day call-attempt average, average-calls-before-dead, and AI Notes
  // have no source anywhere in this app yet: there's no call-attempt log
  // (followupCalls only tracks scheduled callbacks, not attempts made) and
  // no AI-analysis pipeline, so those three cells stay honest "—" rather
  // than invented numbers/text.
  const rnrLeads = scopedLeads.filter(l =>
    l.status === "RNR" && (!rnrSearch || l.name.toLowerCase().includes(rnrSearch.toLowerCase()))
  );
  const rnrMostRecentActivity = rnrLeads
    .map(l => adminSortedLogs(l)[0]?.timestamp || l.createdAtStr)
    .filter((d): d is string => !!d)
    .sort((a, b) => new Date(b).getTime() - new Date(a).getTime())[0];

  // RNR Analysis averages: whole numbers stay whole, otherwise one decimal.
  const formatAverage = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1));

  // Shared toolbar: the main analytics view (with Member) and the lead-list page (without).
  const renderAnalyticsToolbar = (showMember: boolean) => (
              <div className="flex flex-wrap items-center justify-end gap-2.5 p-4 border-b border-slate-100">
                {/* CSV export is switched off for now (shown, not clickable);
                    drop `disabled` to bring it back — handleExportAnalytics is intact. */}
                <button
                  type="button"
                  onClick={handleExportAnalytics}
                  disabled
                  aria-disabled="true"
                  title="Export as CSV — coming soon"
                  className="h-[35px] w-[35px] shrink-0 flex items-center justify-center bg-white border border-slate-200 rounded-xl text-[#0B1E6E] hover:bg-slate-50 shadow-sm transition-colors disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:bg-white"
                >
                  <Download className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={() => setIsColumnsSettingsOpen(true)}
                  title="Filter"
                  className="h-[35px] w-[35px] shrink-0 flex items-center justify-center bg-white border border-slate-200 rounded-xl text-[#0B1E6E] hover:bg-slate-50 shadow-sm transition-colors"
                >
                  <Sliders className="h-4 w-4" />
                </button>

                {/* Date range — the shared calendar, same as the Leads tab but with
                    fully independent state. Applying switches to "custom";
                    null (the calendar's "All Time" or the ×) means no date
                    limit, so it is "all" — it used to fall back to This Month. */}
                <DateRangePicker
                  value={analyticsDateRange === "custom" ? analyticsCustomRange : null}
                  onChange={(range) => {
                    setAnalyticsCustomRange(range);
                    setAnalyticsDateRange(presetForPickedRange(range));
                    setAnalyticsPage(1);
                  }}
                  emptyLabel={DATE_RANGE_OPTIONS.find(o => o.value === analyticsDateRange)?.label ?? "Custom Range"}
                />

                {showMember && (
                <SearchableMultiSelect variant="toolbar"
                  options={agentsList}
                  selected={analyticsMemberFilter}
                  onChange={(next) => { setAnalyticsPage(1); setAnalyticsMemberFilter(next); }}
                  placeholder="Member"
                  searchPlaceholder="Search members..."
                  panelWidth={200}
                />
                )}

                <SearchableMultiSelect variant="toolbar"
                  options={analyticsPropertiesList}
                  selected={analyticsPropertyFilter}
                  onChange={(next) => { setAnalyticsPage(1); setAnalyticsPropertyFilter(next); }}
                  placeholder="Property"
                  searchPlaceholder="Search properties..."
                  panelWidth={200}
                />

                {/* Campaigns — grouped by ad platform, same as the Leads tab's own
                    Campaigns dropdown — only with campaign access (canSeeCampaigns). */}
                {canSeeCampaigns && (
                  <SearchableMultiSelect variant="toolbar"
                    options={analyticsCampaignOptions}
                    selected={analyticsCampaignFilter}
                    onChange={(next) => { setAnalyticsPage(1); setAnalyticsCampaignFilter(next); }}
                    placeholder="Campaigns"
                    searchPlaceholder="Search campaigns..."
                    renderLabel={(l) => <PlatformLabel text={l} />}
                    panelWidth={260}
                    align="right"
                  />
                )}
              </div>
  );

  // Property card rows — the server's per-property numbers, named from the property list.
  const propertyRows = propertyStats
    .map(r => ({
      ...r,
      name: r.propertyId ? (properties.find(p => p.id === r.propertyId)?.name ?? "Unknown property") : "Not set",
      ...deriveRates(r.total, r.qualified, r.siteVisits)
    }))
    .filter(r => !propertySearch || r.name.toLowerCase().includes(propertySearch.toLowerCase()))
    .sort((a, b) => b.total - a.total);
  const propertyTotalPages = Math.max(1, Math.ceil(propertyRows.length / propertyRowsPerPage));
  const propertyCurrentPage = Math.min(propertyPage, propertyTotalPages);
  const propertyPageRows = propertyRows.slice((propertyCurrentPage - 1) * propertyRowsPerPage, propertyCurrentPage * propertyRowsPerPage);

  return (
    <div className="space-y-4 pb-12 animate-fade-in">
      <div className="flex flex-wrap justify-between items-center gap-3">
          {canViewLeadsAnalytics && (
          <div className="ui-toggle">
            <button
              onClick={() => setAdminTab("leads")}
              className={`ui-toggle-item ${adminTab === "leads" ? "ui-toggle-item-active" : ""}`}
            >
              Leads
            </button>
            <button
              onClick={() => { if (analyticsDrilldown) closeAnalyticsDrilldown(); setAdminTab("analytics"); }}
              className={`ui-toggle-item ${adminTab === "analytics" ? "ui-toggle-item-active" : ""}`}
            >
              Leads Analytics
            </button>
          </div>
          )}

          {adminTab === "leads" && (
            <div className="flex flex-wrap items-center gap-3 ml-auto">
              {canSeeCampaigns && (
                <SearchableMultiSelect variant="toolbar"
                  options={adminCampaignOptions}
                  selected={adminCampaignFilter}
                  onChange={(next) => { setAdminPage(1); setAdminCampaignFilter(next); }}
                  placeholder="Campaigns"
                  searchPlaceholder="Search campaigns..."
                  renderLabel={(l) => <PlatformLabel text={l} />}
                  panelWidth={260}
                />
              )}
              {/* Upload Leads: admins and managers only, not agents. */}
              {canUploadLeads(currentUser) && (
                <button
                  onClick={() => setIsAddOpen(true)}
                  className="ui-btn ui-btn-primary cursor-pointer"
                >
                  <Plus className="h-[12.5px] w-[12.5px]" />
                  Upload Leads
                </button>
              )}
            </div>
          )}
        </div>

        {successMsg && (
          <div className="p-2.5 bg-emerald-50 border border-emerald-100 text-[11px] text-emerald-700 rounded-xl font-bold flex items-center gap-2 animate-fade-in shadow-sm">
            <Check className="h-3.5 w-3.5 text-emerald-600 shrink-0" />
            <span>{successMsg}</span>
          </div>
        )}

        {!canViewLeadsAnalytics || adminTab === "leads" ? (
          <>
            {/* Date Filter & Metrics — one unified card */}
            <div className="rounded-t-2xl">
              <div className="flex flex-wrap justify-between items-center gap-2 px-4 py-2.5 text-[12.5px] bg-[#ECECEC] rounded-t-2xl">
                <div className="flex items-center gap-1.5 font-bold text-slate-900">
                  <span className="font-normal text-slate-900">Date Range</span>
                  {/* Presets + "Custom" (opens the shared calendar). Shares
                      state with the date badge below, so both stay in sync. */}
                  <DateRangeSelect
                    options={DATE_RANGE_OPTIONS}
                    value={adminDateRange}
                    customValue="custom"
                    customRange={adminCustomRange}
                    onPresetChange={(v) => { setAdminDateRange(v); setAdminPage(1); }}
                    onCustomApply={(range) => {
                      setAdminCustomRange(range);
                      setAdminDateRange("custom");
                      setAdminPage(1);
                    }}
                  />
                </div>
                {canViewLeadsAnalytics && (
                <button
                  type="button"
                  onClick={() => setAdminTab("analytics")}
                  className="text-blue-600 font-extrabold hover:underline"
                >
                  View Detailed Analytics
                </button>
                )}
              </div>

              <div className="flex md:grid md:grid-cols-9 gap-[3px] pb-1 overflow-x-auto min-w-full">
                {adminStatCards.map((s) => {
                  const isActive = (isAdmin ? adminDrillMetric : adminMetric) === s.key;
                  return (
                    <button
                      key={s.key}
                      onClick={() => {
                        if (isAdmin) {
                          setAdminDrillMetric(prev => (prev === s.key ? null : s.key));
                        } else {
                          setAdminMetric(prev => (prev === s.key ? null : s.key));
                          setAdminPage(1);
                        }
                      }}
                      className={`shadow-[0_2px_2px_rgba(0,0,0,0.25)] px-4 py-3.5 flex flex-col justify-between min-h-[108px] min-w-[110px] md:min-w-0 flex-1 text-left group transition-colors ${
                        isActive ? "bg-blue-50" : "bg-white hover:bg-slate-50"
                      }`}
                    >
                      <span className="text-[12.5px] font-normal text-slate-500">{s.label}</span>
                <span className="flex items-center justify-between mt-1.5">
                  <span className={`text-[20px] leading-7 font-bold ${s.color}`}>{isDataLoading ? <LineSkeleton width={36} height={18} /> : s.value}</span>
                  <ChevronRight className={`h-3 w-3 text-slate-600 shrink-0 transition-transform ${isActive ? "rotate-90 text-blue-500" : ""}`} />
                </span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Admin only — the real leads behind the selected stat card */}
            {isAdmin && (
              <LeadDrillDownPanel
                title={adminStatCards.find(s => s.key === adminDrillMetric)?.label ?? null}
                baseFilters={adminDrillBaseFilters}
                onClose={() => setAdminDrillMetric(null)}
              />
            )}

            {/* Phone-number search filter banner — exclusive with every
                other filter/toolbar control below while active (the
                search-by-phones endpoint doesn't combine with them); Clear
                reverts to the normal table. */}
            {isSuperAdmin && adminPhoneFilter && (
              <div className="flex flex-wrap items-center gap-2 px-3.5 py-2.5 bg-blue-50 border border-blue-100 rounded-xl text-xs">
                <ClipboardList className="h-3.5 w-3.5 text-blue-600 shrink-0" />
                <span className="font-bold text-blue-900">
                  Phone number search: {serverTotalCount} matched{phoneFilterNotFound.length > 0 ? `, ${phoneFilterNotFound.length} not found` : ""}
                </span>
                {phoneFilterNotFound.length > 0 && (
                  <button type="button" onClick={() => setShowPhoneFilterNotFound(v => !v)} className="text-blue-700 font-bold hover:underline">
                    {showPhoneFilterNotFound ? "Hide not found" : "View not found"}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => { setAdminPhoneFilter(null); setPhoneFilterNotFound([]); setShowPhoneFilterNotFound(false); setAdminPage(1); }}
                  className="ml-auto inline-flex items-center gap-1 text-blue-700 hover:text-blue-900 font-bold"
                >
                  <X className="h-3.5 w-3.5" /> Clear
                </button>
              </div>
            )}
            {isSuperAdmin && adminPhoneFilter && showPhoneFilterNotFound && phoneFilterNotFound.length > 0 && (
              <div className="px-3.5 py-2.5 bg-amber-50 border border-amber-100 rounded-xl text-[11px] font-mono text-amber-800 break-all">
                {phoneFilterNotFound.join(", ")}
              </div>
            )}

            {/* Date badge (opens the shared range calendar) + Filter row.
                Applying a range switches the Date Range select above to
                Custom (it shows the picked dates); null (the calendar's
                "All Time" or the ×) means no date limit, so it is "all" —
                it used to revert to Today, so All Time showed today only. */}
            <div className="flex flex-wrap justify-end items-center gap-3">
              <div className="flex flex-wrap justify-end items-center gap-3">
                {canBulkAssign && selectedUnassignedLeads.length > 0 && (
                  <button
                    type="button"
                    onClick={() => openAssignFlow("assign")}
                    className="ui-btn ui-btn-secondary"
                  >
                    <Users className="h-4 w-4 text-blue-600" />
                    Assign ({selectedUnassignedLeads.length})
                  </button>
                )}
                {canBulkAssign && selectedAssignedLeads.length > 0 && (
                  <button
                    type="button"
                    onClick={() => openAssignFlow("reshuffle")}
                    className="ui-btn ui-btn-secondary"
                  >
                    <Users className="h-4 w-4 text-blue-600" />
                    Reshuffle ({selectedAssignedLeads.length})
                  </button>
                )}
                {isAdmin && !viewOnly && selectedLeads.size > 0 && (
                  <button
                    type="button"
                    onClick={openBulkDelete}
                    className="ui-btn ui-btn-secondary text-red-600 hover:bg-red-50"
                  >
                    <Trash2 className="h-4 w-4 text-red-600" />
                    Delete ({selectedLeads.size})
                  </button>
                )}
                {canBulkChangeProperty && selectedLeads.size > 0 && (
                  <button
                    type="button"
                    onClick={openPropertyFlow}
                    className="ui-btn ui-btn-secondary"
                  >
                    <Building2 className="h-4 w-4 text-blue-600" />
                    Change Property ({selectedLeads.size})
                  </button>
                )}
                {isManager && !adminPhoneFilter && (
                  <button
                    type="button"
                    onClick={openExportDialog}
                    disabled={serverTotalCount === 0}
                    title={serverTotalCount === 0 ? "No leads to download" : "Download these leads as a CSV file"}
                    className="inline-flex h-[35px] w-[105px] shrink-0 items-center justify-center gap-2 rounded-[6.5px] border-[0.5px] border-black bg-white text-[12.5px] font-normal text-slate-900 transition-colors hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:bg-white"
                  >
                    <Download className="h-[12.5px] w-[12.5px] text-blue-600" />
                    Download
                  </button>
                )}
                <DateRangePicker
                  value={adminDateRange === "custom" ? adminCustomRange : null}
                  onChange={(range) => {
                    setAdminCustomRange(range);
                    setAdminDateRange(presetForPickedRange(range));
                    setAdminPage(1);
                  }}
                  emptyLabel={DATE_RANGE_OPTIONS.find(o => o.value === adminDateRange)?.label ?? todayStr}
                />
                <SettingsButton onClick={() => setIsColumnsSettingsOpen(true)} />
              </div>
            </div>

            {/* Which stat card's filter is currently applied to the table
                below — sales agent only. Every card (Total Leads and New
                Leads included) sets adminMetric on click, same as RNR/Call
                Backs/etc., but without this there was no visible
                confirmation of which one was actually active, so Total
                Leads (whose filter matches everything, so the table looks
                unchanged) and New Leads looked like they "did nothing". */}
            {!isAdmin && adminMetric && (
              <div className="flex items-center justify-between px-1">
                <h3 className="ui-section-title">
                  Showing: {adminStatCards.find(s => s.key === adminMetric)?.label}
                </h3>
                <button
                  type="button"
                  onClick={() => { setAdminMetric(null); setAdminPage(1); }}
                  className="text-[11px] font-bold text-slate-400 hover:text-slate-700"
                >
                  Clear ✕
                </button>
              </div>
            )}

            {/* Main Leads Table Card — the row area is height-capped with its
                own vertical scroll (independent of the page scroll), so a
                100-rows-per-page setting doesn't stretch the whole page;
                pagination still moves between full pages of that size. Both
                read from the same adminFilteredLeads/adminPageLeads, so the
                "X Rows"/"a-b of c" footer always matches what's actually
                scrollable. */}
            <div className="bg-white border border-slate-100 rounded-2xl shadow-sm overflow-hidden">
              <div ref={adminScrollRef} onScroll={handleAdminTableScroll} className="overflow-x-auto">
                <table
                  className={`w-full text-left border-collapse table-fixed ${phoneLayout ? "[&_th]:px-2.5 [&_td]:px-2.5 [&_th]:py-3 [&_td]:py-4 [&_th]:whitespace-normal [&_th]:uppercase [&_th]:text-[10px] [&_th]:font-semibold [&_th]:tracking-wider [&_th]:text-slate-500 [&_th_button]:uppercase [&_th_button]:text-[10px] [&_th_button]:font-semibold [&_th_button]:tracking-wider [&_th_button]:text-slate-500 [&_th_svg]:hidden [&_th:not(:first-child)]:border-l [&_td:not(:first-child)]:border-l [&_th]:border-slate-100 [&_td]:border-slate-100 [&_td]:align-middle" : ""}`}
                  style={phoneLayout && adminVisibleColumnList.length <= 3 ? undefined : { minWidth: (showBulkSelect ? 44 : 0) + (adminVisibleColumns.actions ? 80 : 0) + (1 + adminVisibleColumnList.filter(c => c.key !== "actions").length) * (phoneLayout ? 110 : 150) }}
                >
                  <colgroup>
                    {/* Bulk-select checkbox (Admin/Manager) */}
                    {showBulkSelect && <col className={phoneLayout ? "w-[40px]" : "w-[44px]"} />}
                    {/* Lead Name is sticky left on all sizes */}
                    <col />
                    {/* Togglable, driven by the Filter panel. Data columns share
                        the remaining width equally; only the icon-only Actions
                        column gets a fixed width to fit its buttons. */}
                    {adminVisibleColumnList.map(c => (
                      c.key === "actions"
                        ? <col key={c.key} className={phoneLayout ? "w-[56px]" : "w-[80px]"} />
                        : phoneLayout && c.key === "status"
                          ? <col key={c.key} className="w-[118px]" />
                          : phoneLayout && c.key === "notes"
                            ? <col key={c.key} className="w-[80px]" />
                            : <col key={c.key} />
                    ))}
                  </colgroup>
                  {/* z-30: above the sticky first-column body cells (z-10), so
                      rows scrolling up pass under the header, never over it. */}
                  <thead className="sticky top-0 z-30 bg-white">
                    <tr className="border-b border-slate-200 text-[11px] font-bold text-slate-800">
                      {showBulkSelect && (
                        <th className="pl-4 pr-1 py-3 whitespace-nowrap sticky left-0 z-20 bg-white">
                          <input
                            type="checkbox"
                            checked={allOnPageSelected}
                            onChange={toggleSelectAllOnPage}
                            title="Select all leads on this page"
                            className="h-3.5 w-3.5 rounded border-slate-300 accent-[#0B1E6E]"
                          />
                        </th>
                      )}
                      <th className={`px-4 py-3 whitespace-nowrap sticky z-20 bg-white transition-shadow ${showBulkSelect ? "left-[44px]" : "left-0"} ${adminScrolledX ? "shadow-[6px_0_8px_-6px_rgba(15,23,42,0.18)]" : ""}`}>
                        {adminSearchOpen ? (
                          <div className="flex items-center gap-1">
                            <input
                              autoFocus
                              value={adminSearch}
                              onChange={(e) => { setAdminSearch(e.target.value); setAdminPage(1); }}
                              // Only an empty box closes on blur — a typed search stays
                              // (and keeps filtering) while you click rows, pages or scroll;
                              // ✕ clears it.
                              onBlur={() => { if (!adminSearch.trim()) setAdminSearchOpen(false); }}
                              placeholder="Search name or phone..."
                              className="min-w-0 flex-1 bg-white border border-brand-400 rounded-md px-1.5 py-1 text-[11px] font-normal focus:outline-none"
                            />
                            <button
                              onMouseDown={(e) => e.preventDefault()}
                              onClick={() => { setAdminSearch(""); setAdminSearchOpen(false); }}
                              className="text-slate-400 hover:text-slate-700 shrink-0"
                              title="Close search"
                            >
                              ✕
                            </button>
                          </div>
                        ) : (
                          <div className="flex items-center gap-1.5">
                            <button type="button" onClick={() => setAdminSearchOpen(true)} className="text-left">Lead Name</button>
                            <button onClick={() => setAdminSearchOpen(true)} className="text-slate-400 hover:text-brand-700" title="Search">
                              <Search className="h-3.5 w-3.5" />
                            </button>
                            {isSuperAdmin && (
                              <button onClick={openPhoneSearch} className="text-slate-400 hover:text-brand-700" title="Search multiple phone numbers at once">
                                <ClipboardList className="h-3.5 w-3.5" />
                              </button>
                            )}
                          </div>
                        )}
                      </th>
                      {/* Togglable columns, draggable to reorder (both here and
                          in the Filter panel — same adminColumnOrder). Each
                          entry below is unchanged from before except for the
                          added drag handle/onDragOver/onDrop; wrapping them in
                          an array + sort is what makes the order dynamic —
                          plain JSX can't do this since CSS `order` has no
                          effect on <td>/<th> inside a real <table>. */}
                      {([
                        adminVisibleColumns.email && {
                          key: "email" as const,
                          node: (
                            <th className="px-4 py-3 whitespace-nowrap" onDragOver={handleColumnDragOver} onDrop={handleColumnDrop("email")}>
                              <span className="inline-flex items-center gap-1"><ColumnDragHandle columnKey="email" />Email</span>
                            </th>
                          )
                        },
                        adminVisibleColumns.assignedTo && {
                          key: "assignedTo" as const,
                          node: (
                            <th className="px-4 py-3 whitespace-nowrap" onDragOver={handleColumnDragOver} onDrop={handleColumnDrop("assignedTo")}>
                              <div className="flex items-center gap-1">
                                <ColumnDragHandle columnKey="assignedTo" />
                                <div className="min-w-0 flex-1">
                                  <SearchableMultiSelect
                                    variant="inline"
                                    label="Assigned To"
                                    options={adminAssignedOptions}
                                    selected={adminAssignedFilter}
                                    onChange={(next) => {
                                      setAdminPage(1);
                                      // "Unassigned" can't be combined with agents (an
                                      // unassigned lead has no agent), so the latest pick wins.
                                      const pickedUnassigned = next.includes(UNASSIGNED_OPTION) && !adminAssignedFilter.includes(UNASSIGNED_OPTION);
                                      setAdminAssignedFilter(pickedUnassigned ? [UNASSIGNED_OPTION] : next.filter(n => n !== UNASSIGNED_OPTION || next.length === 1));
                                    }}
                                    searchPlaceholder="Search agents..."
                                    panelWidth={208}
                                  />
                                </div>
                              </div>
                            </th>
                          )
                        },
                        adminVisibleColumns.date && {
                          key: "date" as const,
                          node: (
                            <th className="px-4 py-3 whitespace-nowrap" onDragOver={handleColumnDragOver} onDrop={handleColumnDrop("date")}>
                              <span className="inline-flex items-center gap-1"><ColumnDragHandle columnKey="date" /><DateSortButton dir={adminSortDir} onChange={(d) => { setAdminSortDir(d); setAdminPage(1); }} /></span>
                            </th>
                          )
                        },
                        adminVisibleColumns.property && {
                          key: "property" as const,
                          node: (
                            <th className="px-4 py-3 whitespace-nowrap" onDragOver={handleColumnDragOver} onDrop={handleColumnDrop("property")}>
                              <div className="flex items-center gap-1">
                                <ColumnDragHandle columnKey="property" />
                                <div className="min-w-0 flex-1">
                                  <SearchableMultiSelect
                                    variant="inline"
                                    label="Property"
                                    options={[NO_PROPERTY, ...propertiesList]}
                                    selected={adminPropertyFilter}
                                    onChange={(next) => { setAdminPage(1); setAdminPropertyFilter(next); }}
                                    searchPlaceholder="Search properties..."
                                    panelWidth={240}
                                  />
                                </div>
                              </div>
                            </th>
                          )
                        },
                        adminVisibleColumns.reassignedTo && {
                          key: "reassignedTo" as const,
                          node: (
                            <th className="px-4 py-3 whitespace-nowrap" onDragOver={handleColumnDragOver} onDrop={handleColumnDrop("reassignedTo")}>
                              <span className="inline-flex items-center gap-1"><ColumnDragHandle columnKey="reassignedTo" />Reassign From</span>
                            </th>
                          )
                        },
                        canSeeSource && adminVisibleColumns.source && {
                          key: "source" as const,
                          node: (
                            <th className="px-4 py-3 whitespace-nowrap" onDragOver={handleColumnDragOver} onDrop={handleColumnDrop("source")}>
                              <div className="flex items-center gap-1">
                                <ColumnDragHandle columnKey="source" />
                                <div className="min-w-0 flex-1">
                                  <SearchableMultiSelect
                                    variant="inline"
                                    label="Source"
                                    options={SOURCE_PLATFORM_OPTIONS}
                                    selected={adminSourcePlatformFilter}
                                    onChange={(next) => { setAdminPage(1); setAdminSourcePlatformFilter(next); }}
                                    renderLabel={(l) => <PlatformLabel text={l} />}
                                    panelWidth={160}
                                  />
                                </div>
                              </div>
                            </th>
                          )
                        },
                        adminVisibleColumns.status && {
                          key: "status" as const,
                          node: (
                            <th className="px-4 py-3 whitespace-nowrap" onDragOver={handleColumnDragOver} onDrop={handleColumnDrop("status")}>
                              <div className="flex items-center gap-1">
                                <ColumnDragHandle columnKey="status" />
                                <div className="min-w-0 flex-1">
                                  <SearchableMultiSelect
                                    variant="inline"
                                    label="Status"
                                    options={PICKABLE_STATUS_OPTIONS}
                                    selected={adminStatusFilter}
                                    onChange={(next) => { setAdminPage(1); setAdminStatusFilter(next); }}
                                    searchPlaceholder="Search status..."
                                    panelWidth={208}
                                  />
                                </div>
                              </div>
                            </th>
                          )
                        },
                        adminVisibleColumns.nextCallDate && {
                          key: "nextCallDate" as const,
                          node: (
                            <th className="px-4 py-3 whitespace-nowrap" onDragOver={handleColumnDragOver} onDrop={handleColumnDrop("nextCallDate")}>
                              <span className="inline-flex items-center gap-1"><ColumnDragHandle columnKey="nextCallDate" />Next Call Date</span>
                            </th>
                          )
                        },
                        adminVisibleColumns.actions && {
                          key: "actions" as const,
                          node: (
                            <th className="px-4 py-3 whitespace-nowrap" onDragOver={handleColumnDragOver} onDrop={handleColumnDrop("actions")}>
                              <span className="inline-flex items-center gap-1"><ColumnDragHandle columnKey="actions" />{phoneLayout ? "Action" : "Actions"}</span>
                            </th>
                          )
                        },
                        isAdmin && adminVisibleColumns.adSetName && {
                          key: "adSetName" as const,
                          node: (
                            <th className="px-4 py-3 whitespace-nowrap" onDragOver={handleColumnDragOver} onDrop={handleColumnDrop("adSetName")}>
                              <span className="inline-flex items-center gap-1"><ColumnDragHandle columnKey="adSetName" />Ad Set Name</span>
                            </th>
                          )
                        },
                        // No filter on this header — campaign filtering happens
                        // via the Source column's platform filter (and the
                        // "Campaigns" button above the table, for individual
                        // campaigns) rather than duplicating it here.
                        canSeeCampaigns && adminVisibleColumns.campaign && {
                          key: "campaign" as const,
                          node: (
                            <th className="px-4 py-3 whitespace-nowrap" onDragOver={handleColumnDragOver} onDrop={handleColumnDrop("campaign")}>
                              <span className="inline-flex items-center gap-1"><ColumnDragHandle columnKey="campaign" />Campaign</span>
                            </th>
                          )
                        },
                        adminVisibleColumns.notes && {
                          key: "notes" as const,
                          node: (
                            <th className="px-4 py-3 whitespace-nowrap" onDragOver={handleColumnDragOver} onDrop={handleColumnDrop("notes")}>
                              <span className="inline-flex items-center gap-1"><ColumnDragHandle columnKey="notes" />Notes</span>
                            </th>
                          )
                        },
                        adminVisibleColumns.propertyMatch && {
                          key: "propertyMatch" as const,
                          node: (
                            <th className="px-4 py-3 whitespace-nowrap" onDragOver={handleColumnDragOver} onDrop={handleColumnDrop("propertyMatch")}>
                              <span className="inline-flex items-center gap-1"><ColumnDragHandle columnKey="propertyMatch" />Property Match</span>
                            </th>
                          )
                        }
                      ] as (false | { key: AdminColumnKey; node: React.ReactNode })[])
                        .filter((x): x is { key: AdminColumnKey; node: React.ReactNode } => !!x)
                        .sort((a, b) => adminColumnOrder.indexOf(a.key) - adminColumnOrder.indexOf(b.key))
                        .map(({ key, node }) => (
                          <React.Fragment key={key}>{node}</React.Fragment>
                        ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-[12px]">
                    {serverLeadsLoading && adminFilteredLeads.length === 0 ? (
                      <TableRowsSkeleton rows={8} columns={(showBulkSelect ? 2 : 1) + adminVisibleColumnList.length} />
                    ) : adminFilteredLeads.length === 0 ? (
                      <tr>
                        <td colSpan={(showBulkSelect ? 2 : 1) + adminVisibleColumnList.length} className="px-4 py-8 text-center text-slate-400 font-semibold italic">
                          No leads match the current filters.
                        </td>
                      </tr>
                    ) : (
                      (adminPageRowRefs.current = [], adminFilteredLeads.map((l, idx) => (
                        <tr
                          key={l.id}
                          ref={idx % adminRowsPerPage === 0 ? (el) => { adminPageRowRefs.current[Math.floor(idx / adminRowsPerPage)] = el; } : undefined}
                          onClick={(e) => handleLeadRowClick(e, l)}
                          className={`group cursor-pointer transition-colors ${selectedLeads.has(l.id) ? "bg-blue-50" : "hover:bg-slate-50"}`}>
                          {showBulkSelect && (
                            <td className={`pl-4 pr-1 py-3 align-top sticky left-0 z-10 transition-colors ${selectedLeads.has(l.id) ? "bg-blue-50" : "bg-white group-hover:bg-slate-50"}`}>
                              <input
                                type="checkbox"
                                checked={selectedLeads.has(l.id)}
                                onChange={() => toggleLeadSelection(l)}
                                aria-label={`Select ${l.name}`}
                                className="h-3.5 w-3.5 rounded border-slate-300 accent-[#0B1E6E]"
                              />
                            </td>
                          )}
                          <td className={`px-4 py-3 align-top overflow-hidden sticky z-10 transition-[background-color,box-shadow] ${selectedLeads.has(l.id) ? "bg-blue-50" : "bg-white group-hover:bg-slate-50"} ${showBulkSelect ? "left-[44px]" : "left-0"} ${adminScrolledX ? "shadow-[6px_0_8px_-6px_rgba(15,23,42,0.18)]" : ""}`}>
                            <button
                              onClick={() => setSelectedLead(l)}
                              className={phoneLayout ? "block max-w-full line-clamp-2 [overflow-wrap:anywhere] text-left text-[12px] font-bold leading-snug text-slate-900" : "text-[12px] font-bold text-[#0B1E6E] hover:underline text-left [overflow-wrap:anywhere] block max-w-full"}
                              title={l.name}
                            >
                              {l.name}
                            </button>
                            <p className={phoneLayout ? "mt-0.5 truncate font-mono text-[11px] text-slate-500" : "text-[10px] text-slate-500 font-mono mt-0.5 [overflow-wrap:anywhere]"}>{isAdmin ? l.phone : maskPhone(l.phone)}</p>
                            <MissedCountBadge count={l.missedTaskCount} />
                          </td>
                          {/* Same column set/order as the header above — one
                              array, filtered+sorted by the same adminColumnOrder,
                              so a row's cells always line up with their header
                              regardless of the custom order. */}
                          {([
                            adminVisibleColumns.email && {
                              key: "email" as const,
                              node: <td className="px-4 py-3 text-slate-600 align-top [overflow-wrap:anywhere]" title={l.email ? (isAdmin ? l.email : maskEmail(l.email)) : "—"}>{l.email ? (isAdmin ? l.email : maskEmail(l.email)) : "—"}</td>
                            },
                            adminVisibleColumns.assignedTo && {
                              key: "assignedTo" as const,
                              node: <td className="px-4 py-3 text-slate-700 font-medium align-top [overflow-wrap:anywhere]" title={l.assignedAgent || "Unassigned"}>{l.assignedAgent || "Unassigned"}</td>
                            },
                            adminVisibleColumns.date && {
                              key: "date" as const,
                              node: <td className="px-4 py-3 text-slate-500 align-top"><DateTimeLines {...dateTimeParts(l.createdAtStr)} sizeClass="text-[12px]" /></td>
                            },
                            adminVisibleColumns.property && {
                              key: "property" as const,
                              node: (
                                <td className="px-4 py-3 text-slate-700 font-medium align-top [overflow-wrap:anywhere]">
                                  <span className="flex items-center gap-1.5 flex-wrap" title={l.property || "Not set"}>
                                    {canAssignProperty ? (
                                      <SearchableSelect
                                        variant="inline"
                                        options={[NO_PROPERTY, ...properties.map(p => p.name)]}
                                        value={l.property || NO_PROPERTY}
                                        onChange={(v) => handlePropertyChange(l, v)}
                                        searchPlaceholder="Search property..."
                                        panelWidth={220}
                                        className="max-w-[150px] text-left"
                                      />
                                    ) : (l.property || "Not set")}
                                    <span
                                      className={`shrink-0 border rounded-lg px-1.5 py-0.5 text-[10px] font-semibold ${l.property ? "bg-emerald-50 text-emerald-700 border-emerald-200" : "bg-slate-50 text-slate-500 border-slate-200"}`}
                                      title={l.property ? "This lead has a property linked" : "No property linked yet"}
                                    >
                                      {l.property ? "Assigned" : "Unassigned"}
                                    </span>
                                  </span>
                                </td>
                              )
                            },
                            adminVisibleColumns.reassignedTo && {
                              key: "reassignedTo" as const,
                              node: (
                                <td className="px-4 py-3 text-slate-700 font-medium align-top [overflow-wrap:anywhere]">
                                  {l.previousAgent ? (
                                    <Tooltip text="Click to see activity log of this lead">
                                      <button type="button" onClick={() => setSelectedLead(l)} className="text-left hover:text-[#0B1E6E] hover:underline">
                                        <span className="block">{l.assignedAgent || "Unassigned"}</span>
                                        <span className="block text-[11px] text-slate-400 font-normal">from {l.previousAgent}</span>
                                      </button>
                                    </Tooltip>
                                  ) : "—"}
                                </td>
                              )
                            },
                            canSeeSource && adminVisibleColumns.source && {
                              key: "source" as const,
                              node: (
                                <td className="px-4 py-3 text-slate-700 font-medium align-top [overflow-wrap:anywhere]" title={l.source || "—"}>
                                  <PlatformLabel text={l.source || "—"} iconOnly />
                                </td>
                              )
                            },
                            adminVisibleColumns.status && {
                              key: "status" as const,
                              node: <td className="px-4 py-3 align-top">{renderStatusCell(l)}</td>
                            },
                            adminVisibleColumns.nextCallDate && {
                              key: "nextCallDate" as const,
                              node: <td className="px-4 py-3 text-slate-500 align-top"><NextCallCell next={nextCallFor(l)} sizeClass="text-[12px]" /></td>
                            },
                            adminVisibleColumns.actions && {
                              key: "actions" as const,
                              node: (
                                <td className="px-4 py-3 align-top">
                                  <LeadRowActionsMenu
                                    onWhatsApp={() => handleWhatsApp(l)}
                                    onCall={() => handleCall(l)}
                                    callAllowed={callAllowed}
                                    onDelete={isAdmin && !viewOnly ? () => openSingleDelete(l) : undefined}
                                  />
                                </td>
                              )
                            },
                            isAdmin && adminVisibleColumns.adSetName && {
                              key: "adSetName" as const,
                              node: <td className="px-4 py-3 text-slate-400 align-top [overflow-wrap:anywhere] italic" title="Not tracked yet — no ad-set-level data ingested">—</td>
                            },
                            canSeeCampaigns && adminVisibleColumns.campaign && {
                              key: "campaign" as const,
                              node: <td className="px-4 py-3 text-slate-700 font-medium align-top [overflow-wrap:anywhere]" title={l.campaign || "—"}>{l.campaign || "—"}</td>
                            },
                            adminVisibleColumns.notes && {
                              key: "notes" as const,
                              node: <td className="px-4 py-3 text-slate-600 align-top"><LeadNoteCell lead={l} onSaved={handleNoteSaved} sizeClass="text-[12px]" compact={phoneLayout} /></td>
                            },
                            adminVisibleColumns.propertyMatch && {
                              key: "propertyMatch" as const,
                              node: <td className="px-4 py-3 text-slate-400 align-top [overflow-wrap:anywhere] italic" title="Not tracked yet — no property-match scoring implemented">—</td>
                            }
                          ] as (false | { key: AdminColumnKey; node: React.ReactNode })[])
                            .filter((x): x is { key: AdminColumnKey; node: React.ReactNode } => !!x)
                            .sort((a, b) => adminColumnOrder.indexOf(a.key) - adminColumnOrder.indexOf(b.key))
                            .map(({ key, node }) => (
                              <React.Fragment key={key}>{node}</React.Fragment>
                            ))}
                        </tr>
                      )))
                    )}
                  </tbody>
                </table>
              </div>

              <TablePagination
                totalRows={serverTotalCount}
                countSuffix={dateRangeLabel(DATE_RANGE_OPTIONS.find(o => o.value === adminDateRange)?.label ?? "Custom", adminDateRange === "custom" ? adminCustomRange : null)}
                page={adminCurrentPage}
                rowsPerPage={adminRowsPerPage}
                onPageChange={goToAdminPage}
                onRowsPerPageChange={(n) => {
                  adminProgrammaticScroll.current = true;
                  setAdminRowsPerPage(n);
                  setAdminPage(1);
                  adminScrollRef.current?.scrollTo(0, 0);
                  requestAnimationFrame(() => {
                    requestAnimationFrame(() => { adminProgrammaticScroll.current = false; });
                  });
                }}
                rowLabel="Lead"
              />
            </div>
          </>
        ) : (
          /* Leads Analytics tab — real per-agent lead-quality breakdown */
          <div className="space-y-4">
            {analyticsDrilldown ? (
              <>
                {/* The lead list opened from a number — its own page, with a way back. */}
                <button
                  type="button"
                  onClick={closeAnalyticsDrilldown}
                  className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600 hover:text-slate-900"
                >
                  <ArrowLeft className="h-3.5 w-3.5" /> Back
                  <span className="font-normal text-slate-400">· {analyticsDrilldown.title}</span>
                </button>
            {/* Drill-down card — opened by clicking any manager/team-member
                name or number above. Shows the real matching Lead rows right
                here on the Analytics tab (no tab switch), same shape as the
                Leads tab's own table: Lead Name (search), Email, Status
                (live-editable), Assigned To, Date, Notes, Next Call Date,
                Campaign. */}
            {analyticsDrilldown && (
                <div className="bg-white border border-slate-100 rounded-2xl shadow-sm overflow-hidden animate-fade-in">
                  {renderAnalyticsToolbar(false)}
                  {analyticsDrilldownTotal === 0 && !analyticsDrilldownLoading ? (
                    <p className="text-xs text-slate-400 italic p-6">No leads match this view.</p>
                  ) : (
                    <>
                      <div className="overflow-x-auto">
                        <table className="w-full text-left text-[12px] border-collapse table-fixed min-w-[1200px]">
                          <colgroup>
                            <col />
                            <col />
                            <col />
                            <col />
                            <col />
                            <col />
                            <col />
                            {canSeeCampaigns && <col />}
                          </colgroup>
                          <thead className="sticky top-0 z-10 bg-white">
                            <tr className="border-b border-slate-200 text-left text-[11px] font-bold text-slate-800">
                              <th className="px-4 py-3 whitespace-nowrap">
                                {drilldownSearchOpen ? (
                                  <div className="flex items-center gap-1">
                                    <input
                                      autoFocus
                                      value={drilldownSearch}
                                      onChange={(e) => setDrilldownSearch(e.target.value)}
                                      onBlur={() => { if (!drilldownSearch) setDrilldownSearchOpen(false); }}
                                      placeholder="Search name or phone..."
                                      className="min-w-0 flex-1 bg-white border border-brand-400 rounded-md px-1.5 py-1 text-[11px] font-normal focus:outline-none"
                                    />
                                    <button
                                      onMouseDown={(e) => e.preventDefault()}
                                      onClick={() => { setDrilldownSearch(""); setDrilldownSearchOpen(false); }}
                                      className="text-slate-400 hover:text-slate-700 shrink-0"
                                      title="Close search"
                                    >
                                      <X className="h-3.5 w-3.5" />
                                    </button>
                                  </div>
                                ) : (
                                  <div className="flex items-center gap-1.5">
                                    Lead Name
                                    <button onClick={() => setDrilldownSearchOpen(true)} className="text-slate-400 hover:text-brand-700" title="Search">
                                      <Search className="h-3.5 w-3.5" />
                                    </button>
                                  </div>
                                )}
                              </th>
                              <th className="px-4 py-3 whitespace-nowrap">Email</th>
                              <th className="px-4 py-3 whitespace-nowrap">
                                <SearchableMultiSelect
                                  variant="inline"
                                  label="Status"
                                  options={PICKABLE_STATUS_OPTIONS}
                                  selected={drilldownStatusPick}
                                  onChange={setDrilldownStatusPick}
                                  searchPlaceholder="Search status..."
                                  panelWidth={208}
                                />
                              </th>
                              <th className="px-4 py-3 whitespace-nowrap">
                                <SearchableMultiSelect
                                  variant="inline"
                                  label="Assigned To"
                                  options={agentsList}
                                  selected={drilldownAssignedPick}
                                  onChange={setDrilldownAssignedPick}
                                  searchPlaceholder="Search agents..."
                                  panelWidth={208}
                                />
                              </th>
                              <th className="px-4 py-3 whitespace-nowrap"><DateSortButton dir={drilldownSortDir} onChange={setDrilldownSortDir} /></th>
                              <th className="px-4 py-3 whitespace-nowrap">Notes</th>
                              <th className="px-4 py-3 whitespace-nowrap">Next Call Date</th>
                              {canSeeCampaigns && (
                              <th className="px-4 py-3 whitespace-nowrap">
                                <SearchableMultiSelect
                                  variant="inline"
                                  label="Campaign"
                                  options={adminCampaignsList}
                                  selected={drilldownCampaignPick}
                                  onChange={setDrilldownCampaignPick}
                                  searchPlaceholder="Search campaigns..."
                                  align="right"
                                  panelWidth={224}
                                />
                              </th>
                              )}
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100">
                            {analyticsDrilldownLoading && analyticsDrilldownRows.length === 0 ? (
                              <TableRowsSkeleton rows={6} columns={8} />
                            ) : (
                              analyticsDrilldownRows.map((l) => (
                              <tr key={l.id} onClick={openOnRowClick(() => setSelectedLead(l))} className={LEAD_ROW_CLASS}>
                                <td className="px-4 py-3 align-top overflow-hidden">
                                  <button
                                    onClick={() => setSelectedLead(l)}
                                    className="text-[12px] font-bold text-[#0B1E6E] hover:underline text-left [overflow-wrap:anywhere] block max-w-full"
                                    title={l.name}
                                  >
                                    {l.name}
                                  </button>
                                  <p className="text-[10px] text-slate-500 font-mono mt-0.5 [overflow-wrap:anywhere]">{isAdmin ? l.phone : maskPhone(l.phone)}</p>
                                  <MissedCountBadge count={l.missedTaskCount} />
                                </td>
                                <td className="px-4 py-3 text-slate-600 align-top [overflow-wrap:anywhere]" title={l.email ? (isAdmin ? l.email : maskEmail(l.email)) : "—"}>{l.email ? (isAdmin ? l.email : maskEmail(l.email)) : "—"}</td>
                                <td className="px-4 py-3 align-top">
                                  {renderStatusCell(l)}
                                </td>
                                <td className="px-4 py-3 text-slate-700 font-medium align-top [overflow-wrap:anywhere]" title={l.assignedAgent || "Unassigned"}>{l.assignedAgent || "Unassigned"}</td>
                                <td className="px-4 py-3 text-slate-500 align-top"><DateTimeLines {...dateTimeParts(l.createdAtStr)} sizeClass="text-[12px]" /></td>
                                <td className="px-4 py-3 text-slate-600 align-top"><LeadNoteCell lead={l} onSaved={handleNoteSaved} sizeClass="text-[12px]" /></td>
                                <td className="px-4 py-3 text-slate-500 align-top"><NextCallCell next={nextCallFor(l)} sizeClass="text-[12px]" /></td>
                                {canSeeCampaigns && (
                                <td className="px-4 py-3 text-slate-700 font-medium align-top [overflow-wrap:anywhere]" title={l.campaign || "—"}>
                              {l.campaign || "—"}
                            </td>
                                )}
                              </tr>
                              ))
                            )}
                          </tbody>
                        </table>
                      </div>

                      <TablePagination
                        {...analyticsDrilldownPaginationProps}
                        rowLabel="Lead"
                      />
                    </>
                  )}
                </div>
            )}

              </>
            ) : (
            <>
            <div className="bg-white border border-slate-100 rounded-2xl shadow-sm overflow-hidden">
              {renderAnalyticsToolbar(true)}

              <>
                {isAdmin ? (
                  <>
                  <div className="overflow-x-auto">
                    <table
                      className="w-full text-left text-xs border-collapse table-fixed"
                      style={{ minWidth: (1 + ANALYTICS_COLUMNS.filter(c => analyticsVisibleColumns[c.key]).length) * 150 }}
                    >
                      <colgroup>
                        {/* Wider name column: the name, its "+N" team pill and the chevron share it. */}
                        <col className="w-[220px]" />
                        {analyticsVisibleColumns.teamTotal && <col />}
                        {analyticsVisibleColumns.total && <col />}
                        {analyticsVisibleColumns.qualified && <col />}
                        {analyticsVisibleColumns.unqualified && <col />}
                        {analyticsVisibleColumns.siteVisits && <col />}
                        {analyticsVisibleColumns.qlPct && <col />}
                        {analyticsVisibleColumns.ql2svPct && <col />}
                      </colgroup>
                      <thead>
                        <tr className="border-b border-slate-200 text-left text-xs font-bold text-slate-800">
                          {/* Name stays in view while the numbers scroll sideways (phones). */}
                          <th className="px-4 py-3 whitespace-nowrap sticky left-0 z-10 bg-white">
                            {analyticsManagerSearchOpen ? (
                              <div className="flex items-center gap-1">
                                <input
                                  autoFocus
                                  value={analyticsManagerSearch}
                                  onChange={(e) => setAnalyticsManagerSearch(e.target.value)}
                                  onBlur={() => { if (!analyticsManagerSearch) setAnalyticsManagerSearchOpen(false); }}
                                  placeholder="Search member..."
                                  className="min-w-0 flex-1 bg-white border border-brand-400 rounded-md px-1.5 py-1 text-[11px] font-normal focus:outline-none"
                                />
                                <button
                                  onMouseDown={(e) => e.preventDefault()}
                                  onClick={() => { setAnalyticsManagerSearch(""); setAnalyticsManagerSearchOpen(false); }}
                                  className="text-slate-400 hover:text-slate-700 shrink-0"
                                  title="Close search"
                                >
                                  <X className="h-3.5 w-3.5" />
                                </button>
                              </div>
                            ) : (
                              <div className="flex items-center gap-1.5">
                                Member Name
                                <button onClick={() => setAnalyticsManagerSearchOpen(true)} className="text-slate-400 hover:text-brand-700" title="Search">
                                  <Search className="h-3 w-3" />
                                </button>
                              </div>
                            )}
                          </th>
                          {analyticsVisibleColumns.teamTotal && <th className="px-4 py-3 whitespace-nowrap">Team Total Leads</th>}
                          {analyticsVisibleColumns.total && <th className="px-4 py-3 whitespace-nowrap">Total Leads Assigned</th>}
                          {analyticsVisibleColumns.qualified && <th className="px-4 py-3 whitespace-nowrap">Qualified Leads</th>}
                          {analyticsVisibleColumns.unqualified && <th className="px-4 py-3 whitespace-nowrap">Unqualified Leads</th>}
                          {analyticsVisibleColumns.siteVisits && <th className="px-4 py-3 whitespace-nowrap">Site Visit Leads</th>}
                          {analyticsVisibleColumns.qlPct && <th className="px-4 py-3 whitespace-nowrap">QL&apos;s %age</th>}
                          {analyticsVisibleColumns.ql2svPct && <th className="px-4 py-3 whitespace-nowrap">QL2SV %age</th>}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 text-slate-700">
                        {!analyticsReady || (isDataLoading && analyticsPageRows.length === 0) ? (
                          <TableRowsSkeleton rows={8} columns={1 + ANALYTICS_COLUMNS.filter(c => analyticsVisibleColumns[c.key]).length} />
                        ) : analyticsPageRows.length === 0 ? (
                          <tr>
                            <td colSpan={1 + ANALYTICS_COLUMNS.filter(c => analyticsVisibleColumns[c.key]).length} className="px-4 py-10 text-center">
                              <p className="text-sm font-semibold text-slate-600">No leads in this date range</p>
                              <p className="text-[11px] text-slate-400 mt-1">Try a wider date range or clear the filters above.</p>
                            </td>
                          </tr>
                        ) : analyticsPageRows.map(row => {
                          const isExpanded = expandedManagers.has(row.agentName);
                          const visibleColCount = ANALYTICS_COLUMNS.filter(c => analyticsVisibleColumns[c.key]).length;
                          const teamNames = [row.agentName, ...row.directReports.map(d => d.name)];
                          return (
                            <React.Fragment key={row.agentName}>
                              <tr className={`transition-colors ${isExpanded ? "bg-neutral-100 text-neutral-500" : "hover:bg-slate-50/60"}`}>
                                <td className={`px-4 py-3 font-bold sticky left-0 z-10 ${isExpanded ? "bg-neutral-100" : "bg-white"}`}>
                                  <div className="flex items-center gap-2 min-w-0">
                                    <StatCell
                                      value={row.agentName}
                                      onClick={() => openAnalyticsDrilldown(teamNames, null, `${row.agentName}'s Team — All Leads`)}
                                      className="truncate min-w-0"
                                    />
                                    {row.isManager && (
                                      <button
                                        type="button"
                                        onClick={() => toggleManagerExpand(row.agentName)}
                                        title={isExpanded ? "Collapse team" : "Expand team"}
                                        aria-expanded={isExpanded}
                                        className="shrink-0 text-slate-500 hover:text-slate-800"
                                      >
                                        {isExpanded ? <CircleMinus className="h-3 w-3" /> : <CirclePlus className="h-3 w-3" />}
                                      </button>
                                    )}
                                  </div>
                                </td>
                                {analyticsVisibleColumns.teamTotal && (
                                  <td className="px-4 py-3 font-semibold">
                                    <StatCell value={row.teamTotal} onClick={() => openAnalyticsDrilldown(teamNames, null, `${row.agentName}'s Team — All Leads`)} />
                                  </td>
                                )}
                                {analyticsVisibleColumns.total && (
                                  <td className="px-4 py-3 font-semibold">
                                    <StatCell value={row.total} onClick={() => openAnalyticsDrilldown(teamNames, null, `${row.agentName} — All Leads`)} />
                                  </td>
                                )}
                                {analyticsVisibleColumns.qualified && (
                                  <td className="px-4 py-3 font-semibold">
                                    <StatCell value={row.qualified} onClick={() => openAnalyticsDrilldown(teamNames, QUALIFIED_STATUS_OPTIONS, `${row.agentName} — Qualified Leads`)} />
                                  </td>
                                )}
                                {analyticsVisibleColumns.unqualified && (
                                  <td className="px-4 py-3 font-semibold">
                                    <StatCell value={row.unqualified} onClick={() => openAnalyticsDrilldown(teamNames, UNQUALIFIED_STATUSES, `${row.agentName} — Unqualified Leads`)} />
                                  </td>
                                )}
                                {analyticsVisibleColumns.siteVisits && (
                                  <td className="px-4 py-3 font-semibold">
                                    <StatCell value={row.siteVisits} onClick={() => openAnalyticsDrilldown(teamNames, SITE_VISIT_STATUSES, `${row.agentName} — Site Visit Leads`)} />
                                  </td>
                                )}
                                {analyticsVisibleColumns.qlPct && (
                                  <td className="px-4 py-3 font-semibold">
                                    <StatCell value={`${row.qlPct.toFixed(2)}%`} onClick={() => openAnalyticsDrilldown(teamNames, QUALIFIED_STATUS_OPTIONS, `${row.agentName} — Qualified Leads`)} />
                                  </td>
                                )}
                                {analyticsVisibleColumns.ql2svPct && (
                                  <td className="px-4 py-3 font-semibold">
                                    <StatCell value={`${row.ql2svPct.toFixed(2)}%`} onClick={() => openAnalyticsDrilldown(teamNames, SITE_VISIT_STATUSES, `${row.agentName} — Site Visit Leads`)} />
                                  </td>
                                )}
                              </tr>
                              {/* Team rows slide open/closed (always rendered so the
                                  close animates too). */}
                              {row.isManager && (
                                <tr className={isExpanded ? "" : "!border-t-0"} aria-hidden={!isExpanded}>
                                  <td colSpan={1 + visibleColCount} className="p-0 bg-white">
                                    <CollapsibleCell open={isExpanded} className="pl-4 sm:pl-40 pr-4 py-5">
                                      {row.directReports.length === 0 ? (
                                        <p className="text-[11px] text-slate-400 italic py-1">No team members reporting to {row.agentName} yet.</p>
                                      ) : (
                                        <PaginatedSubList items={row.directReports} rowLabel="Member">
                                          {(pageRows) => (
                                            <table
                                              className="w-full text-left text-xs border-collapse table-fixed"
                                              // Room for every column, so long headings don't run into the next one.
                                              style={{ minWidth: (1 + ANALYTICS_COLUMNS.filter(c => c.key !== "teamTotal" && analyticsVisibleColumns[c.key]).length) * 130 }}
                                            >
                                              <colgroup>
                                                <col />
                                                {analyticsVisibleColumns.total && <col />}
                                                {analyticsVisibleColumns.qualified && <col />}
                                                {analyticsVisibleColumns.unqualified && <col />}
                                                {analyticsVisibleColumns.siteVisits && <col />}
                                                {analyticsVisibleColumns.qlPct && <col />}
                                                {analyticsVisibleColumns.ql2svPct && <col />}
                                              </colgroup>
                                              <thead>
                                                <tr className="border-b border-slate-200 text-left text-xs font-bold text-slate-800">
                                                  <th className="px-4 py-3 align-bottom sticky left-0 z-10 bg-white">Team Member</th>
                                                  {analyticsVisibleColumns.total && <th className="px-4 py-3 align-bottom">Total Leads Assigned</th>}
                                                  {analyticsVisibleColumns.qualified && <th className="px-4 py-3 align-bottom">Qualified Leads</th>}
                                                  {analyticsVisibleColumns.unqualified && <th className="px-4 py-3 align-bottom">Unqualified Leads</th>}
                                                  {analyticsVisibleColumns.siteVisits && <th className="px-4 py-3 align-bottom">Site Visit Leads</th>}
                                                  {analyticsVisibleColumns.qlPct && <th className="px-4 py-3 align-bottom">QL&apos;s %age</th>}
                                                  {analyticsVisibleColumns.ql2svPct && <th className="px-4 py-3 align-bottom">QL2SV %age</th>}
                                                </tr>
                                              </thead>
                                              <tbody className="divide-y divide-slate-100 text-slate-800 border-b border-slate-100">
                                                {pageRows.map(member => (
                                                  <tr key={member.name}>
                                                    <td className="px-4 py-4 sticky left-0 z-10 bg-white">
                                                      <StatCell value={member.name} onClick={() => openAnalyticsDrilldown([member.name], null, `${member.name} — All Leads`)} />
                                                    </td>
                                                    {analyticsVisibleColumns.total && (
                                                      <td className="px-4 py-4">
                                                        <StatCell value={member.total} onClick={() => openAnalyticsDrilldown([member.name], null, `${member.name} — All Leads`)} />
                                                      </td>
                                                    )}
                                                    {analyticsVisibleColumns.qualified && (
                                                      <td className="px-4 py-4">
                                                        <StatCell value={member.qualified} onClick={() => openAnalyticsDrilldown([member.name], QUALIFIED_STATUS_OPTIONS, `${member.name} — Qualified Leads`)} />
                                                      </td>
                                                    )}
                                                    {analyticsVisibleColumns.unqualified && (
                                                      <td className="px-4 py-4">
                                                        <StatCell value={member.unqualified} onClick={() => openAnalyticsDrilldown([member.name], UNQUALIFIED_STATUSES, `${member.name} — Unqualified Leads`)} />
                                                      </td>
                                                    )}
                                                    {analyticsVisibleColumns.siteVisits && (
                                                      <td className="px-4 py-4">
                                                        <StatCell value={member.siteVisits} onClick={() => openAnalyticsDrilldown([member.name], SITE_VISIT_STATUSES, `${member.name} — Site Visit Leads`)} />
                                                      </td>
                                                    )}
                                                    {analyticsVisibleColumns.qlPct && (
                                                      <td className="px-4 py-4">
                                                        <StatCell value={`${member.qlPct.toFixed(2)}%`} onClick={() => openAnalyticsDrilldown([member.name], QUALIFIED_STATUS_OPTIONS, `${member.name} — Qualified Leads`)} />
                                                      </td>
                                                    )}
                                                    {analyticsVisibleColumns.ql2svPct && (
                                                      <td className="px-4 py-4">
                                                        <StatCell value={`${member.ql2svPct.toFixed(2)}%`} onClick={() => openAnalyticsDrilldown([member.name], SITE_VISIT_STATUSES, `${member.name} — Site Visit Leads`)} />
                                                      </td>
                                                    )}
                                                  </tr>
                                                ))}
                                              </tbody>
                                            </table>
                                          )}
                                        </PaginatedSubList>
                                      )}
                                    </CollapsibleCell>
                                  </td>
                                </tr>
                              )}
                            </React.Fragment>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>

                  <TablePagination
                    totalRows={adminAgentBreakdown.length}
                    page={analyticsCurrentPage}
                    rowsPerPage={analyticsRowsPerPage}
                    onPageChange={setAnalyticsPage}
                    onRowsPerPageChange={setAnalyticsRowsPerPage}
                  />
                  </>
                ) : (
                  // Manager viewer: scopeForCaller already restricts this tab
                  // to exactly one row (the manager's own) — a "Manager Name"
                  // table with one row and a click to expand it is a pointless
                  // extra layer, so skip straight to a flat list: the manager's
                  // own individual stats as the first row, then each direct
                  // report, using the same "Team Member" columns the nested
                  // view already used. See project_crm_role_based_lead_scoping
                  // memory (2026-10-10).
                  (() => {
                    const ownRow = adminAgentBreakdown[0];
                    // The manager (when holding leads) and each direct report.
                    const flatMembers = ownRow ? ownRow.directReports : [];
                    if (!analyticsReady || (isDataLoading && flatMembers.length === 0)) {
                      return <TableRowsSkeleton rows={6} columns={1 + ANALYTICS_COLUMNS.filter(c => c.key !== "teamTotal" && analyticsVisibleColumns[c.key]).length} />;
                    }
                    if (flatMembers.length === 0) {
                      return (
                        <div className="px-4 py-10 text-center">
                          <p className="text-sm font-semibold text-slate-600">No leads in this date range</p>
                          <p className="text-[11px] text-slate-400 mt-1">Try a wider date range or clear the filters above.</p>
                        </div>
                      );
                    }
                    return (
                      <div className="overflow-x-auto">
                        <PaginatedSubList items={flatMembers} rowLabel="Member">
                          {(pageRows) => (
                            <table
                              className="w-full text-left text-xs border-collapse table-fixed"
                              // Room for every column on a phone (it scrolls sideways) instead of squeezing them together.
                              style={{ minWidth: (1 + ANALYTICS_COLUMNS.filter(c => c.key !== "teamTotal" && analyticsVisibleColumns[c.key]).length) * 140 }}
                            >
                              <colgroup>
                                <col />
                                {analyticsVisibleColumns.total && <col />}
                                {analyticsVisibleColumns.qualified && <col />}
                                {analyticsVisibleColumns.unqualified && <col />}
                                {analyticsVisibleColumns.siteVisits && <col />}
                                {analyticsVisibleColumns.qlPct && <col />}
                                {analyticsVisibleColumns.ql2svPct && <col />}
                              </colgroup>
                              <thead>
                                <tr className="border-b border-slate-200 text-left text-xs font-bold text-slate-800">
                                  <th className="px-4 py-3 whitespace-nowrap sticky left-0 z-10 bg-white">Team Member</th>
                                  {analyticsVisibleColumns.total && <th className="px-4 py-3 whitespace-nowrap">Total Leads Assigned</th>}
                                  {analyticsVisibleColumns.qualified && <th className="px-4 py-3 whitespace-nowrap">Qualified Leads</th>}
                                  {analyticsVisibleColumns.unqualified && <th className="px-4 py-3 whitespace-nowrap">Unqualified Leads</th>}
                                  {analyticsVisibleColumns.siteVisits && <th className="px-4 py-3 whitespace-nowrap">Site Visit Leads</th>}
                                  {analyticsVisibleColumns.qlPct && <th className="px-4 py-3 whitespace-nowrap">QL&apos;s %age</th>}
                                  {analyticsVisibleColumns.ql2svPct && <th className="px-4 py-3 whitespace-nowrap">QL2SV %age</th>}
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-slate-100 text-slate-700">
                                {pageRows.map(member => (
                                  <tr key={member.name}>
                                    <td className="px-4 py-3 font-semibold sticky left-0 z-10 bg-white">
                                      <StatCell value={member.name} onClick={() => openAnalyticsDrilldown([member.name], null, `${member.name} — All Leads`)} />
                                    </td>
                                    {analyticsVisibleColumns.total && (
                                      <td className="px-4 py-3">
                                        <StatCell value={member.total} onClick={() => openAnalyticsDrilldown([member.name], null, `${member.name} — All Leads`)} />
                                      </td>
                                    )}
                                    {analyticsVisibleColumns.qualified && (
                                      <td className="px-4 py-3">
                                        <StatCell value={member.qualified} onClick={() => openAnalyticsDrilldown([member.name], QUALIFIED_STATUS_OPTIONS, `${member.name} — Qualified Leads`)} />
                                      </td>
                                    )}
                                    {analyticsVisibleColumns.unqualified && (
                                      <td className="px-4 py-3">
                                        <StatCell value={member.unqualified} onClick={() => openAnalyticsDrilldown([member.name], UNQUALIFIED_STATUSES, `${member.name} — Unqualified Leads`)} />
                                      </td>
                                    )}
                                    {analyticsVisibleColumns.siteVisits && (
                                      <td className="px-4 py-3">
                                        <StatCell value={member.siteVisits} onClick={() => openAnalyticsDrilldown([member.name], SITE_VISIT_STATUSES, `${member.name} — Site Visit Leads`)} />
                                      </td>
                                    )}
                                    {analyticsVisibleColumns.qlPct && (
                                      <td className="px-4 py-3">
                                        <StatCell value={`${member.qlPct.toFixed(2)}%`} onClick={() => openAnalyticsDrilldown([member.name], QUALIFIED_STATUS_OPTIONS, `${member.name} — Qualified Leads`)} />
                                      </td>
                                    )}
                                    {analyticsVisibleColumns.ql2svPct && (
                                      <td className="px-4 py-3">
                                        <StatCell value={`${member.ql2svPct.toFixed(2)}%`} onClick={() => openAnalyticsDrilldown([member.name], SITE_VISIT_STATUSES, `${member.name} — Site Visit Leads`)} />
                                      </td>
                                    )}
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          )}
                        </PaginatedSubList>
                      </div>
                    );
                  })()
                )}
              </>
            </div>

            {/* Property card — the same numbers per property (same filters). */}
            <div className="bg-white border border-slate-100 rounded-2xl shadow-sm overflow-hidden">
              <div className="overflow-x-auto">
                <table
                  className="w-full text-left text-xs border-collapse table-fixed"
                  style={{ minWidth: (1 + PROPERTY_COLUMN_KEYS.filter(k => analyticsVisibleColumns[k]).length) * 150 }}
                >
                  <colgroup>
                    <col className="w-[220px]" />
                    {PROPERTY_COLUMN_KEYS.filter(k => analyticsVisibleColumns[k]).map(k => <col key={k} />)}
                  </colgroup>
                  <thead>
                    <tr className="border-b border-slate-200 text-left text-xs font-bold text-slate-800">
                      <th className="px-4 py-3 whitespace-nowrap sticky left-0 z-10 bg-white">
                        {propertySearchOpen ? (
                          <div className="flex items-center gap-1">
                            <input
                              autoFocus
                              value={propertySearch}
                              onChange={(e) => { setPropertySearch(e.target.value); setPropertyPage(1); }}
                              onBlur={() => { if (!propertySearch) setPropertySearchOpen(false); }}
                              placeholder="Search property..."
                              className="min-w-0 flex-1 bg-white border border-brand-400 rounded-md px-1.5 py-1 text-[11px] font-normal focus:outline-none"
                            />
                            <button
                              onMouseDown={(e) => e.preventDefault()}
                              onClick={() => { setPropertySearch(""); setPropertySearchOpen(false); }}
                              className="text-slate-400 hover:text-slate-700 shrink-0"
                              title="Close search"
                            >
                              <X className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        ) : (
                          <div className="flex items-center gap-1.5">
                            Property Name
                            <button onClick={() => setPropertySearchOpen(true)} className="text-slate-400 hover:text-brand-700" title="Search">
                              <Search className="h-3 w-3" />
                            </button>
                          </div>
                        )}
                      </th>
                      {analyticsVisibleColumns.total && <th className="px-4 py-3 whitespace-nowrap">Total Leads Assigned</th>}
                      {analyticsVisibleColumns.qualified && <th className="px-4 py-3 whitespace-nowrap">Qualified Leads</th>}
                      {analyticsVisibleColumns.unqualified && <th className="px-4 py-3 whitespace-nowrap">Unqualified Leads</th>}
                      {analyticsVisibleColumns.siteVisits && <th className="px-4 py-3 whitespace-nowrap">Site Visit Leads</th>}
                      {analyticsVisibleColumns.qlPct && <th className="px-4 py-3 whitespace-nowrap">QL&apos;s %age</th>}
                      {analyticsVisibleColumns.ql2svPct && <th className="px-4 py-3 whitespace-nowrap">QL2SV %age</th>}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-slate-700">
                    {!propertyReady ? (
                      <TableRowsSkeleton rows={4} columns={1 + PROPERTY_COLUMN_KEYS.filter(k => analyticsVisibleColumns[k]).length} />
                    ) : propertyPageRows.length === 0 ? (
                      <tr>
                        <td colSpan={1 + PROPERTY_COLUMN_KEYS.filter(k => analyticsVisibleColumns[k]).length} className="px-4 py-10 text-center">
                          <p className="text-sm font-semibold text-slate-600">No leads in this date range</p>
                          <p className="text-[11px] text-slate-400 mt-1">Try a wider date range or clear the filters above.</p>
                        </td>
                      </tr>
                    ) : propertyPageRows.map(r => (
                      <tr key={r.propertyId ?? "none"} className="hover:bg-slate-50/60 transition-colors">
                        <td className="px-4 py-3 font-bold text-slate-800 truncate sticky left-0 z-10 bg-white" title={r.name}>{r.name}</td>
                        {analyticsVisibleColumns.total && (
                          <td className="px-4 py-3 font-semibold">
                            <StatCell value={r.total} onClick={() => openAnalyticsDrilldown(null, null, `${r.name} — All Leads`, r.propertyId)} />
                          </td>
                        )}
                        {analyticsVisibleColumns.qualified && (
                          <td className="px-4 py-3 font-semibold">
                            <StatCell value={r.qualified} onClick={() => openAnalyticsDrilldown(null, QUALIFIED_STATUS_OPTIONS, `${r.name} — Qualified Leads`, r.propertyId)} />
                          </td>
                        )}
                        {analyticsVisibleColumns.unqualified && (
                          <td className="px-4 py-3 font-semibold">
                            <StatCell value={r.unqualified} onClick={() => openAnalyticsDrilldown(null, UNQUALIFIED_STATUSES, `${r.name} — Unqualified Leads`, r.propertyId)} />
                          </td>
                        )}
                        {analyticsVisibleColumns.siteVisits && (
                          <td className="px-4 py-3 font-semibold">
                            <StatCell value={r.siteVisits} onClick={() => openAnalyticsDrilldown(null, SITE_VISIT_STATUSES, `${r.name} — Site Visit Leads`, r.propertyId)} />
                          </td>
                        )}
                        {analyticsVisibleColumns.qlPct && (
                          <td className="px-4 py-3 font-semibold">
                            <StatCell value={`${r.qlPct.toFixed(2)}%`} onClick={() => openAnalyticsDrilldown(null, QUALIFIED_STATUS_OPTIONS, `${r.name} — Qualified Leads`, r.propertyId)} />
                          </td>
                        )}
                        {analyticsVisibleColumns.ql2svPct && (
                          <td className="px-4 py-3 font-semibold">
                            <StatCell value={`${r.ql2svPct.toFixed(2)}%`} onClick={() => openAnalyticsDrilldown(null, SITE_VISIT_STATUSES, `${r.name} — Site Visit Leads`, r.propertyId)} />
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <TablePagination
                totalRows={propertyRows.length}
                page={propertyCurrentPage}
                rowsPerPage={propertyRowsPerPage}
                onPageChange={setPropertyPage}
                onRowsPerPageChange={(n) => { setPropertyRowsPerPage(n); setPropertyPage(1); }}
              />
            </div>

            {/* RNR Analysis — Total Leads and Date are real; the two call-attempt
                averages and AI Notes have no data source anywhere in this app
                yet (see comment on rnrLeads above), so they honestly show "—". */}
            <div className="bg-white border border-slate-100 rounded-2xl shadow-sm overflow-clip p-6">
              <div className="mobile-sticky-head -mx-6 px-6 -mt-6 pt-6 pb-3 mb-1 rounded-t-2xl flex flex-wrap items-center justify-between gap-3">
                <h3 className="ui-section-title">RNR Analysis</h3>
                {rnrSearchOpen ? (
                  <div className="flex items-center gap-1">
                    <input
                      autoFocus
                      value={rnrSearch}
                      onChange={(e) => setRnrSearch(e.target.value)}
                      onBlur={() => { if (!rnrSearch) setRnrSearchOpen(false); }}
                      placeholder="Search lead name..."
                      className="w-40 bg-white border border-brand-400 rounded-md px-1.5 py-1 text-[11px] font-normal focus:outline-none"
                    />
                    <button
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => { setRnrSearch(""); setRnrSearchOpen(false); }}
                      className="text-slate-400 hover:text-slate-700 shrink-0"
                      title="Close search"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ) : (
                  <button type="button" onClick={() => setRnrSearchOpen(true)} className="flex items-center gap-1.5 text-xs font-bold text-slate-800 hover:text-brand-700" title="Search">
                    Lead Name <Search className="h-3.5 w-3.5 text-slate-400" />
                  </button>
                )}
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs border-collapse table-fixed min-w-[750px]">
                  <colgroup>
                    <col />
                    <col />
                    <col />
                    <col />
                    <col />
                  </colgroup>
                  <thead>
                    <tr className="border-b border-slate-200 text-left text-xs font-bold text-slate-800">
                      <th className="px-4 py-3 whitespace-nowrap">Total Leads</th>
                      <th className="px-4 py-3 whitespace-nowrap">Avg Call Back Initiation<br />Per Lead / Day</th>
                      <th className="px-4 py-3 whitespace-nowrap">Avg Calling Per Lead<br />before dead</th>
                      <th className="px-4 py-3 whitespace-nowrap">Date</th>
                      <th className="px-4 py-3 whitespace-nowrap">AI Notes</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-slate-700">
                    <tr>
                      <td className="px-4 py-3 font-bold">{isDataLoading ? <LineSkeleton width={24} height={14} /> : rnrLeads.length}</td>
                      <td className="px-4 py-3" title="Calls made with the Call button per RNR lead, per day it was called">{!propertyReady ? <LineSkeleton width={24} height={14} /> : rnrAverages.callsPerLeadPerDay == null ? "—" : formatAverage(rnrAverages.callsPerLeadPerDay)}</td>
                      <td className="px-4 py-3" title="Calls made with the Call button per Dead Lead, before it was marked dead">{!propertyReady ? <LineSkeleton width={24} height={14} /> : rnrAverages.callsBeforeDead == null ? "—" : formatAverage(rnrAverages.callsBeforeDead)}</td>
                      <td className="px-4 py-3">{rnrMostRecentActivity ? adminFormatDateTime(rnrMostRecentActivity) : "—"}</td>
                      <td className="px-4 py-3 text-slate-400 italic" title="Needs an AI-analysis pipeline — not built yet">—</td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </div>
            </>
            )}
          </div>
        )}

        <AddLeadModal
          isOpen={isAddOpen}
          onClose={() => setIsAddOpen(false)}
          onSubmitManual={handleAddManualLead}
          onSubmitBulk={handleAddBulkLeads}
          agentsList={uploadAssignableUsers(users, currentUser).map(u => u.name)}
          propertiesList={propertiesList}
          bulkAgentsList={uploadAssignableUsers(users, currentUser).map(u => ({ id: u.id, name: u.name }))}
          bulkPropertiesList={properties.map(p => ({ id: p.id, name: p.name }))}
          canUseBulkTab={isAdmin || !!currentUser?.canBulkUploadCrmLeads}
          canSetStatus={isAdmin}
        />

        {/* Assign/Reshuffle Leads modal — same as Data Calling: Property must
            be picked before Assignee unlocks (it scopes who's eligible), and
            confirm stays disabled until both hold a value. The assignee list
            never includes the person reassigning, and a Manager only sees
            their own direct reports (lib/leadAssignment.ts). */}
        {canBulkAssign && assignFlowMode && createPortal(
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
                    ? `Reshuffling ${flowTargetLeads.length} assigned lead${flowTargetLeads.length === 1 ? "" : "s"}.`
                    : `Assigning ${flowTargetLeads.length} unassigned lead${flowTargetLeads.length === 1 ? "" : "s"}.`}
                </p>

                <div className="space-y-2">
                  <label className="block text-[12.5px] font-bold text-black">Select Property</label>
                  {reshuffleSetsProperty ? (
                    // One property — it's set on the leads.
                    <SearchableSelect
                      variant="boxed"
                    className="disabled:!bg-[#E5E5E5] disabled:!opacity-100 [&_svg]:text-slate-900"
                      value={Array.from(assignPropertyIds)[0] ?? ""}
                      onChange={(id) => { setAssignPropertyIds(new Set(id ? [id] : [])); setAssignAssigneeIds([]); }}
                      options={properties.map(p => ({ value: p.id, label: p.name }))}
                      placeholder="Select property"
                      searchPlaceholder="Search property..."
                    />
                  ) : (
                    <SearchableMultiSelect
                      variant="boxed"
                    className="disabled:!bg-[#E5E5E5] disabled:!opacity-100 [&_svg]:text-slate-900"
                      selected={Array.from(assignPropertyIds)}
                      onChange={(ids) => { setAssignPropertyIds(new Set(ids)); setAssignAssigneeIds([]); }}
                      options={properties.map(p => ({ value: p.id, label: p.name }))}
                      placeholder="Select property"
                      searchPlaceholder="Search property..."
                    />
                  )}
                </div>

                <div className="space-y-2">
                  <label className="block text-[12.5px] font-bold text-black">
                    {assignFlowMode === "reshuffle" ? "Select Reshuffle Assignee" : "Select Assignee"}
                  </label>
                  <SearchableMultiSelect
                    variant="boxed"
                    className="disabled:!bg-[#E5E5E5] disabled:!opacity-100 [&_svg]:text-slate-900"
                    selected={assignAssigneeIds}
                    onChange={setAssignAssigneeIds}
                    options={assigneeOptions.map(u => ({ value: u.id, label: u.name }))}
                    disabled={assignPropertyIds.size === 0 && !adminReshuffle}
                    placeholder="Select Member"
                    searchPlaceholder="Search assignee..."
                  />
                  {assignAssigneeIds.length > 1 && (
                    <p className="text-[11px] text-slate-400">Leads will be split evenly between the {assignAssigneeIds.length} selected members.</p>
                  )}
                  {assignPropertyIds.size > 0 && assigneeOptions.length === 0 && (
                    <p className="text-[11px] text-slate-400 italic">
                      {isAdmin ? "No eligible members for the selected properties." : "None of your direct reports are eligible for the selected properties."}
                    </p>
                  )}
                </div>

                {!adminReshuffle && (
                <div className="space-y-2">
                  <label htmlFor="assign-note" className="block text-[12.5px] font-bold text-black">
                    Note <span className="text-red-600">*</span>
                  </label>
                  <textarea
                    id="assign-note"
                    value={assignNote}
                    onChange={(e) => setAssignNote(e.target.value)}
                    rows={3}
                    maxLength={2000}
                    placeholder={assignFlowMode === "reshuffle" ? "Why are these leads being reshuffled? e.g. Agent on leave this week" : "Anything the agent should know? e.g. Interested in 2BHK, call after 6 pm"}
                    className="w-full bg-white border border-slate-200 rounded-md shadow-md px-3 py-2 text-xs text-slate-800 resize-y focus:outline-none focus:border-[#0B1E6E]"
                  />
                  <p className="text-[11px] text-slate-400">Required. Saved as the lead&apos;s note and in its activity history.</p>
                </div>
                )}
              </div>
              {assignError && (
                <div className="mx-6 mt-5 p-2.5 bg-red-50 border border-red-100 text-[11px] text-red-700 rounded-xl font-bold flex items-center gap-2">
                  <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                  <span>{assignError}</span>
                </div>
              )}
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
                  {assignSubmitting ? "Saving..." : assignFlowMode === "reshuffle" ? "Reshuffle" : "Assign"}
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}

        {/* Bulk Change Property — same modal shell as Assign/Reshuffle,
            simpler: one property picker (no assignee split) + required note. */}
        {canBulkChangeProperty && propertyFlowOpen && createPortal(
          <div className="fixed inset-0 z-[100] flex items-center justify-center p-4">
            <div className="fixed inset-0 bg-slate-900/40" onClick={closePropertyFlow} />
            <div className="relative bg-white rounded-2xl shadow-2xl w-full max-w-md">
              <div className="px-6 pt-6 pb-4 border-b border-slate-100">
                <h3 className="ui-title">Change Property</h3>
              </div>
              <div className="px-6 py-5 space-y-5">
                <p className="text-xs text-slate-500">
                  Changing the property for {selectedLeadList.length} selected lead{selectedLeadList.length === 1 ? "" : "s"}.
                </p>

                <div className="space-y-1.5">
                  <label className="block text-sm font-bold text-slate-800">New Property</label>
                  <SearchableSelect
                    variant="field"
                    value={bulkPropertyId}
                    onChange={setBulkPropertyId}
                    options={properties.map(p => ({ value: p.id, label: p.name }))}
                    placeholder="Select property"
                    searchPlaceholder="Search property..."
                  />
                </div>

                <div className="space-y-1.5">
                  <label htmlFor="bulk-property-note" className="block text-sm font-bold text-slate-800">
                    Note <span className="text-red-600">*</span>
                  </label>
                  <textarea
                    id="bulk-property-note"
                    value={bulkPropertyNote}
                    onChange={(e) => setBulkPropertyNote(e.target.value)}
                    rows={3}
                    maxLength={2000}
                    placeholder="Why are these leads moving to this property?"
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2.5 text-sm text-slate-800 resize-y focus:outline-none focus:border-brand-500"
                  />
                  <p className="text-[11px] text-slate-400">Required. Saved as each lead&apos;s note and in its activity history.</p>
                </div>
              </div>
              {bulkPropertyError && (
                <div className="mx-6 mb-4 p-2.5 bg-red-50 border border-red-100 text-[11px] text-red-700 rounded-xl font-bold flex items-center gap-2">
                  <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                  <span>{bulkPropertyError}</span>
                </div>
              )}
              <div className="flex items-center justify-end gap-3 px-6 py-4 border-t border-slate-100">
                <button
                  type="button"
                  disabled={bulkPropertySubmitting}
                  onClick={closePropertyFlow}
                  className="ui-btn ui-btn-secondary disabled:opacity-50"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={!bulkPropertyId || !bulkPropertyNote.trim() || bulkPropertySubmitting}
                  onClick={confirmBulkSetProperty}
                  className={`ui-btn ui-btn-primary ${
 bulkPropertyId && bulkPropertyNote.trim() && !bulkPropertySubmitting ? " " : "bg-slate-300 cursor-not-allowed"
 }`}
                >
                  {bulkPropertySubmitting ? "Saving..." : "Change Property"}
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}

        {/* Admin-only: bulk phone-number search — paste a list or upload a
            .csv/.txt file, see which already exist as leads. */}
        {isSuperAdmin && phoneSearchOpen && createPortal(
          <div className="fixed inset-0 z-[100] flex items-center justify-center p-4">
            <div className="fixed inset-0 bg-slate-900/40" onClick={closePhoneSearch} />
            <div className="relative bg-white rounded-2xl shadow-2xl w-full max-w-2xl max-h-[85vh] flex flex-col">
              <div className="px-6 pt-6 pb-4 border-b border-slate-100 shrink-0">
                <h3 className="ui-title">Search Multiple Phone Numbers</h3>
                <p className="ui-desc mt-1">Paste a list (one per line, or comma-separated) or upload a .csv/.txt file. Up to 2,000 at once.</p>
              </div>

              <div className="px-6 py-5 space-y-4 overflow-y-auto">
                <textarea
                  value={phoneSearchInput}
                  onChange={(e) => setPhoneSearchInput(e.target.value)}
                  rows={10}
                  placeholder={"8520837019\n8680013313\n8178060283\n..."}
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2.5 text-sm font-mono text-slate-800 resize-y focus:outline-none focus:border-brand-500"
                />
                <div className="flex items-center justify-between gap-3">
                  <input
                    type="file"
                    ref={phoneSearchFileRef}
                    onChange={handlePhoneSearchFile}
                    accept=".csv,.txt"
                    className="hidden"
                  />
                  <button
                    type="button"
                    onClick={() => phoneSearchFileRef.current?.click()}
                    className="inline-flex items-center gap-1.5 text-xs font-bold text-[#0B1E6E] hover:underline"
                  >
                    <Upload className="h-3.5 w-3.5" />
                    Upload .csv / .txt
                  </button>
                  <span className="text-[11px] text-slate-400">
                    {parsePhoneTokens(phoneSearchInput).length} number{parsePhoneTokens(phoneSearchInput).length === 1 ? "" : "s"} ready
                  </span>
                </div>
              </div>
              {phoneSearchError && (
                <div className="mx-6 mb-4 p-2.5 bg-red-50 border border-red-100 text-[11px] text-red-700 rounded-xl font-bold flex items-center gap-2 shrink-0">
                  <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                  <span>{phoneSearchError}</span>
                </div>
              )}
              <div className="flex items-center justify-end gap-3 px-6 py-4 border-t border-slate-100 shrink-0">
                <button
                  type="button"
                  onClick={closePhoneSearch}
                  className="ui-btn ui-btn-secondary"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={runPhoneSearch}
                  className="ui-btn ui-btn-primary"
                >
                  Search
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}

        {/* Delete confirmation — same modal shell as the Assign/Reshuffle flow. */}
        {isAdmin && deleteTarget && createPortal(
          <div className="fixed inset-0 z-[100] flex items-center justify-center p-4">
            <div className="fixed inset-0 bg-slate-900/40" onClick={closeDeleteDialog} />
            <div className="relative bg-white rounded-2xl shadow-2xl w-full max-w-md">
              <div className="px-6 pt-6 pb-4 border-b border-slate-100">
                <h3 className="ui-title">
                  {deleteTarget.ids.length === 1 ? "Delete Lead" : "Delete Leads"}
                </h3>
              </div>
              <div className="px-6 py-5 space-y-3">
                <p className="text-sm text-slate-700">
                  {deleteTarget.ids.length === 1
                    ? `Permanently delete ${deleteTarget.names[0] ? `"${deleteTarget.names[0]}"` : "this lead"}? This cannot be undone.`
                    : `Permanently delete ${deleteTarget.ids.length} selected lead${deleteTarget.ids.length === 1 ? "" : "s"}? This cannot be undone.`}
                </p>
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

        {isManager && exportOpen && createPortal(
          <div className="fixed inset-0 z-[100] flex items-center justify-center p-4">
            <div className="fixed inset-0 bg-slate-900/40" onClick={closeExportDialog} />
            <div className="relative bg-white rounded-2xl shadow-2xl w-full max-w-md">
              <div className="px-6 pt-6 pb-4 border-b border-slate-100">
                <h3 className="ui-title">Download Leads</h3>
              </div>
              <div className="px-6 py-5 space-y-3">
                <p className="text-sm text-slate-700">
                  {serverTotalCount.toLocaleString("en-IN")} lead{serverTotalCount === 1 ? "" : "s"} matching the current filters will be downloaded as a CSV file.
                </p>
                <label className="block">
                  <span className="text-xs font-bold text-slate-700">
                    Reason for export <span className="text-red-600">*</span>
                  </span>
                  <textarea
                    value={exportReason}
                    onChange={(e) => { setExportReason(e.target.value); if (exportError) setExportError(""); }}
                    rows={3}
                    maxLength={500}
                    autoFocus
                    placeholder="Why do you need these leads?"
                    className="mt-1.5 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-500"
                  />
                </label>
                {exportError && (
                  <div className="p-2.5 bg-red-50 border border-red-100 text-[11px] text-red-700 rounded-xl font-bold flex items-center gap-2">
                    <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                    <span>{exportError}</span>
                  </div>
                )}
              </div>
              <div className="flex items-center justify-end gap-3 px-6 py-4 border-t border-slate-100">
                <button
                  type="button"
                  disabled={exportSubmitting}
                  onClick={closeExportDialog}
                  className="ui-btn ui-btn-secondary disabled:opacity-50"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={exportSubmitting || exportReason.trim().length < EXPORT_REASON_MIN}
                  onClick={confirmExport}
                  className="ui-btn ui-btn-primary disabled:bg-slate-300 disabled:cursor-not-allowed"
                >
                  <Download className="h-4 w-4" />
                  {exportSubmitting ? "Exporting..." : "Download"}
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}

        <LeadDetailDrawer
          lead={selectedLead}
          isOpen={selectedLead !== null}
          onClose={() => {
            setSelectedLead(null);
            if (closeLeadToDashboard.current) {
              closeLeadToDashboard.current = false;
              router.push("/crm/dashboard");
            }
          }}
          onUpdateStatus={handleUpdateLeadStatus}
          onReassigned={() => setLeadsRefreshKey(k => k + 1)}
          onNoteSaved={handleNoteSaved}
          onPropertySaved={(leadId, updated) => setServerLeads(prev => prev.map(r => (r.id === leadId ? (updated ? { ...r, ...updated } : r) : r)))}
        />

        {/* Scheduler popup for the main table's inline Status dropdown —
            LeadDetailDrawer has its own, separate instance for its own
            dropdown. */}
        {statusScheduler.pendingSchedule && (
          <LeadScheduleModal
            pending={statusScheduler.pendingSchedule}
            submitting={statusScheduler.submitting}
            error={statusScheduler.error}
            onCancel={statusScheduler.cancelSchedule}
            onConfirm={statusScheduler.confirmSchedule}
          />
        )}

        {/* Filter panel (column visibility) — opened from both the Leads
            tab's own Filter button and the Leads Analytics tab's sliders
            icon, since it's the same underlying table-column state. Both
            roles get the full-height right-docked drawer (same pattern as
            the lead quick-view drawer elsewhere in this app): no dark
            backdrop, the rest of the page stays visible, closes on an
            invisible click-outside catcher. A Sales Member/Manager never
            reaches the Leads Analytics tab, so their version only ever
            needs the Leads columns — and renders each one as a bordered
            box with a navy left accent (the admin Campaigns page's Filter
            drawer style) instead of admin's plain left-strip buttons. */}
        {isColumnsSettingsOpen && (isAdmin ? createPortal(
          <div className="fixed inset-0 z-[100]">
            <div className="fixed inset-0 bg-black/20" onClick={() => setIsColumnsSettingsOpen(false)} />
            <div className="ui-drawer">
              <div className="ui-drawer-top">
                <button
                  onClick={() => setIsColumnsSettingsOpen(false)}
                  className="text-slate-400 hover:text-slate-700"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <div className="px-8 pt-9 pb-6 flex-1 overflow-y-auto">
                <h3 className="ui-drawer-title mb-10">Settings</h3>
                <div className="flex items-center justify-between mb-8">
                  <span className="ui-drawer-label">Columns</span>
                  <button
                    type="button"
                    onClick={adminTab === "analytics" ? toggleSelectAllAnalyticsColumns : toggleSelectAllAdminColumns}
                    className="flex items-center gap-1.5 text-[12.5px] text-black hover:text-[#0A0444]"
                  >
                    <span className="h-3.5 w-3.5 rounded-[3px] bg-slate-500 flex items-center justify-center"><Minus className="h-2.5 w-2.5 text-white" strokeWidth={3} /></span>
                    Select All
                  </button>
                </div>
                <div className="grid grid-cols-2 gap-x-6 gap-y-5">
                  {adminTab === "analytics"
                    ? ANALYTICS_COLUMNS.map(c => {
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
                      })
                    : [...ADMIN_COLUMNS].sort((a, b) => adminColumnOrder.indexOf(a.key) - adminColumnOrder.indexOf(b.key)).map(c => {
                        const isOn = adminVisibleColumns[c.key];
                        return (
                          <button
                            key={c.key}
                            type="button"
                            onClick={() => toggleAdminColumn(c.key)}
                            draggable
                            onDragStart={handleColumnDragStart(c.key)}
                            onDragEnd={handleColumnDragEnd}
                            onDragOver={handleColumnDragOver}
                            onDrop={handleColumnDrop(c.key)}
                            title="Click to show or hide · drag to reorder"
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
        ) : (
          createPortal(
            <div className="fixed inset-0 z-[100]">
              <div className="fixed inset-0 bg-black/20" onClick={() => setIsColumnsSettingsOpen(false)} />
              <div className="ui-drawer">
                <div className="ui-drawer-top">
                  <button
                    onClick={() => setIsColumnsSettingsOpen(false)}
                    className="text-slate-400 hover:text-slate-700"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
                <div className="px-8 pt-9 pb-6 flex-1 overflow-y-auto">
                <h3 className="ui-drawer-title mb-10">Settings</h3>
                <div className="flex items-center justify-between mb-8">
                    <span className="ui-drawer-label">Columns</span>
                    <button
                      type="button"
                      onClick={toggleSelectAllAdminColumns}
                      className="flex items-center gap-1.5 text-[12.5px] text-black hover:text-[#0A0444]"
                    >
                      <span className="h-3.5 w-3.5 rounded-[3px] bg-slate-500 flex items-center justify-center"><Minus className="h-2.5 w-2.5 text-white" strokeWidth={3} /></span>
                      Select All
                    </button>
                  </div>
                  <div className="grid grid-cols-2 gap-x-6 gap-y-5">
                    {ADMIN_COLUMNS
                      .filter(c => c.key !== "campaign" && c.key !== "adSetName" && (c.key !== "source" || canSeeSource))
                      .sort((a, b) => adminColumnOrder.indexOf(a.key) - adminColumnOrder.indexOf(b.key))
                      .map(c => {
                      const isOn = adminVisibleColumns[c.key];
                      return (
                        <button
                          key={c.key}
                          type="button"
                          onClick={() => toggleAdminColumn(c.key)}
                          draggable
                            onDragStart={handleColumnDragStart(c.key)}
                            onDragEnd={handleColumnDragEnd}
                            onDragOver={handleColumnDragOver}
                            onDrop={handleColumnDrop(c.key)}
                            title="Click to show or hide · drag to reorder"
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
          )
        ))}
      </div>
    );
}
