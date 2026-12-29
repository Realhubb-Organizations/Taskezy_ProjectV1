// Reports → Team Reports → Salesperson Missed Task Report (website
// components/reports/MissedTaskReport.tsx):
//   Missed Leads:     GET /leads?missedOnly — Task Time = when the lead was assigned.
//   Missed Followups: GET /reports/team/missed-tasks — Task Time = when the task was due.
// Both use the page's filters, plus Lead Name 🔍 search and the Status column filter.
// The website's table: Task Time · Lead Name · Email · Status · Feedback,
// download icon on the card. Starts at 5 a page (user's choice).
// Tapping a row opens the lead; the status pill changes the lead's status in
// place (website: the inline status pick, same rules as the Leads tables).
import React, { useEffect, useMemo, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { apiGetLead, ApiLeadRow } from "../api";
import {
  apiListReportLeadsPage, apiListTeamMissedTasks, ReportLeadFilters, ReportLeadRow, TeamMissedTaskRow, TeamReportFilters
} from "../apiReports";
import { displayEmail, displayPhone, seesTeam, SessionUser } from "../helpers";
import { seesAllLeads } from "../viewOnlyAccess";
import { canChangeLeadStatus, STATUS_OPTIONS, STATUS_TO_CODE, statusOf, LeadStatus } from "../leadStatus";
import { changeLeadStatus } from "../leadStatusChange";
import { useDirectory } from "../directory";
import { StatusSheet } from "../screens/LeadDetailScreen";
import WebTable, { CellText, CopyIcon, HeaderSearch, StatusPill, WebColumn } from "./WebTable";
import { SearchMultiSelect } from "./SearchSelect";
import { LeadNameCell } from "./TableCard";
import Pager, { DEFAULT_PAGE_SIZE } from "./Pager";
import { colors } from "../theme";
import DownloadButton from "./DownloadButton";
import LoadError from "./LoadError";
import type { ReportExportFilters } from "../download";
import { downloadMissedTasks } from "../teamReportDownloads";

type Tab = "leads" | "followups";
const pad = (n: number) => String(n).padStart(2, "0");

/** "2026-07-15" and "08:34:04" (local time). */
const taskTimeParts = (iso: string | null | undefined): [string, string] => {
  if (!iso) return ["-", ""];
  const d = new Date(iso);
  if (isNaN(d.getTime())) return ["-", ""];
  return [`${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`, `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`];
};
const latestLog = (logs: ReportLeadRow["logs"]) =>
  [...(logs || [])].sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime())[0]?.message;
const feedbackOf = (notes: string | null | undefined, fallback?: string) => notes?.trim() || fallback || "-";

interface Row {
  key: string; leadId: string; taskTime: string | null | undefined; name: string; phone: string; email: string; status: string; missed?: number; feedback: string;
  assignedAgentId: string | null;
  /** The full lead (Missed Leads tab); Missed Followups fetch it when the status is tapped. */
  lead?: ApiLeadRow;
}

export default function MissedTaskReport({ filters, baseDrill, refreshKey, user, onOpenLead, onPageChange, exportFilters, onChanged }: {
  /** A lead's status was changed here (the page reloads its numbers). */
  onChanged?: () => void;
  /** The page's filters as labels, saved with each download record. */
  exportFilters?: ReportExportFilters;
  /** Called when the page changes, so the screen can scroll back to this card. */
  onPageChange?: () => void;
  filters: TeamReportFilters;
  baseDrill: ReportLeadFilters;
  refreshKey: unknown;
  user: SessionUser;
  onOpenLead: (id: string) => void;
}) {
  const [tab, setTab] = useState<Tab>("leads");
  const [search, setSearch] = useState("");
  const [debounced, setDebounced] = useState("");
  useEffect(() => {
    const t = setTimeout(() => setDebounced(search.trim()), 350);
    return () => clearTimeout(t);
  }, [search]);
  const [statusFilter, setStatusFilter] = useState<string[]>([]);
  const statusCodes = useMemo(() => statusFilter.map(s => STATUS_TO_CODE[s as LeadStatus]).filter(Boolean), [statusFilter]);

  const [rows, setRows] = useState<Row[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(DEFAULT_PAGE_SIZE);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [reload, setReload] = useState(0);
  const key = JSON.stringify({ tab, filters, baseDrill, debounced, statusCodes });
  useEffect(() => { setPage(1); }, [key]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setLoadError("");
    const job = tab === "leads"
      ? apiListReportLeadsPage(page, pageSize, {
        ...baseDrill,
        missedOnly: true,
        status: statusCodes.length > 0 ? statusCodes : undefined,
        search: debounced || undefined
      }).then(res => ({
        total: res.totalCount,
        rows: res.rows.map((l): Row => ({
          key: l.id, leadId: l.id, taskTime: l.assigned_at ?? l.created_at, name: l.name, phone: l.phone, email: l.email ?? "",
          status: statusOf(l.status_code), missed: l.missed_task_count, feedback: feedbackOf(l.notes, latestLog(l.logs)),
          assignedAgentId: l.assigned_agent_id ?? null, lead: l
        }))
      }))
      : apiListTeamMissedTasks(filters, page, pageSize, { search: debounced || undefined, leadStatus: statusCodes }).then(res => ({
        total: res.totalCount,
        rows: res.rows.map((r: TeamMissedTaskRow): Row => ({
          key: r.id, leadId: r.lead_id, taskTime: r.scheduled_at, name: r.lead_name, phone: r.phone ?? "", email: r.email ?? "",
          status: statusOf(r.lead_status), missed: r.missed_task_count, feedback: feedbackOf(r.notes),
          assignedAgentId: r.assigned_agent_id
        }))
      }));
    job
      .then(res => { if (!cancelled) { setRows(res.rows); setTotal(res.total); } })
      .catch(err => {
        // Nothing to show yet: error box with Retry. Otherwise keep the previous page.
        if (!cancelled) setLoadError(err instanceof Error && err.message ? err.message : "Couldn't load the missed tasks.");
      })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
    // key covers tab/filters/search/status
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, page, pageSize, refreshKey, reload]);

  const switchTab = (next: Tab) => { if (next !== tab) { setRows([]); setTab(next); } };

  // ---- Status change: owner, their manager or an Admin; Managers see it locked (website rule) ----
  const { users } = useDirectory();
  const canEditStatus = (r: Row) =>
    user.roleType !== "Manager" && canChangeLeadStatus({ assigned_agent_id: r.assignedAgentId } as ApiLeadRow, user, users);
  const [statusLead, setStatusLead] = useState<ApiLeadRow | null>(null);
  const [statusError, setStatusError] = useState("");
  const openStatus = (r: Row) => {
    setStatusError("");
    if (r.lead) { setStatusLead(r.lead); return; }
    apiGetLead(r.leadId).then(setStatusLead).catch(err => setStatusError(err instanceof Error ? err.message : "Could not open the lead."));
  };
  const saveStatus = async (next: LeadStatus, seen: ApiLeadRow) => {
    if (!statusLead) return;
    await changeLeadStatus(seen, next);
    // The page reloads everything (this list included); on its own, just this list.
    if (onChanged) onChanged(); else setReload(x => x + 1);
  };

  const columns: WebColumn<Row>[] = [
    {
      key: "taskTime", header: "Task Time", width: 100,
      render: r => {
        const [day, time] = taskTimeParts(r.taskTime);
        return (
          <View>
            <Text style={styles.mono}>{day}</Text>
            {!!time && <Text style={styles.mono}>{time}</Text>}
          </View>
        );
      }
    },
    {
      key: "name", width: 160,
      header: <HeaderSearch label="Lead Name" value={search} onChange={setSearch} placeholder="Search lead..." />,
      render: r => (
        <LeadNameCell
          name={r.name}
          phone={r.phone ? displayPhone(r.phone, user) : null}
          onOpen={() => onOpenLead(r.leadId)}
          missed={seesTeam(user) ? r.missed : undefined}
          // Copy gives the real number, so only where the number is shown in full (Admin and HR).
          copyValue={seesAllLeads(user) && r.phone ? r.phone : undefined}
        />
      )
    },
    {
      key: "email", header: "Email", width: 180,
      render: r => r.email ? (
        <View style={styles.emailRow}>
          <View style={styles.emailText}><CellText lines={1}>{displayEmail(r.email, user)}</CellText></View>
          {seesAllLeads(user) && <CopyIcon value={r.email} label="Copy email" />}
        </View>
      ) : <CellText faint>-</CellText>
    },
    {
      key: "status", width: 140,
      header: <SearchMultiSelect variant="header" label="Status" options={STATUS_OPTIONS} selected={statusFilter} onChange={setStatusFilter} />,
      render: r => canEditStatus(r)
        ? <StatusPill text={r.status} editable onPress={() => openStatus(r)} />
        : <CellText strong>{r.status}</CellText>
    },
    { key: "feedback", header: "Feedback", width: 200, render: r => <CellText lines={3}>{r.feedback}</CellText> }
  ];

  const toolbar = (
    <View style={styles.top}>
      <View style={styles.titleRow}>
        <Text style={[styles.title, styles.titleFlex]}>Salesperson Missed Task Report</Text>
        {!!exportFilters && (
          <DownloadButton onDownload={() => downloadMissedTasks({ tab, filters, baseDrill, search: debounced, statusCodes, statusLabels: statusFilter, exportFilters, user })} />
        )}
      </View>
      <View style={styles.tabs}>
        {([["leads", "Missed Leads"], ["followups", "Missed Followups"]] as const).map(([k, label]) => (
          <Pressable key={k} onPress={() => switchTab(k)} style={[styles.tab, tab === k && styles.tabOn]}>
            <Text style={[styles.tabText, tab === k && styles.tabTextOn]}>{label}</Text>
          </Pressable>
        ))}
      </View>
      {!!statusError && <Text style={styles.error}>{statusError}</Text>}
      {!!loadError && rows.length > 0 && (
        <Pressable onPress={() => setReload(x => x + 1)} hitSlop={6}>
          <Text style={styles.error}>{loadError} Tap to retry.</Text>
        </Pressable>
      )}
    </View>
  );

  return (
    <>
      <WebTable
        columns={columns}
        rows={loadError && rows.length === 0 ? [] : rows}
        rowKey={r => r.key}
        stickyFirst={false}
        onRowPress={r => onOpenLead(r.leadId)}
        loading={loading && rows.length === 0 && !loadError}
        toolbar={toolbar}
        empty={loadError ? <LoadError message={loadError} onRetry={() => setReload(x => x + 1)} /> : <Text style={styles.empty}>{tab === "leads" ? "No missed leads for these filters." : "No missed follow-ups for these filters."}</Text>}
        footer={
          <Pager
            layout="table"
            page={page}
            pageSize={pageSize}
            total={total}
            onPage={p => { onPageChange?.(); setPage(p); }}
            onPageSize={setPageSize}
            rowLabel="Row"
          />
        }
      />
      {statusLead && <StatusSheet open lead={statusLead} isAdmin={user.role === "ADMIN"} onClose={() => setStatusLead(null)} onSave={saveStatus} />}
    </>
  );
}

const styles = StyleSheet.create({
  top: { paddingHorizontal: 16, paddingTop: 14, gap: 12 },
  titleRow: { flexDirection: "row", alignItems: "center", gap: 10 },
  titleFlex: { flex: 1 },
  title: { fontSize: 15, fontWeight: "700", color: colors.text },
  tabs: { flexDirection: "row", gap: 24 },
  tab: { paddingBottom: 7, borderBottomWidth: 2, borderBottomColor: "transparent" },
  tabOn: { borderBottomColor: colors.navy },
  tabText: { fontSize: 13, fontWeight: "600", color: colors.textSoft },
  tabTextOn: { color: colors.navy },
  error: { fontSize: 12.5, color: colors.error },
  empty: { textAlign: "center", color: colors.textFaint, fontStyle: "italic", fontSize: 12.5 },
  mono: { fontSize: 12.5, color: "#334155", fontVariant: ["tabular-nums"] },
  emailRow: { flexDirection: "row", alignItems: "center", gap: 6 },
  emailText: { flexShrink: 1 }
});
