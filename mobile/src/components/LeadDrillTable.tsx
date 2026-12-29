// The website's LeadDrillDownPanel table: the real leads behind a number box
// (dashboard tile, analytics count, report number). One page at a time.
// Laid out like that panel: one table card with the box's title and
// "Close ✕", columns Lead Name 🔍 · Email · Status (filter; ▾ to change where
// the website allows) · Assigned To (filter) · Date (sort) · Feedback ·
// Next Call Date · Campaign (Admin, filter) · Actions (WhatsApp / Call).
// The column filters only narrow the box's own leads, never widen them.
import React, { useEffect, useMemo, useState } from "react";
import { FlatList, RefreshControl, StyleSheet, Text, View } from "react-native";
import type { ApiLeadRow } from "../api";
import { displayEmail, displayPhone, isAdmin, isSalesMember, canViewCampaigns, seesTeam, SessionUser } from "../helpers";
import { isHr } from "../viewOnlyAccess";
import { fullName, useDirectory } from "../directory";
import { isLeadAssignableUser, nextCallFor } from "../dataCalling";
import { canChangeLeadStatus, LeadStatus, STATUS_OPTIONS, STATUS_TO_CODE, statusOf } from "../leadStatus";
import { changeLeadStatus } from "../leadStatusChange";
import { latestLogMessage } from "../campaignDownloads";
import Pager, { DEFAULT_PAGE_SIZE } from "./Pager";
import { useServerPages } from "./useServerPages";
import { SearchMultiSelect } from "./SearchSelect";
import WebTable, { CellText, DateTimeCell, HeaderSearch, NextCallCell, SortHeader, StatusPill, WebColumn } from "./WebTable";
import RowActionsMenu from "./RowActionsMenu";
import { callActions, CardHead, LeadNameCell, tableStyles } from "./TableCard";
import { useCallFeedback } from "./CallFeedbackSheet";
import LoadError from "./LoadError";
import { StatusSheet } from "../screens/LeadDetailScreen";
import { colors } from "../theme";

// A pick outside the box's own scope matches nothing (website "__NONE__" / nil id).
const NONE = "__NONE__";
const NIL_UUID = "00000000-0000-0000-0000-000000000000";
const narrow = (picked: string[], base: string[] | undefined, none: string): string[] | undefined => {
  if (picked.length === 0) return base;
  if (!base || base.length === 0) return picked;
  const both = picked.filter(p => base.includes(p));
  return both.length > 0 ? both : [none];
};

/** The filters both lead endpoints share (GET /leads via LeadListFilters or ReportLeadFilters). */
export interface DrillFilters {
  status?: string[];
  assignedAgentId?: string[];
  campaign?: string[];
  search?: string;
  sortDir?: "asc" | "desc";
}

export default function LeadDrillTable<F extends DrillFilters>({ title, desc, filters, fetchPage, fetchCampaigns, user, onOpenLead, onClose, above, onLeadsChanged, showCampaign }: {
  title: string;
  /** Line under the title, e.g. "(This Week)". */
  desc?: string;
  /** The box's own filters; the column filters only narrow them. */
  filters: F;
  fetchPage: (page: number, size: number, filters: F) => Promise<{ rows: ApiLeadRow[]; totalCount: number }>;
  fetchCampaigns: (filters: F) => Promise<string[]>;
  user: SessionUser;
  onOpenLead: (id: string) => void;
  /** Close ✕ in the card heading. */
  onClose?: () => void;
  /** Above the card (website "← Back to Reports"). */
  above?: React.ReactNode;
  /** A lead's status was changed here — App reloads the other lists and counts. */
  onLeadsChanged?: () => void;
  /** Campaign column + filter. Default: admins. Reports pass the user's campaign access instead (website showCampaign). */
  showCampaign?: boolean;
}) {
  const { users } = useDirectory();
  const admin = isAdmin(user);
  const campaignCol = showCampaign ?? (admin || (isHr(user) && canViewCampaigns(user)));
  // Website: a Manager sees the status but can't change it from this table.
  const isManager = user.roleType === "Manager" && !admin;
  const [searchText, setSearchText] = useState("");
  const [search, setSearch] = useState("");
  const [sortDir, setSortDir] = useState<"asc" | "desc" | undefined>(undefined);
  const [statusPick, setStatusPick] = useState<string[]>([]);
  const [agentPick, setAgentPick] = useState<string[]>([]);
  const [campaignPick, setCampaignPick] = useState<string[]>([]);
  const [campaignOptions, setCampaignOptions] = useState<string[]>([]);
  const [statusLead, setStatusLead] = useState<ApiLeadRow | null>(null);
  const [message, setMessage] = useState("");
  const [rowVersion, setRowVersion] = useState(0);
  const calls = useCallFeedback(user, { onMessage: setMessage, onDone: () => setRowVersion(v => v + 1) });

  useEffect(() => {
    const t = setTimeout(() => setSearch(searchText.trim()), 350);
    return () => clearTimeout(t);
  }, [searchText]);

  useEffect(() => {
    if (!message) return;
    const t = setTimeout(() => setMessage(""), 4000);
    return () => clearTimeout(t);
  }, [message]);

  // Campaign column / filter (see showCampaign); options from this box's own leads.
  useEffect(() => {
    if (!campaignCol) return;
    let cancelled = false;
    fetchCampaigns(filters).then(r => { if (!cancelled) setCampaignOptions(r); }).catch(() => {});
    return () => { cancelled = true; };
  }, [campaignCol, filters]); // eslint-disable-line react-hooks/exhaustive-deps

  const listFilters = useMemo<F>(() => {
    // Qualified / Unqualified markers stay; plain status codes are intersected with the picks.
    const base = filters.status ?? [];
    const markers = base.filter(s => s.startsWith("@"));
    const codes = narrow(statusPick, base.filter(s => !s.startsWith("@")), NONE) ?? [];
    const status = [...markers, ...codes];
    return {
      ...filters,
      status: status.length ? status : undefined,
      assignedAgentId: narrow(agentPick, filters.assignedAgentId, NIL_UUID),
      campaign: narrow(campaignPick, filters.campaign, NONE),
      search: search || filters.search,
      sortDir
    };
  }, [filters, statusPick, agentPick, campaignPick, search, sortDir]);

  const list = useServerPages<ApiLeadRow>((p, size) => fetchPage(p, size, listFilters), listFilters, rowVersion, DEFAULT_PAGE_SIZE, "Could not load leads.");
  const { rows, loading, refreshing, error } = list;

  const statusOptions = STATUS_OPTIONS.map(st => ({ value: STATUS_TO_CODE[st], label: st }));
  const agentOptions = useMemo(
    () => users.filter(isLeadAssignableUser).map(u => ({ value: u.id, label: fullName(u) })).sort((a, b) => a.label.localeCompare(b.label)),
    [users]
  );

  const saveStatus = async (next: LeadStatus, seen: ApiLeadRow) => {
    if (!statusLead) return;
    await changeLeadStatus(seen, next);
    setMessage(`Status updated to: ${next}`);
    setRowVersion(v => v + 1);
    onLeadsChanged?.();
  };

  const columns: WebColumn<ApiLeadRow>[] = [
    {
      key: "name",
      width: 150,
      header: <HeaderSearch label="Lead Name" value={searchText} onChange={setSearchText} placeholder="Search name or phone..." />,
      render: l => (
        <LeadNameCell
          name={l.name}
          phone={displayPhone(l.phone, user)}
          onOpen={() => onOpenLead(l.id)}
          // MissedCountBadge: Admins and Managers only
          missed={seesTeam(user) ? l.missed_task_count : undefined}
        />
      )
    },
    { key: "email", header: "Email", width: 180, render: l => <CellText>{l.email ? displayEmail(l.email, user) : "—"}</CellText> },
    {
      key: "status",
      width: 130,
      header: <SearchMultiSelect variant="header" label="Status" options={statusOptions} selected={statusPick} onChange={setStatusPick} />,
      render: l => {
        const editable = !isManager && canChangeLeadStatus(l, user, users);
        return <StatusPill text={statusOf(l.status_code)} editable={editable} onPress={() => setStatusLead(l)} />;
      }
    },
    {
      key: "assignedTo",
      width: 140,
      // Assigned To filter stays hidden for sales agents (user's choice).
      header: isSalesMember(user) ? "Assigned To" : <SearchMultiSelect variant="header" label="Assigned To" options={agentOptions} selected={agentPick} onChange={setAgentPick} />,
      render: l => <CellText strong>{l.assigned_agent_name || "Unassigned"}</CellText>
    },
    { key: "date", width: 120, header: <SortHeader dir={sortDir} onChange={setSortDir} />, render: l => <DateTimeCell iso={l.created_at} /> },
    { key: "feedback", header: "Feedback", width: 200, render: l => <CellText lines={3}>{latestLogMessage(l)}</CellText> },
    { key: "nextCall", header: "Next Call Date", width: 130, render: l => <NextCallCell next={nextCallFor(l.task_due_at ?? undefined)} /> },
    ...(campaignCol ? [{
      key: "campaign",
      width: 160,
      header: <SearchMultiSelect variant="header" label="Campaign" options={campaignOptions} selected={campaignPick} onChange={setCampaignPick} />,
      render: (l: ApiLeadRow) => <CellText>{l.campaign || l.source || "—"}</CellText>
    }] : []),
    {
      key: "actions",
      header: "Actions",
      width: 80,
      render: l => <RowActionsMenu label="Lead actions" actions={callActions(() => calls.startWhatsApp(l), () => calls.startCall(l))} />
    }
  ];

  const table = (
    <WebTable
      columns={columns}
      rows={error ? [] : rows}
      rowKey={l => l.id}
      stickyFirst
      onRowPress={l => onOpenLead(l.id)}
      loading={loading && !refreshing && rows.length === 0 && !error}
      toolbar={<CardHead title={title} desc={desc} onClose={onClose} />}
      empty={error ? <LoadError message={error} onRetry={list.reload} /> : <Text style={tableStyles.empty}>No leads in this category for the selected date range.</Text>}
      footer={<Pager {...list.pagerProps} layout="table" rowLabel="Lead" />}
    />
  );

  return (
    <>
      <FlatList
        ref={list.listRef}
        style={styles.list}
        contentContainerStyle={styles.content}
        data={[] as ApiLeadRow[]}
        renderItem={() => null}
        keyboardShouldPersistTaps="handled"
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={list.refresh} />}
        ListHeaderComponent={
          <>
            <View onLayout={list.onHeaderLayout} style={styles.above}>{above}{!!message && <Text style={tableStyles.message}>{message}</Text>}</View>
            {table}
          </>
        }
      />
      {statusLead && <StatusSheet open lead={statusLead} isAdmin={admin} onClose={() => setStatusLead(null)} onSave={saveStatus} />}
    </>
  );
}

const styles = StyleSheet.create({
  list: { flex: 1, backgroundColor: colors.page },
  content: { padding: 16, paddingBottom: 32 },
  above: { gap: 12, marginBottom: 12 }
});
