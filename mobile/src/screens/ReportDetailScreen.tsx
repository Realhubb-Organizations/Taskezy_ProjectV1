// Reports → a number → the leads / tasks / site visits behind it (website
// components/reports/ReportDetailView.tsx). Opened by App on top of Reports,
// so Back returns to the report with its filters. Same layout as the website:
// "← Back to Reports" above one table card carrying the title.
//   leads            → the LeadDrillDownPanel table (LeadDrillTable)
//   missed-tasks     → Lead Name · Salesperson · Task · Missed Date · Lead Status · Next Call Date
//   missed-followups → Lead Name · Salesperson · Task · Was Due
//   site visits      → Lead Name · Salesperson · SV Schedule Date · SV Done Date · Lead Status (· count)
// Every row opens its lead.
import React, { useRef } from "react";
import { FlatList, RefreshControl, StyleSheet, Text, View } from "react-native";
import {
  apiGetReportCampaigns, apiGetTeamReport, apiListReportLeadsPage, apiListTeamMissedTasks, ReportLeadFilters, TeamMissedTaskRow, TeamSiteVisitLead
} from "../apiReports";
import { canViewCampaigns, displayPhone, isAdminOrManager, SessionUser } from "../helpers";
import { statusOf } from "../leadStatus";
import {
  CALL_TYPE_LABEL, formatDate, formatDateTime, ReportDetail, SITE_VISIT_CARD_COUNT, SITE_VISIT_CARD_MATCH, siteVisitsCount, siteVisitsMatch
} from "../reportDetail";
import { apiListMissedFollowupsPage, ApiFollowupRow } from "../apiReportsAdmin";
import LeadDrillTable from "../components/LeadDrillTable";
import WebTable, { CellText, WebColumn } from "../components/WebTable";
import { BackButton, CardHead, LeadNameCell, tableStyles } from "../components/TableCard";
import Pager, { DEFAULT_PAGE_SIZE } from "../components/Pager";
import { PageResult, useServerPages } from "../components/useServerPages";
import LoadError from "../components/LoadError";
import { colors } from "../theme";

const wasDue = (iso: string | null) =>
  iso ? new Date(iso).toLocaleString("en-IN", { day: "2-digit", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" }) : "-";
const followupTask = (t: ApiFollowupRow["call_type"]) => (t === "SITE_VISIT" ? "Site Visit" : t === "MEETING" ? "Meeting" : "Call Back");

export default function ReportDetailScreen({ detail, user, onOpenLead, onBack, onLeadsChanged }: {
  detail: ReportDetail;
  user: SessionUser;
  onOpenLead: (id: string) => void;
  /** "← Back to Reports" / Close ✕. */
  onBack: () => void;
  /** A lead's status was changed in the leads table. */
  onLeadsChanged?: () => void;
}) {
  const back = <BackButton label="Back to Reports" onPress={onBack} />;

  if (detail.view === "leads") {
    return (
      <LeadDrillTable<ReportLeadFilters>
        title={detail.title}
        filters={detail.filters}
        fetchPage={apiListReportLeadsPage}
        fetchCampaigns={apiGetReportCampaigns}
        user={user}
        showCampaign={canViewCampaigns(user)}
        onOpenLead={onOpenLead}
        onClose={onBack}
        onLeadsChanged={onLeadsChanged}
        above={back}
      />
    );
  }
  if (detail.view === "missed-tasks") return <MissedTasks detail={detail} user={user} onOpenLead={onOpenLead} back={back} />;
  if (detail.view === "missed-followups") return <MissedFollowups detail={detail} user={user} onOpenLead={onOpenLead} back={back} />;
  return <SiteVisits detail={detail} user={user} onOpenLead={onOpenLead} back={back} />;
}

const missedOf = (user: SessionUser, n?: number | null) => (isAdminOrManager(user) && n ? n : undefined);

/** One paged table card under the Back button (website PagedReportCard). */
function PagedTable<T>({ title, columns, fetchPage, resetKey, rowKey, emptyText, rowLabel, onRowPress, back }: {
  title: string;
  columns: WebColumn<T>[];
  fetchPage: (page: number, size: number) => Promise<PageResult<T>>;
  resetKey: string;
  rowKey: (row: T) => string;
  emptyText: string;
  rowLabel: string;
  onRowPress: (row: T) => void;
  back: React.ReactNode;
}) {
  const list = useServerPages<T>(fetchPage, resetKey, undefined, DEFAULT_PAGE_SIZE, "Could not load this list.");
  const { rows, loading, refreshing, error } = list;
  return (
    <FlatList
      ref={list.listRef}
      style={styles.list}
      contentContainerStyle={styles.content}
      data={[] as T[]}
      renderItem={() => null}
      keyboardShouldPersistTaps="handled"
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={list.refresh} />}
      ListHeaderComponent={
        <>
          <View onLayout={list.onHeaderLayout} style={styles.above}>{back}</View>
          <WebTable
            columns={columns}
            rows={error ? [] : rows}
            rowKey={rowKey}
            stickyFirst
            onRowPress={onRowPress}
            loading={loading && !refreshing && rows.length === 0 && !error}
            toolbar={<CardHead title={title} />}
            empty={error ? <LoadError message={error} onRetry={list.reload} /> : <Text style={tableStyles.empty}>{emptyText}</Text>}
            footer={<Pager {...list.pagerProps} layout="table" rowLabel={rowLabel} />}
          />
        </>
      }
    />
  );
}

function MissedTasks({ detail, user, onOpenLead, back }: {
  detail: Extract<ReportDetail, { view: "missed-tasks" }>; user: SessionUser; onOpenLead: (id: string) => void; back: React.ReactNode;
}) {
  const columns: WebColumn<TeamMissedTaskRow>[] = [
    {
      key: "name", header: "Lead Name", width: 150,
      render: r => <LeadNameCell name={r.lead_name} phone={r.phone ? displayPhone(r.phone, user) : null} onOpen={() => onOpenLead(r.lead_id)} missed={missedOf(user, r.missed_task_count)} />
    },
    { key: "salesperson", header: "Salesperson", width: 140, render: r => <CellText>{r.assigned_to_name ?? "—"}</CellText> },
    { key: "task", header: "Task", width: 100, render: r => <CellText>{CALL_TYPE_LABEL[r.call_type] ?? r.call_type}</CellText> },
    { key: "missedDate", header: "Missed Date", width: 150, render: r => <CellText>{formatDateTime(r.scheduled_at)}</CellText> },
    { key: "status", header: "Lead Status", width: 130, render: r => <CellText>{statusOf(r.lead_status)}</CellText> },
    { key: "nextCall", header: "Next Call Date", width: 150, render: r => <CellText>{formatDateTime(r.next_call_at)}</CellText> }
  ];
  return (
    <PagedTable
      title={detail.title}
      columns={columns}
      fetchPage={(p, size) => apiListTeamMissedTasks(detail.filters, p, size)}
      resetKey={JSON.stringify(detail)}
      rowKey={r => r.id}
      emptyText={detail.emptyText ?? "No missed tasks."}
      rowLabel="Task"
      onRowPress={r => onOpenLead(r.lead_id)}
      back={back}
    />
  );
}

function MissedFollowups({ detail, user, onOpenLead, back }: {
  detail: Extract<ReportDetail, { view: "missed-followups" }>; user: SessionUser; onOpenLead: (id: string) => void; back: React.ReactNode;
}) {
  const open = (r: ApiFollowupRow) => { if (r.lead_id) onOpenLead(r.lead_id); };
  const columns: WebColumn<ApiFollowupRow>[] = [
    {
      key: "name", header: "Lead Name", width: 150,
      render: r => <LeadNameCell name={r.lead_name} phone={r.phone ? displayPhone(r.phone, user) : null} onOpen={r.lead_id ? () => open(r) : undefined} missed={missedOf(user, r.lead_missed_count)} />
    },
    { key: "salesperson", header: "Salesperson", width: 140, render: r => <CellText>{r.assigned_to_name ?? "—"}</CellText> },
    { key: "task", header: "Task", width: 100, render: r => <CellText>{followupTask(r.call_type)}</CellText> },
    { key: "wasDue", header: "Was Due", width: 160, render: r => <CellText>{wasDue(r.scheduled_at)}</CellText> }
  ];
  return (
    <PagedTable
      title={detail.title}
      columns={columns}
      fetchPage={(p, size) => apiListMissedFollowupsPage(p, size, { assignedToId: detail.agentIds, dateFrom: detail.dateFrom, dateTo: detail.dateTo, sourceBucket: detail.sourceBucket, propertyId: detail.propertyId, noProperty: detail.noProperty })}
      resetKey={JSON.stringify(detail)}
      rowKey={r => r.id}
      emptyText="No missed follow-ups."
      rowLabel="Follow-up"
      onRowPress={open}
      back={back}
    />
  );
}

function SiteVisits({ detail, user, onOpenLead, back }: {
  detail: Extract<ReportDetail, { view: "site-visit-card" | "site-visits" }>; user: SessionUser; onOpenLead: (id: string) => void; back: React.ReactNode;
}) {
  const detailKey = JSON.stringify(detail);
  // Site-visit lists come whole from the report call: fetched once, then sliced per page.
  const cache = useRef<{ key: string; rows: TeamSiteVisitLead[] } | null>(null);
  const fetchPage = async (page: number, size: number): Promise<PageResult<TeamSiteVisitLead>> => {
    if (page === 1 || cache.current?.key !== detailKey) {
      const r = await apiGetTeamReport(detail.filters);
      // Marketing Reports: the leads with a site visit in the range; a Site Visit card: its leads.
      const rows = detail.view === "site-visits"
        ? r.siteVisits.leads.filter(siteVisitsMatch(detail.match))
        : r.siteVisits.leads.filter(SITE_VISIT_CARD_MATCH[detail.card]);
      cache.current = { key: detailKey, rows };
    }
    const all = cache.current?.rows ?? [];
    return { rows: all.slice((page - 1) * size, page * size), totalCount: all.length };
  };
  const count = detail.view === "site-visit-card" ? SITE_VISIT_CARD_COUNT[detail.card] : siteVisitsCount(detail.match);
  const columns: WebColumn<TeamSiteVisitLead>[] = [
    {
      key: "name", header: "Lead Name", width: 150,
      render: r => <LeadNameCell name={r.name} phone={r.phone ? displayPhone(r.phone, user) : null} onOpen={() => onOpenLead(r.leadId)} missed={missedOf(user, r.missedTaskCount)} />
    },
    { key: "salesperson", header: "Salesperson", width: 140, render: r => <CellText>{r.salesperson ?? "—"}</CellText> },
    { key: "scheduled", header: "SV Schedule Date", width: 130, render: r => <CellText>{formatDate(r.scheduledAt)}</CellText> },
    { key: "done", header: "SV Done Date", width: 120, render: r => <CellText>{r.doneAt ? formatDate(r.doneAt) : r.done ? "Done" : "-"}</CellText> },
    { key: "status", header: "Lead Status", width: 130, render: r => <CellText>{statusOf(r.status)}</CellText> },
    ...(count ? [{ key: "count", header: count.label, width: 120, render: (r: TeamSiteVisitLead) => <CellText strong>{count.value(r)}</CellText> }] : [])
  ];
  return (
    <PagedTable
      title={detail.title}
      columns={columns}
      fetchPage={fetchPage}
      resetKey={detailKey}
      rowKey={r => r.leadId}
      emptyText="No leads for this card."
      rowLabel="Lead"
      onRowPress={r => onOpenLead(r.leadId)}
      back={back}
    />
  );
}

const styles = StyleSheet.create({
  list: { flex: 1, backgroundColor: colors.page },
  content: { padding: 16, paddingBottom: 32 },
  above: { marginBottom: 12 }
});
