"use client";

import React, { useEffect, useMemo, useState } from "react";
import { Search, Copy, Check, X } from "lucide-react";
import { LeadStatus, useApp } from "@/context/AppContext";
import { ApiPendingTaskRow } from "@/lib/apiClient";
import { nextStatusOptions, NO_GOING_BACK_STATUSES } from "@/lib/leadStatusMapping";
import { applyTaskBuckets, PendingTask, TaskBucket } from "@/lib/salesPendingTasks";
import { TableRowsSkeleton } from "@/components/ui/Skeletons";
import { SearchableMultiSelect, SearchableSelect } from "@/components/ui/SearchableDropdown";
import TablePagination, { usePagination } from "@/components/ui/TablePagination";
import { maskPhone, maskEmail } from "@/lib/maskPII";
import { DateSortButton, sortByDate, type SortDir } from "@/components/ui/DateSortButton";
import MissedCountBadge from "@/components/crm/MissedCountBadge";
import { ROW_CALL_STATUS_OPTIONS, useCallStatusUpdate } from "@/components/crm/useCallStatusUpdate";

// Row colors per the sales-dashboard design: missed (no action taken),
// pending (due now — becomes missed if not acted on within 10 min),
// upcoming (not due yet).
const BUCKET_STYLES: Record<TaskBucket, { row: string; dot: string; label: string }> = {
  missed: { row: "bg-[#FFECE5DE] border-[#F2C4B3]", dot: "border-[#E8906F]", label: "Missed" },
  pending: { row: "bg-[#FEFFE5] border-[#E4E79A]", dot: "border-[#C9CD3C]", label: "Pending" },
  upcoming: { row: "bg-[#E5F8FFBA] border-[#A9DDF2]", dot: "border-[#3FA9D6]", label: "Upcoming" }
};

const pad = (n: number) => String(n).padStart(2, "0");
const formatTaskDate = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const formatTaskClock = (d: Date) => `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;

// The sales agent's Pending Tasks table on /crm/dashboard. Also reused by
// the admin/manager per-agent task page (/crm/dashboard/tasks), which passes
// its own title/subtitle and a taskFilter (agent + tab + type + date range);
// with those left unset it behaves exactly as the sales dashboard expects.
const NOT_CALLED_YET = "Not called yet";

export default function SalesPendingTasksTable({
  pendingTasks,
  onViewLead,
  onStatusChange,
  isLoading = false,
  title = "Pending Tasks",
  subtitle,
  headerTabs,
  taskFilter,
  visibleBuckets = ["missed", "pending", "upcoming"]
}: {
  pendingTasks: ApiPendingTaskRow[];
  onViewLead: (leadId: string) => void;
  // Passes the full task row (not just leadId) — the caller's scheduler
  // popup (RNR/Call Back/Followup/Site Visit Scheduled) needs the lead's
  // name/phone to build its notification/calendar event.
  onStatusChange: (task: PendingTask, status: LeadStatus) => void;
  isLoading?: boolean;
  title?: string;
  subtitle?: string;
  headerTabs?: React.ReactNode; // shown under the title/subtitle — e.g. the per-member page's Leads / Data Calling tabs
  taskFilter?: (t: PendingTask) => boolean;
  visibleBuckets?: TaskBucket[]; // legend entries to show — e.g. a Pending Task view has no Upcoming
}) {
  const { currentUser, activeRole } = useApp();
  const isAdmin = currentUser?.role === "ADMIN";
  // Masking decision must follow the Admin's "preview as role" selection,
  // not their real role — kept separate from isAdmin above, which still
  // gates real actions (Copy phone/email) by the real logged-in role.
  const isAdminView = activeRole === "ADMIN";

  // Buckets are time-based (pending → missed after 10 min), so re-evaluate
  // periodically rather than only when data changes.
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 30_000);
    return () => clearInterval(id);
  }, []);

  const [search, setSearch] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);
  const [statusFilter, setStatusFilter] = useState<string[]>([]);
  const [bucketFilter, setBucketFilter] = useState<TaskBucket | null>(null);
  const [copied, setCopied] = useState<string | null>(null);

  const tasks = useMemo(() => {
    const all = applyTaskBuckets(pendingTasks, now);
    return taskFilter ? all.filter(taskFilter) : all;
  }, [pendingTasks, now, taskFilter]);
  // A Data Calling lead's status is its own call status (Connected / Call
  // Back / RNR / Not Reachable), never the Leads statuses.
  const statusOf = (t: PendingTask) => (t.isDataCalling ? t.callStatus || NOT_CALLED_YET : t.status);
  const statusOptions = useMemo(() => Array.from(new Set(tasks.map(statusOf))), [tasks]);

  // Task Time column sort (DateSortButton); undefined = the normal order.
  const [timeSortDir, setTimeSortDir] = useState<SortDir | undefined>(undefined);
  const visibleTasks = useMemo(() => sortByDate(tasks.filter(t => {
    const q = search.trim().toLowerCase();
    const matchesSearch = !q || t.name.toLowerCase().includes(q) || t.phone.includes(q);
    const matchesStatus = statusFilter.length === 0 || statusFilter.includes(statusOf(t));
    const matchesBucket = !bucketFilter || t.bucket === bucketFilter;
    return matchesSearch && matchesStatus && matchesBucket;
  }), timeSortDir, t => t.dueAt), [tasks, search, statusFilter, bucketFilter, timeSortDir]);

  // Paged here (not by the pages using it) so the sales dashboard and the
  // admin/manager per-agent task page both get it. Search, status and legend
  // filters jump back to page 1.
  const { pageRows, paginationProps } = usePagination(
    visibleTasks,
    10,
    JSON.stringify([search, statusFilter, bucketFilter, timeSortDir])
  );

  const bucketCounts = tasks.reduce<Record<TaskBucket, number>>(
    (acc, t) => ({ ...acc, [t.bucket]: acc[t.bucket] + 1 }),
    { missed: 0, pending: 0, upcoming: 0 }
  );

  const copy = (key: string, value: string) => {
    navigator.clipboard.writeText(value).then(() => {
      setCopied(key);
      setTimeout(() => setCopied(null), 1500);
    }).catch(() => {
      // Clipboard permission denied — not worth surfacing an error for.
    });
  };

  // Per-row status editor — only for tasks tied to a real lead.
  const { openCallStatusChange, callStatusModal } = useCallStatusUpdate();
  const renderStatusCell = (t: PendingTask) => {
    if (!t.leadId) return <span className="font-bold text-slate-900">{t.status}</span>;
    // Same call-status dropdown and "Update Call Status" popup as the Data
    // Calling page.
    if (t.isDataCalling) {
      const leadId = t.leadId;
      return (
        <SearchableSelect
          variant="inline"
          options={ROW_CALL_STATUS_OPTIONS}
          value={t.callStatus || ""}
          placeholder={NOT_CALLED_YET}
          onChange={(v) => openCallStatusChange(
            { id: leadId, name: t.name, phone: t.phone, assignedAgent: t.assignedTo, callStatus: t.callStatus, callSubStatus: t.callSubStatus },
            v as (typeof ROW_CALL_STATUS_OPTIONS)[number]
          )}
          searchPlaceholder="Search call status..."
          panelWidth={176}
          className="max-w-full text-slate-900"
        />
      );
    }
    // Only statuses the transition matrix allows from this lead's current
    // one are offered — e.g. Site Visit Done only shows once the lead is on
    // Site Visit Scheduled (or Different Location), not from every status.
    // Reached Followup / Site Visit: never back to RNR, Dead Lead or Call Back.
    const options: string[] = [t.status, ...nextStatusOptions(t.status as LeadStatus, isAdmin).map(c => c.status)
      .filter(st => isAdmin || !(t.reachedStage && NO_GOING_BACK_STATUSES.includes(st)))];
    return (
      <SearchableSelect
        variant="inline"
        options={options}
        value={t.status}
        onChange={(v) => onStatusChange(t, v as LeadStatus)}
        searchPlaceholder="Search status..."
        panelWidth={176}
        className="max-w-full text-slate-900"
      />
    );
  };

  return (
    <div className="bg-white rounded-2xl shadow-md">
      <div className="px-5 pt-5 pb-3 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="ui-section-title">{title}</h3>
          {subtitle && <p className="ui-desc mt-1">{subtitle}</p>}
          {headerTabs}
        </div>
        {/* Legend doubles as a filter — click a bucket to show only its
            tasks, click it again (or "All") to clear. */}
        <div className="flex items-center gap-1 text-[11px] text-slate-500 font-medium">
          {bucketFilter && (
            <button onClick={() => setBucketFilter(null)} className="px-2 py-1 rounded-md hover:bg-slate-100 hover:text-slate-800">
              All
            </button>
          )}
          {visibleBuckets.map(b => {
            const isActive = bucketFilter === b;
            return (
              <button
                key={b}
                onClick={() => setBucketFilter(prev => (prev === b ? null : b))}
                aria-pressed={isActive}
                className={`flex items-center gap-1 px-2 py-1 rounded-md border transition-colors ${
                  isActive ? `${BUCKET_STYLES[b].row} text-slate-900 font-bold` : "border-transparent hover:bg-slate-100 hover:text-slate-800"
                }`}
              >
                <span className={`h-2.5 w-2.5 rounded-full border-[1.5px] bg-white ${BUCKET_STYLES[b].dot}`} />
                {BUCKET_STYLES[b].label}
                <span className="text-slate-400 font-semibold">({bucketCounts[b]})</span>
              </button>
            );
          })}
        </div>
      </div>

      <div className="overflow-x-auto md:overflow-y-auto md:max-h-[70vh] px-3 pb-3">
        <table className="w-full text-left table-fixed min-w-[750px] border-separate border-spacing-y-1.5">
          <colgroup>
            <col />
            <col />
            <col />
            <col />
            <col />
          </colgroup>
          {/* Header cells are sticky so the column labels stay in place while
              the task rows scroll underneath them. */}
          <thead>
            <tr className="text-left text-xs font-bold text-slate-800">
              <th className="px-4 py-3 whitespace-nowrap border-b border-slate-200 sticky top-0 z-10 bg-white"><DateSortButton label="Task Time" dir={timeSortDir} onChange={setTimeSortDir} /></th>
              <th className="px-4 py-3 whitespace-nowrap border-b border-slate-200 sticky top-0 z-10 bg-white">
                {searchOpen ? (
                  <div className="flex items-center gap-1">
                    <input
                      autoFocus
                      value={search}
                      onChange={(e) => setSearch(e.target.value)}
                      onBlur={() => { if (!search) setSearchOpen(false); }}
                      placeholder="Search name or phone..."
                      className="min-w-0 flex-1 bg-white border border-brand-400 rounded-md px-1.5 py-1 text-[11px] font-normal focus:outline-none"
                    />
                    <button
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => { setSearch(""); setSearchOpen(false); }}
                      className="text-slate-400 hover:text-slate-700 shrink-0"
                      title="Close search"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ) : (
                  <div className="flex items-center gap-1.5">
                    Lead Name
                    <button onClick={() => setSearchOpen(true)} className="text-slate-400 hover:text-brand-700" title="Search">
                      <Search className="h-3.5 w-3.5" />
                    </button>
                  </div>
                )}
              </th>
              <th className="px-4 py-3 whitespace-nowrap border-b border-slate-200 sticky top-0 z-10 bg-white">Email</th>
              <th className="px-4 py-3 whitespace-nowrap border-b border-slate-200 sticky top-0 z-10 bg-white">
                <SearchableMultiSelect
                  variant="inline"
                  label="Status"
                  options={statusOptions}
                  selected={statusFilter}
                  onChange={setStatusFilter}
                  searchPlaceholder="Search status..."
                  panelWidth={208}
                />
              </th>
              <th className="px-4 py-3 whitespace-nowrap border-b border-slate-200 sticky top-0 z-10 bg-white">Feedback</th>
            </tr>
          </thead>
          <tbody className="text-xs">
            {isLoading && tasks.length === 0 ? (
              <TableRowsSkeleton rows={5} columns={5} />
            ) : visibleTasks.length === 0 ? (
              <tr>
                <td colSpan={5} className="px-4 py-8 text-center text-slate-400 font-semibold italic">
                  {tasks.length === 0
                    ? "No pending tasks — you're all caught up."
                    : bucketFilter && bucketCounts[bucketFilter] === 0
                      ? `No ${BUCKET_STYLES[bucketFilter].label.toLowerCase()} tasks.`
                      : "No tasks match the current search/filters."}
                </td>
              </tr>
            ) : (
              pageRows.map(t => {
                const cell = `py-3 align-middle border-y ${BUCKET_STYLES[t.bucket].row}`;
                return (
                  <tr
                    key={t.id}
                    // Clicking anywhere on the task opens its lead (same as the
                    // lead name) — except the row's own controls (status
                    // dropdown, copy buttons), their portaled panels, or while
                    // selecting text. Tasks with no linked lead stay plain.
                    onClick={t.leadId ? (e) => {
                      const target = e.target as HTMLElement;
                      if (!e.currentTarget.contains(target)) return;
                      if (target.closest("button, a, input, select, textarea, label, [role='menu'], [role='listbox']")) return;
                      if (window.getSelection()?.toString()) return;
                      onViewLead(t.leadId!);
                    } : undefined}
                    className={t.leadId ? "cursor-pointer [&>td]:transition-[filter] hover:[&>td]:brightness-[0.98]" : undefined}
                  >
                    <td className={`${cell} px-4 border-l rounded-l-lg text-slate-700`}>
                      {t.dueAt ? (
                        <>
                          <span className="block">{formatTaskDate(t.dueAt)}</span>
                          <span className="block">{formatTaskClock(t.dueAt)}</span>
                        </>
                      ) : "—"}
                    </td>
                    <td className={`${cell} px-4 overflow-hidden`}>
                      {t.leadId ? (
                        <button onClick={() => onViewLead(t.leadId!)} className="font-bold text-slate-900 hover:underline text-left [overflow-wrap:anywhere] block max-w-full" title={t.name}>
                          {t.name}
                        </button>
                      ) : (
                        <p className="font-bold text-slate-900 [overflow-wrap:anywhere]" title={t.name}>{t.name}</p>
                      )}
                      <MissedCountBadge count={t.missedCount} />
                      {t.phone && (
                        <div className="flex items-center gap-1.5 mt-0.5">
                          <span className="text-[11px] text-slate-600 [overflow-wrap:anywhere]">{isAdminView ? t.phone : maskPhone(t.phone)}</span>
                          {isAdmin && (
                            <button onClick={() => copy(`${t.id}-phone`, t.phone)} className="text-slate-400 hover:text-brand-700 shrink-0" title="Copy phone number">
                              {copied === `${t.id}-phone` ? <Check className="h-3 w-3 text-emerald-600" /> : <Copy className="h-3 w-3" />}
                            </button>
                          )}
                        </div>
                      )}
                    </td>
                    <td className={`${cell} px-4 overflow-hidden`}>
                      {t.email ? (
                        <div className="flex items-center gap-1.5">
                          <span className="text-slate-700 [overflow-wrap:anywhere]" title={isAdminView ? t.email : undefined}>{isAdminView ? t.email : maskEmail(t.email)}</span>
                          {isAdmin && (
                            <button onClick={() => copy(`${t.id}-email`, t.email)} className="text-slate-400 hover:text-brand-700 shrink-0" title="Copy email">
                              {copied === `${t.id}-email` ? <Check className="h-3 w-3 text-emerald-600" /> : <Copy className="h-3 w-3" />}
                            </button>
                          )}
                        </div>
                      ) : (
                        <span className="text-slate-400">—</span>
                      )}
                    </td>
                    <td className={`${cell} px-4 overflow-hidden`}>{renderStatusCell(t)}</td>
                    <td className={`${cell} px-4 border-r rounded-r-lg text-slate-700`}>
                      <p className="line-clamp-3 [overflow-wrap:anywhere]" title={t.feedback}>{t.feedback}</p>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      <TablePagination {...paginationProps} rowLabel="Task" />
      {callStatusModal}
    </div>
  );
}
