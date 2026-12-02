"use client";

import React, { useState, useEffect } from "react";
import Link from "next/link";
import { useApp, Lead, LeadStatus, mapApiLeadToFrontendLead } from "@/context/AppContext";
import { useDialog } from "@/components/ui/DialogProvider";
import AddLeadModal, { type BulkLeadUploadSubmitInput, type BulkLeadUploadSubmitResult } from "@/components/crm/AddLeadModal";
import LeadDrillDownPanel, { useLeadStatusChange } from "@/components/crm/LeadDrillDownPanel";
import LeadDetailDrawer from "@/components/crm/LeadDetailDrawer";
import LeadScheduleModal from "@/components/crm/LeadScheduleModal";
import { useLeadStatusScheduler } from "@/lib/leadScheduler";
import TeamTasksTable, { TeamTaskTab } from "@/components/dashboard/TeamTasksTable";
import TaskInsightsCharts from "@/components/dashboard/TaskInsightsCharts";
import SalesPendingTasksTable from "@/components/dashboard/SalesPendingTasksTable";
import StuckCallsPanel from "@/components/dashboard/StuckCallsPanel";
import { type LeadSummaryStats } from "@/lib/leadSummaryStats";
import { apiGetLeadStats, apiGetLead, type LeadListFilters } from "@/lib/apiClient";
import { canUploadLeads, uploadAssignableUsers } from "@/lib/leadAssignment";
import { ChevronDown, ChevronRight, Plus, CheckCircle } from "lucide-react";
import { LineSkeleton } from "@/components/ui/Skeletons";
import DateRangeSelect from "@/components/ui/DateRangeSelect";
import { dateRangeLabel } from "@/lib/dateRangeLabel";
import TaskSourceTabs, { TaskSource } from "@/components/dashboard/TaskSourceTabs";
import { DateRangeValue, toIsoDate } from "@/components/ui/DateRangePicker";
import { useLiveRefresh } from "@/lib/useLiveRefresh";

// CRM's own overview — moved out of the old bare /dashboard route (which
// branched its content by department/activeSystem, so the same URL showed a
// different page depending on runtime state, and was also registered as the
// CRM sidebar group's own "Dashboard" item — force-expanding CRM any time
// this rendered, even for users who weren't in CRM at all) into its own
// real path, alongside /hrms/dashboard and /finance/dashboard.
export default function CrmDashboardPage() {
  const { leads, properties, users, currentUser, addLead, pendingTasks, isDataLoading, bulkImportLeads } = useApp();
  const { toast } = useDialog();

  // Opens on All Time (every role) so the cards' Total/New Leads match the
  // lead counts people expect; narrow it with the picker.
  const [dateRange, setDateRange] = useState<"today" | "yesterday" | "week" | "month" | "all" | "custom">("all");
  // The range picked via the Date Range dropdown's "Custom" option.
  const [customRange, setCustomRange] = useState<DateRangeValue | null>(null);
  const [isUploadOpen, setIsUploadOpen] = useState(false);
  // Shared by the team tasks table and the charts under it, so both show the same tab.
  const [teamTaskTab, setTeamTaskTab] = useState<TeamTaskTab>("all");
  const [uploadMsg, setUploadMsg] = useState("");
  const [selectedCategory, setSelectedCategory] = useState<string | null>(null);
  const [quickViewLead, setQuickViewLead] = useState<Lead | null>(null);

  // Presets only — DateRangeSelect appends "Custom" itself.
  const DATE_RANGE_OPTIONS: { value: typeof dateRange; label: string }[] = [
    { value: "today", label: "Today" },
    { value: "yesterday", label: "Yesterday" },
    { value: "week", label: "This Week" },
    { value: "month", label: "This Month" },
    { value: "all", label: "All Time" }
  ];

  const dateInRange = (dateStr: string | undefined, range: typeof dateRange, refNow: Date): boolean => {
    if (!dateStr) return false;
    const d = new Date(dateStr);
    if (isNaN(d.getTime())) return false;
    if (range === "all") return true;
    if (range === "custom") {
      if (!customRange) return true;
      const day = toIsoDate(d);
      return day >= customRange.start && day <= customRange.end;
    }
    const startOfToday = new Date(refNow.getFullYear(), refNow.getMonth(), refNow.getDate());
    if (range === "today") return d.toDateString() === refNow.toDateString();
    if (range === "yesterday") {
      const y = new Date(startOfToday);
      y.setDate(y.getDate() - 1);
      return d.toDateString() === y.toDateString();
    }
    if (range === "week") {
      const weekAgo = new Date(startOfToday);
      weekAgo.setDate(weekAgo.getDate() - 6);
      return d >= weekAgo;
    }
    // month
    return d.getMonth() === refNow.getMonth() && d.getFullYear() === refNow.getFullYear();
  };

  const isSalesMember = currentUser?.role_type === "Member" && currentUser?.role !== "ADMIN";

  // "View Detailed Analytics" — links to the real Leads Analytics tab on the
  // Leads page (LeadDashboard.tsx's canViewLeadsAnalytics, which is Admin or
  // Manager). A sales agent (Member) has no lead-analytics page at all, so
  // the link is hidden for them entirely rather than pointing somewhere
  // that isn't actually theirs.
  const canViewLeadAnalytics = currentUser?.role === "ADMIN" || currentUser?.role_type === "Manager";

  const scopedLeads = leads.filter(l => {
    if (isSalesMember) {
      return l.assignedAgent.toLowerCase() === currentUser?.name.toLowerCase();
    }
    return true;
  });

  const now = new Date();
  // Every card below respects Date Range — including RNR/Call Backs/Follow
  // Ups/Site Visit Scheduled/Site Visit Done, which used to deliberately
  // stay all-time live-pipeline snapshots (a lead created last week that's
  // marked RNR today would used to still count; it won't now unless it was
  // also created within the selected range). The user explicitly chose full
  // Date Range reactivity across every admin CRM page over that older
  // behavior.
  const rangeLeads = scopedLeads.filter(l => dateInRange(l.createdAtStr, dateRange, now));

  // Plain YYYY-MM-DD bounds for whichever date-range preset is active —
  // same conversion LeadDashboard.tsx's adminServerDateBounds already does
  // for the admin Leads tab's own stat cards, just against this page's own
  // dateRange/customRange state shape.
  const serverDateBounds = (): { dateFrom?: string; dateTo?: string } => {
    const toYMD = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    if (dateRange === "all") return {};
    const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    if (dateRange === "today") return { dateFrom: toYMD(startOfToday), dateTo: toYMD(startOfToday) };
    if (dateRange === "yesterday") {
      const y = new Date(startOfToday);
      y.setDate(y.getDate() - 1);
      return { dateFrom: toYMD(y), dateTo: toYMD(y) };
    }
    if (dateRange === "week") {
      const weekAgo = new Date(startOfToday);
      weekAgo.setDate(weekAgo.getDate() - 6);
      return { dateFrom: toYMD(weekAgo), dateTo: toYMD(startOfToday) };
    }
    if (dateRange === "custom") {
      if (!customRange) return {};
      return { dateFrom: customRange.start, dateTo: customRange.end };
    }
    // month
    const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
    const monthEnd = new Date(now.getFullYear(), now.getMonth() + 1, 0);
    return { dateFrom: toYMD(monthStart), dateTo: toYMD(monthEnd) };
  };

  // Stat-card numbers now come from the server (GET /leads/stats — the same
  // endpoint/shape LeadDashboard.tsx's admin Leads tab already uses) instead
  // of computeLeadSummaryStats over the bulk leads array. This is the real
  // fix for Manager scoping: the client-side isSalesMember filter above only
  // ever handled the Member case, relying on the bulk `leads` array having
  // already been Manager-scoped upstream by GET /leads's own scopeForCaller —
  // this endpoint applies that same scoping itself, directly, regardless of
  // what the bulk array does or doesn't contain. categoryLeads below still
  // needs real row data for the drill-down panel and the tasks queue further
  // down the page, so those keep reading the bulk array for now (see the
  // server-side-aggregates plan for when that stops being necessary).
  const [stats, setStats] = useState<LeadSummaryStats>({
    totalLeads: 0, newLeads: 0, rnr: 0, callBacks: 0, followUps: 0, siteVisitScheduled: 0, siteVisitDone: 0, lowBudget: 0, otherRequirement: 0
  });
  const [statsLoading, setStatsLoading] = useState(true);
  // Refreshes live (quietly) when leads change anywhere.
  const statsLive = useLiveRefresh("leads");
  useEffect(() => {
    const background = statsLive.isBackground();
    let cancelled = false;
    if (!background) setStatsLoading(true);
    const filters: LeadListFilters = serverDateBounds();
    apiGetLeadStats(filters)
      .then(result => { if (!cancelled) setStats(result); })
      .catch(() => { /* leave the previous numbers showing on a transient failure */ })
      .finally(() => { if (!cancelled) setStatsLoading(false); });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dateRange, customRange, statsLive.liveVersion]);

  // Each card's own filters for the drill-down panel — same per-status DB
  // codes the server-side stats above group by, so a clicked card's
  // drill-down always matches its own count (both hit the same endpoint,
  // GET /leads, which the server-scoped stats are grouped from too).
  const categoryFilters: Record<string, LeadListFilters> = {
    "Total Leads": { ...serverDateBounds() },
    "New Leads": { status: ["NEW_LEAD"], ...serverDateBounds() },
    "RNR": { status: ["RNR"], ...serverDateBounds() },
    "Call Backs": { status: ["CALL_BACK"], ...serverDateBounds() },
    "Follow Ups": { status: ["FOLLOWUP"], ...serverDateBounds() },
    "Site Visit Scheduled": { status: ["SITE_VISIT_SCHEDULED"], ...serverDateBounds() },
    "Site Visit Done": { status: ["SITE_VISIT_DONE"], ...serverDateBounds() }
  };

  const statCards: { label: string; value: number; color: string }[] = [
    { label: "Total Leads", value: stats.totalLeads, color: "text-slate-900" },
    { label: "New Leads", value: stats.newLeads, color: "text-[#0084FF]" },
    { label: "RNR", value: stats.rnr, color: "text-[#FF0000]" },
    { label: "Call Backs", value: stats.callBacks, color: "text-[#FF8C00]" },
    { label: "Follow Ups", value: stats.followUps, color: "text-[#0084FF]" },
    { label: "Site Visit Scheduled", value: stats.siteVisitScheduled, color: "text-[#FF0000]" },
    { label: "Site Visit Done", value: stats.siteVisitDone, color: "text-[#015814]" }
  ];

  // Pending Follow ups/Call Backs rows only carry a summary shape
  // (PendingRow), not the full Lead the quick-view needs — fetch it by id.
  // Task tables follow the Date Range card above, by each task's Task Time
  // (due date). "All Time" keeps every task, including ones with no due time.
  const rangeLabel = dateRangeLabel(DATE_RANGE_OPTIONS.find(o => o.value === dateRange)?.label ?? "Custom", dateRange === "custom" ? customRange : null);
  const rangedTasks = (() => {
    const { dateFrom, dateTo } = serverDateBounds();
    if (!dateFrom || !dateTo) return pendingTasks;
    return pendingTasks.filter(t => {
      if (!t.dueAt) return false;
      const d = new Date(t.dueAt);
      if (isNaN(d.getTime())) return false;
      const day = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
      return day >= dateFrom && day <= dateTo;
    });
  })();

  // Agent's Pending Tasks: Leads vs Data Calling (bulk-uploaded) tasks.
  const [taskSource, setTaskSource] = useState<TaskSource>("leads");

  const openQuickView = (leadId: string) => {
    apiGetLead(leadId).then(row => setQuickViewLead(mapApiLeadToFrontendLead(row))).catch(() => {});
  };

  // Used by the sales Pending Tasks table's row status editor — same
  // Booking deal-value guard as the drill-down/quick-view status menus.
  const handleDrillStatusChange = useLeadStatusChange();
  // RNR/Call Back/Followup/Site Visit Scheduled are gated behind a
  // blocking popup before handleDrillStatusChange actually runs.
  const pendingTaskScheduler = useLeadStatusScheduler(handleDrillStatusChange);

  // Real sales roster + property list, same source the Leads page's Add Lead
  // modal already uses — reused here so "+ Upload Leads" is a real, working
  // entry point rather than a second, divergent implementation.
  const propertiesList = properties.map(p => p.name);
  const agentsList = users.filter(u => u.department === "SALES" && u.status !== "INACTIVE").map(u => u.name);
  // Chart agent filters — the active roster plus anyone still holding leads
  // (e.g. a deactivated agent whose leads haven't been reassigned yet).
  const chartAgents = Array.from(new Set([...agentsList, ...scopedLeads.map(l => l.assignedAgent).filter(Boolean)])).sort();

  const handleUploadManualLead = (data: { name: string; phone: string; email: string; agent: string; source: string; property: string; note: string; status?: LeadStatus }) => {
    const res = addLead({
      name: data.name,
      phone: data.phone,
      email: data.email,
      assignedAgent: data.agent,
      campaign: data.source,
      property: data.property || undefined,
      initialStatus: data.status,
      initialNote: data.note,
      leadScore: 85,
      createdAtStr: new Date().toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" })
    });
    if (res.success) {
      setIsUploadOpen(false);
      setUploadMsg(`Successfully ingested lead for: ${data.name}`);
      setTimeout(() => setUploadMsg(""), 4000);
    } else {
      toast(`Ingestion failed: ${res.error}`, "error");
    }
  };

  // Real bulk-import now — see LeadDashboard.tsx's handleAddBulkLeads for
  // the full reasoning (same handler, same modal). The modal shows its own
  // result screen, so this just forwards the call.
  const handleUploadBulkLeads = async (input: BulkLeadUploadSubmitInput): Promise<BulkLeadUploadSubmitResult> => {
    return bulkImportLeads({
      source: input.source,
      assignmentMode: input.assignmentMode,
      propertyId: input.propertyId,
      agentIds: input.agentIds,
      leads: input.leads
    });
  };

  return (
    <div className="space-y-4 pb-8 animate-fade-in">
      {/* No in-page title here — the shared app header above already shows
          "Dashboard" for this route, so repeating it as a page heading was
          just duplication. */}
      <StuckCallsPanel />
      {/* Upload Leads: admins and managers only, not agents. */}
      {canUploadLeads(currentUser) && (
      <div className="flex justify-end">
        <button
          onClick={() => setIsUploadOpen(true)}
          className="ui-btn ui-btn-primary shrink-0"
        >
          <Plus className="h-[12.5px] w-[12.5px]" />
          Upload Leads
        </button>
      </div>
      )}

      {uploadMsg && (
        <div className="p-2.5 bg-emerald-50 border border-emerald-100 text-[11px] text-emerald-700 rounded-xl font-bold flex items-center gap-2 animate-fade-in shadow-sm">
          <CheckCircle className="h-3.5 w-3.5 text-emerald-600 shrink-0" />
          <span>{uploadMsg}</span>
        </div>
      )}

      {/* Date Filter & Metrics — one unified card: a header bar (date range +
          drill-down link) sitting directly on top of the stat columns,
          separated by dividers rather than floating as separate shadowed
          cards with gaps between them. */}
      <div className="rounded-t-2xl">
        {/* Header bar */}
        <div className="flex justify-between items-center px-4 py-2.5 text-[12.5px] bg-[#ECECEC] rounded-t-2xl">
          <div className="flex items-center gap-1.5 font-bold text-slate-900">
            <span className="font-normal text-slate-900">Date Range</span>
            <DateRangeSelect
              options={DATE_RANGE_OPTIONS}
              value={dateRange}
              customValue="custom"
              customRange={customRange}
              onPresetChange={(v) => { setDateRange(v); setCustomRange(null); }}
              onCustomApply={(r) => { setCustomRange(r); setDateRange("custom"); }}
            />
          </div>
          {canViewLeadAnalytics && (
            <Link href="/dashboard/crm?tab=analytics" className="text-blue-600 font-extrabold hover:underline">
              View Detailed Analytics
            </Link>
          )}
        </div>

        {/* Stat columns — the CRM funnel snapshot for the selected date range.
            Clicking a column drills into its real leads in the table below,
            instead of navigating away to the Leads page. */}
        <div className="flex md:grid md:grid-cols-7 gap-[3px] pb-1 overflow-x-auto min-w-full">
          {statCards.map((s) => {
            const isActive = selectedCategory === s.label;
            return (
              <button
                key={s.label}
                onClick={() => setSelectedCategory(prev => (prev === s.label ? null : s.label))}
                className={`shadow-[0_2px_2px_rgba(0,0,0,0.25)] px-4 py-3.5 flex flex-col justify-between min-h-[108px] min-w-[110px] md:min-w-0 flex-1 text-left group transition-colors ${
                  isActive ? "bg-blue-50" : "bg-white hover:bg-slate-50"
                }`}
              >
                <span className="text-[12.5px] font-normal text-slate-500">{s.label}</span>
                <span className="flex items-center justify-between mt-1.5">
                  <span className={`text-[20px] leading-7 font-bold ${s.color}`}>{statsLoading ? <LineSkeleton width={32} height={18} /> : s.value}</span>
                  <ChevronRight className={`h-3 w-3 text-slate-600 shrink-0 transition-transform ${isActive ? "rotate-90 text-blue-500" : ""}`} />
                </span>
              </button>
            );
          })}
        </div>
      </div>

      <LeadDrillDownPanel
        title={selectedCategory}
        baseFilters={selectedCategory ? categoryFilters[selectedCategory] : {}}
        onClose={() => setSelectedCategory(null)}
      />

      {pendingTaskScheduler.pendingSchedule && (
        <LeadScheduleModal
          pending={pendingTaskScheduler.pendingSchedule}
          submitting={pendingTaskScheduler.submitting}
          error={pendingTaskScheduler.error}
          onCancel={pendingTaskScheduler.cancelSchedule}
          onConfirm={pendingTaskScheduler.confirmSchedule}
        />
      )}

      {isSalesMember ? (
        // Sales agent: one color-coded Pending Tasks queue (missed / pending /
        // upcoming) in place of the two per-status tables below. pendingTasks
        // is already scoped server-side (GET /tasks/pending) to the agent's
        // own leads/calls — same scoping tasks.routes.ts applies for every role.
        <SalesPendingTasksTable
          // Remount per tab so search, bucket filter and page start fresh.
          key={taskSource}
          pendingTasks={rangedTasks}
          title={`Pending Tasks (${rangeLabel})`}
          headerTabs={<TaskSourceTabs value={taskSource} onChange={setTaskSource} />}
          taskFilter={(t) => t.isDataCalling === (taskSource === "dataCalling")}
          onViewLead={openQuickView}
          onStatusChange={(task, status) => pendingTaskScheduler.requestChange(
            { id: task.leadId!, name: task.name, phone: task.phone, assignedAgent: task.assignedTo },
            status
          )}
          isLoading={isDataLoading}
        />
      ) : (
        // Admin / Manager: team-wide task counts per agent (All Task /
        // Pending Task), then the same open tasks charted by due date and
        // by task type.
        <>
          <TeamTasksTable pendingTasks={rangedTasks} teamMembers={agentsList} tab={teamTaskTab} onTabChange={setTeamTaskTab} isLoading={isDataLoading} rangeLabel={rangeLabel} dateBounds={serverDateBounds()} />
          <TaskInsightsCharts pendingTasks={rangedTasks} agents={chartAgents} tab={teamTaskTab} />
        </>
      )}

      <AddLeadModal
        isOpen={isUploadOpen}
        onClose={() => setIsUploadOpen(false)}
        onSubmitManual={handleUploadManualLead}
        onSubmitBulk={handleUploadBulkLeads}
        agentsList={uploadAssignableUsers(users, currentUser).map(u => u.name)}
        propertiesList={propertiesList}
        bulkAgentsList={uploadAssignableUsers(users, currentUser).map(u => ({ id: u.id, name: u.name }))}
        bulkPropertiesList={properties.map(p => ({ id: p.id, name: p.name }))}
        canUseBulkTab={currentUser?.role === "ADMIN" || !!currentUser?.canBulkUploadCrmLeads}
        canSetStatus={currentUser?.role === "ADMIN"}
      />

      {/* Lead quick-view for the sales Pending Tasks table above (the
          drill-down panel opens its own). */}
      {quickViewLead && (
        // Same full lead panel as everywhere else (status, notes, contact,
        // history) — role rules (agent vs manager vs admin) live inside it.
        <LeadDetailDrawer
          lead={quickViewLead}
          isOpen={quickViewLead !== null}
          onClose={() => setQuickViewLead(null)}
          onUpdateStatus={handleDrillStatusChange}
        />
      )}
    </div>
  );
}
