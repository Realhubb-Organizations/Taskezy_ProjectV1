// Phone version of SalesPendingTasksTable.tsx: the same table — Task Time
// (sort) · Lead Name 🔍 · Email · Status (filter) · Feedback — with rows tinted
// Missed / Pending / Upcoming, the legend filter and the same masking. With onStatusChanged (agent's Dashboard), the status on each
// row can be changed right there, like the website's onStatusChange: Leads
// tasks get the Change Status sheet, Data Calling tasks the Update Call
// Status sheet. The caller reloads the tasks afterwards.
import React, { useEffect, useMemo, useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from "react-native";
import { apiGetLead, ApiLeadRow, ApiPendingTaskRow } from "../api";
import { useDirectory } from "../directory";
import { canChangeLeadStatus, LeadStatus, STATUS_LOCKED_HINT, STATUS_OPTIONS } from "../leadStatus";
import { changeLeadStatus } from "../leadStatusChange";
import { DcLead, normalizeCallResult } from "../dataCalling";
import { StatusSheet } from "../screens/LeadDetailScreen";
import UpdateCallStatusSheet from "./UpdateCallStatusSheet";
import {
  applyTaskBuckets, displayEmail, displayPhone, formatTaskClock, formatTaskDate,
  NOT_CALLED_YET, PendingTask, seesTeam, SessionUser, TaskBucket
} from "../helpers";
import { isHr } from "../viewOnlyAccess";
import { bucketStyle, colors } from "../theme";
import Pager, { DEFAULT_PAGE_SIZE, usePagination } from "./Pager";
import { SearchMultiSelect } from "./SearchSelect";
import WebTable, { CellText, CopyIcon, HeaderSearch, SortHeader, StatusPill, WebColumn } from "./WebTable";
import { LeadNameCell } from "./TableCard";

export default function PendingTasksList({
  pendingTasks,
  user,
  title,
  subtitle,
  headerTabs,
  taskFilter,
  visibleBuckets = ["missed", "pending", "upcoming"],
  isLoading = false,
  onOpenLead,
  onStatusChanged
}: {
  pendingTasks: ApiPendingTaskRow[];
  user: SessionUser;
  title: string;
  subtitle?: string;
  headerTabs?: React.ReactNode;
  taskFilter?: (t: PendingTask) => boolean;
  visibleBuckets?: TaskBucket[];
  isLoading?: boolean;
  onOpenLead?: (leadId: string) => void;
  /** Turns on the per-row status change; called after a save. */
  onStatusChanged?: () => void;
}) {
  const { users } = useDirectory();
  const [statusLead, setStatusLead] = useState<ApiLeadRow | null>(null);
  const [callLead, setCallLead] = useState<DcLead | null>(null);
  const [opening, setOpening] = useState<string | null>(null);
  const [message, setMessage] = useState("");
  useEffect(() => {
    if (!message) return;
    const t = setTimeout(() => setMessage(""), 3500);
    return () => clearTimeout(t);
  }, [message]);

  // Only tasks tied to a real lead can be edited (website renderStatusCell).
  const openStatus = async (t: PendingTask) => {
    if (!t.leadId || opening) return;
    if (t.isDataCalling) {
      setCallLead({
        id: t.leadId, name: t.name, phone: t.phone, email: t.email || "",
        status: STATUS_OPTIONS.includes(t.status as LeadStatus) ? (t.status as LeadStatus) : "New Lead",
        assignedAgent: t.assignedTo || undefined,
        isUnassignedInSystem: false, removedFromDataCalling: false,
        ...normalizeCallResult(t.callStatus, t.callSubStatus)
      });
      return;
    }
    // The full lead gives the same status choices and rules as Lead details.
    setOpening(t.id);
    try {
      const lead = await apiGetLead(t.leadId);
      if (!canChangeLeadStatus(lead, user, users)) setMessage(STATUS_LOCKED_HINT);
      else setStatusLead(lead);
    } catch (err) {
      setMessage(err instanceof Error ? err.message : "Could not load this lead.");
    } finally {
      setOpening(null);
    }
  };
  const saveStatus = async (next: LeadStatus, seen: ApiLeadRow) => {
    if (!statusLead) return;
    await changeLeadStatus(seen, next);
    setMessage(`Status updated to: ${next}`);
    onStatusChanged?.();
  };
  // Buckets are time-based (pending → missed after 10 min), so re-check every 30s.
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 30_000);
    return () => clearInterval(id);
  }, []);

  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<string[]>([]);
  const [bucketFilter, setBucketFilter] = useState<TaskBucket | null>(null);
  // Task Time sort (website DateSortButton); undefined = the normal order.
  const [timeSortDir, setTimeSortDir] = useState<"asc" | "desc" | undefined>(undefined);

  const tasks = useMemo(() => {
    const all = applyTaskBuckets(pendingTasks, now);
    return taskFilter ? all.filter(taskFilter) : all;
  }, [pendingTasks, now, taskFilter]);

  // A Data Calling lead's status is its own call status, never the Leads statuses.
  const statusOf = (t: PendingTask) => (t.isDataCalling ? t.callStatus || NOT_CALLED_YET : t.status);
  const statusOptions = useMemo(() => Array.from(new Set(tasks.map(statusOf))), [tasks]);

  const visibleTasks = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = tasks.filter(t =>
      (!q || t.name.toLowerCase().includes(q) || t.phone.includes(q)) &&
      (statusFilter.length === 0 || statusFilter.includes(statusOf(t))) &&
      (!bucketFilter || t.bucket === bucketFilter)
    );
    if (!timeSortDir) return list;
    // Website sortByDate: tasks without a due time go last.
    return [...list].sort((a, b) => {
      const ta = a.dueAt?.getTime() ?? null, tb = b.dueAt?.getTime() ?? null;
      if (ta === null || tb === null) return ta === tb ? 0 : ta === null ? 1 : -1;
      return timeSortDir === "asc" ? ta - tb : tb - ta;
    });
  }, [tasks, search, statusFilter, bucketFilter, timeSortDir]);

  // Website TablePagination (starts at 5 a page by the user's choice, rows per page picker); search, filter or sort change goes back to page 1.
  const pg = usePagination(visibleTasks, DEFAULT_PAGE_SIZE, [search, statusFilter, bucketFilter, timeSortDir]);

  const bucketCounts = tasks.reduce<Record<TaskBucket, number>>(
    (acc, t) => ({ ...acc, [t.bucket]: acc[t.bucket] + 1 }),
    { missed: 0, pending: 0, upcoming: 0 }
  );

  const canSeeMissed = seesTeam(user);

  const emptyText = tasks.length === 0
    ? "No pending tasks — you're all caught up."
    : bucketFilter && bucketCounts[bucketFilter] === 0
      ? `No ${bucketStyle[bucketFilter].label.toLowerCase()} tasks.`
      : "No tasks match the current search/filters.";

  const admin = user.role === "ADMIN";
  const columns: WebColumn<PendingTask>[] = [
    {
      key: "time", width: 100,
      header: <SortHeader label="Task Time" dir={timeSortDir} onChange={setTimeSortDir} />,
      render: t => t.dueAt ? (
        <View>
          <Text style={styles.cellText}>{formatTaskDate(t.dueAt)}</Text>
          <Text style={styles.cellText}>{formatTaskClock(t.dueAt)}</Text>
        </View>
      ) : <Text style={styles.cellText}>—</Text>
    },
    {
      key: "name", width: 160,
      header: <HeaderSearch label="Lead Name" value={search} onChange={setSearch} placeholder="Search name or phone..." />,
      render: t => (
        <LeadNameCell
          name={t.name}
          phone={t.phone ? displayPhone(t.phone, user) : null}
          onOpen={t.leadId && onOpenLead ? () => onOpenLead(t.leadId!) : undefined}
          // MissedCountBadge.tsx: Admins, Managers and HR
          missed={canSeeMissed ? t.missedCount : undefined}
          // Copy gives the real number — Admin only, as on the website.
          copyValue={admin && t.phone ? t.phone : undefined}
        />
      )
    },
    {
      key: "email", header: "Email", width: 180,
      render: t => t.email ? (
        <View style={styles.emailRow}>
          <View style={styles.emailText}><CellText lines={2}>{displayEmail(t.email, user)}</CellText></View>
          {admin && <CopyIcon value={t.email} label="Copy email" />}
        </View>
      ) : <CellText faint>—</CellText>
    },
    {
      key: "status", width: 140,
      header: <SearchMultiSelect variant="header" label="Status" options={statusOptions} selected={statusFilter} onChange={setStatusFilter} />,
      render: t => onStatusChanged && t.leadId ? (
        <View style={styles.statusCell}>
          <StatusPill text={statusOf(t)} editable={!isHr(user)} onPress={() => openStatus(t)} />
          {opening === t.id && <ActivityIndicator size="small" color={colors.navy} />}
        </View>
      ) : <CellText strong>{statusOf(t)}</CellText>
    },
    { key: "feedback", header: "Feedback", width: 200, render: t => <CellText lines={3}>{t.feedback || "—"}</CellText> }
  ];

  const toolbar = (
    <View style={styles.top}>
      <Text style={styles.title}>{title}</Text>
      {!!subtitle && <Text style={styles.subtitle}>{subtitle}</Text>}
      {headerTabs}
      {/* Legend doubles as a filter — tap a bucket to show only its tasks. */}
      <View style={styles.legend}>
        {bucketFilter && (
          <Pressable onPress={() => setBucketFilter(null)} style={styles.legendItem}>
            <Text style={styles.legendText}>All</Text>
          </Pressable>
        )}
        {visibleBuckets.map(b => {
          const active = bucketFilter === b;
          return (
            <Pressable
              key={b}
              onPress={() => setBucketFilter(prev => (prev === b ? null : b))}
              style={[styles.legendItem, active && { backgroundColor: bucketStyle[b].bg, borderColor: bucketStyle[b].border }]}
            >
              <View style={[styles.dot, { borderColor: bucketStyle[b].dot }]} />
              <Text style={[styles.legendText, active && styles.legendTextActive]}>
                {bucketStyle[b].label} <Text style={styles.legendCount}>({bucketCounts[b]})</Text>
              </Text>
            </Pressable>
          );
        })}
      </View>
      {!!message && <Text style={styles.message}>{message}</Text>}
    </View>
  );

  return (
    <>
      <WebTable
        columns={columns}
        rows={visibleTasks.length === 0 ? [] : pg.pageRows}
        rowKey={t => t.id}
        stickyFirst={false}
        // Same as the website: tapping a task opens its lead.
        onRowPress={onOpenLead ? t => { if (t.leadId) onOpenLead(t.leadId); } : undefined}
        // Website BUCKET_STYLES: each row tinted by Missed / Pending / Upcoming.
        rowBackground={t => bucketStyle[t.bucket].bg}
        loading={isLoading && tasks.length === 0}
        toolbar={toolbar}
        empty={<Text style={styles.empty}>{emptyText}</Text>}
        footer={<Pager {...pg.pagerProps} layout="table" rowLabel="Task" />}
      />
      {!!onStatusChanged && (
        <>
          {statusLead && <StatusSheet open lead={statusLead} isAdmin={user.role === "ADMIN"} onClose={() => setStatusLead(null)} onSave={saveStatus} />}
          <UpdateCallStatusSheet lead={callLead} users={users} onClose={() => setCallLead(null)} onSaved={msg => { setMessage(msg); onStatusChanged(); }} />
        </>
      )}
    </>
  );
}

const styles = StyleSheet.create({
  top: { paddingHorizontal: 16, paddingTop: 16, paddingBottom: 10, gap: 8 },
  title: { fontSize: 16, fontWeight: "600", color: colors.text },
  subtitle: { fontSize: 13, color: colors.textSoft },
  legend: { flexDirection: "row", flexWrap: "wrap", gap: 4 },
  legendItem: { flexDirection: "row", alignItems: "center", gap: 4, paddingHorizontal: 8, paddingVertical: 6, borderRadius: 6, borderWidth: 1, borderColor: "transparent" },
  legendText: { fontSize: 12, color: colors.textSoft },
  legendTextActive: { color: colors.text, fontWeight: "700" },
  legendCount: { color: colors.textFaint },
  dot: { width: 10, height: 10, borderRadius: 5, borderWidth: 1.5, backgroundColor: colors.white },
  empty: { textAlign: "center", color: colors.textFaint, fontStyle: "italic", fontWeight: "600", fontSize: 12.5 },
  message: { fontSize: 13, fontWeight: "600", color: colors.navy, backgroundColor: colors.tint, borderRadius: 8, paddingHorizontal: 10, paddingVertical: 8 },
  cellText: { fontSize: 12.5, color: "#334155", fontVariant: ["tabular-nums"] },
  emailRow: { flexDirection: "row", alignItems: "center", gap: 6 },
  emailText: { flexShrink: 1 },
  statusCell: { flexDirection: "row", alignItems: "center", gap: 6 }
});
