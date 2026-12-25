// What a notification opens when it's about several leads — the website's
// alert-leads page (crm/dashboard/alert-leads): "← Back to Dashboard" above
// one table card with "Close ✕" in its heading. Either:
//   - a missed alert's frozen missed-lead records (MissedRecordsList.tsx):
//     each lead as it was when it was missed, read only; or
//   - a list of live leads, e.g. "Morning: 11 leads waiting to be assigned"
//     (LeadDrillDownPanel.tsx): Lead Name 🔍, Status / Assigned To / Campaign
//     column filters, Date sort, status change where the website allows it.
// Tapping a lead opens it. Close and Back both return to the Dashboard.
import React, { useEffect, useMemo, useState } from "react";
import { Image, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { ArrowLeft } from "lucide-react-native";
import { apiGetDistinctCampaigns, apiListLeadsPage, ApiLeadRow, LeadListFilters } from "../api";
import { apiListMissedRecords, ApiMissedRecord } from "../apiNotifications";
import type { AlertLeadsDetail } from "../notificationTarget";
import { displayEmail, displayPhone, isAdmin, isSalesMember, SessionUser } from "../helpers";
import { fullName, useDirectory } from "../directory";
import { isLeadAssignableUser, nextCallFor, formatFollowupDate, formatFollowupTime } from "../dataCalling";
import { canChangeLeadStatus, LeadStatus, STATUS_OPTIONS, STATUS_TO_CODE, statusOf } from "../leadStatus";
import { changeLeadStatus } from "../leadStatusChange";
import { normalizeCallResult } from "../reportDetail";
import { latestLogMessage } from "../campaignDownloads";
import Pager from "../components/Pager";
import { useServerPages } from "../components/useServerPages";
import { SearchMultiSelect } from "../components/SearchSelect";
import WebTable, { CellText, DateTimeCell, HeaderSearch, NextCallCell, SortHeader, StatusPill, WebColumn } from "../components/WebTable";
import RowActionsMenu from "../components/RowActionsMenu";
import { CallGlyph } from "../components/DcLeadCard";
import { useCallFeedback } from "../components/CallFeedbackSheet";
import LoadError from "../components/LoadError";
import { StatusSheet } from "./LeadDetailScreen";
import { colors } from "../theme";

const WHATSAPP = require("../../assets/icons/whatsapp.png");

const missLabel = (r: ApiMissedRecord) =>
  r.miss_type === "LEAD" ? "No reply in 20 min" : `Missed ${r.call_type ? r.call_type.replace("_", " ").toLowerCase() : "call"}`;

// A Data Calling lead's status is its call status.
const missedStatusLabel = (r: ApiMissedRecord) =>
  r.source === "Bulk Upload" ? (normalizeCallResult(r.call_status, null).callStatus || "Not called yet") : r.status_code ? statusOf(r.status_code) : "—";

// A pick outside the alert's own scope matches nothing (website "__NONE__" / nil id).
const NIL_UUID = "00000000-0000-0000-0000-000000000000";
const narrow = (picked: string[], base: string[] | undefined, none: string): string[] | undefined => {
  if (picked.length === 0) return base;
  if (!base || base.length === 0) return picked;
  const both = picked.filter(p => base.includes(p));
  return both.length > 0 ? both : [none];
};

export default function AlertLeadsScreen({ detail, user, onOpenLead, onClose }: {
  detail: AlertLeadsDetail | null;
  user: SessionUser;
  onOpenLead: (leadId: string) => void;
  /** Close ✕ / ← Back to Dashboard. */
  onClose: () => void;
}) {
  return (
    <ScrollView style={styles.page} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
      {/* Website: ui-btn-secondary "← Back to Dashboard" above the card. */}
      <Pressable onPress={onClose} style={({ pressed }) => [styles.backBtn, pressed && styles.backPressed]} accessibilityRole="button">
        <ArrowLeft size={16} color={colors.text} />
        <Text style={styles.backText}>Back to Dashboard</Text>
      </Pressable>
      {detail?.view === "missed-records" ? (
        <MissedRecords detail={detail} user={user} onOpenLead={onOpenLead} onClose={onClose} />
      ) : detail ? (
        <LiveLeads detail={detail} user={user} onOpenLead={onOpenLead} onClose={onClose} />
      ) : (
        <View style={styles.card}><Text style={styles.empty}>This notification&apos;s leads could not be opened.</Text></View>
      )}
    </ScrollView>
  );
}

/** The card heading: title (and a line under it) with "Close ✕" on the right. */
function CardHead({ title, desc, onClose }: { title: string; desc?: string; onClose: () => void }) {
  return (
    <View style={styles.head}>
      <View style={styles.headText}>
        <Text style={styles.title}>{title}</Text>
        {!!desc && <Text style={styles.desc}>{desc}</Text>}
      </View>
      <Pressable onPress={onClose} hitSlop={10} accessibilityLabel="Close">
        <Text style={styles.close}>Close ✕</Text>
      </Pressable>
    </View>
  );
}

// ---------------------------------------------------------------- missed records

function MissedRecords({ detail, user, onOpenLead, onClose }: {
  detail: Extract<AlertLeadsDetail, { view: "missed-records" }>;
  user: SessionUser;
  onOpenLead: (id: string) => void;
  onClose: () => void;
}) {
  const admin = isAdmin(user);
  const list = useServerPages<ApiMissedRecord>((p, size) => apiListMissedRecords(detail.filters, p, size), detail.filters, undefined, undefined, "Could not load the missed leads.");
  const { rows, loading, error } = list;

  const columns: WebColumn<ApiMissedRecord>[] = [
    {
      key: "name",
      header: "Lead Name",
      width: 150,
      render: r => (
        <View>
          <Text style={styles.recordName} numberOfLines={2}>{r.lead_name}</Text>
          {!!r.lead_phone && <Text style={styles.phone} numberOfLines={1}>{displayPhone(r.lead_phone, user)}</Text>}
        </View>
      )
    },
    { key: "missedAt", header: "Missed At", width: 120, render: r => <DateTimeCell iso={r.missed_at} /> },
    { key: "missed", header: "Missed", width: 140, render: r => <CellText>{missLabel(r)}</CellText> },
    { key: "missedStatus", header: "Missed Status", width: 130, render: r => <CellText>{missedStatusLabel(r)}</CellText> },
    { key: "assignedTo", header: "Assigned To", width: 130, render: r => <CellText strong>{r.agent_name || "Unassigned"}</CellText> },
    {
      key: "nextCall",
      header: "Next Call Date",
      width: 130,
      // Website: when there was a next call, it was overdue at the miss — red OVERDUE, date, time.
      render: r => {
        const d = r.next_call_at ? new Date(r.next_call_at) : null;
        if (!d || isNaN(d.getTime())) return <CellText faint>—</CellText>;
        return (
          <View>
            <Text style={styles.overdueTag}>OVERDUE</Text>
            <Text style={styles.overdue} numberOfLines={1}>{formatFollowupDate(d)}</Text>
            <Text style={styles.overdueSmall} numberOfLines={1}>{formatFollowupTime(d)}</Text>
          </View>
        );
      }
    },
    { key: "feedback", header: "Feedback", width: 200, render: r => <CellText lines={3}>{r.feedback || "—"}</CellText> },
    { key: "property", header: "Property", width: 130, render: r => <CellText>{r.property_name || "—"}</CellText> },
    ...(admin ? [{ key: "campaign", header: "Campaign", width: 150, render: (r: ApiMissedRecord) => <CellText>{r.campaign || "—"}</CellText> }] : [])
  ];

  return (
    <WebTable
      columns={columns}
      rows={error ? [] : rows}
      rowKey={r => r.id}
      stickyFirst
      onRowPress={r => { if (r.lead_id) onOpenLead(r.lead_id); }}
      loading={loading && rows.length === 0 && !error}
      toolbar={<CardHead title={detail.title} desc="Each lead as it was when it was missed." onClose={onClose} />}
      empty={error ? <LoadError message={error} onRetry={list.reload} /> : <Text style={styles.empty}>No missed leads for this notification.</Text>}
      footer={<Pager {...list.pagerProps} layout="table" rowLabel="Missed lead" />}
    />
  );
}

// ---------------------------------------------------------------- live leads

function LiveLeads({ detail, user, onOpenLead, onClose }: {
  detail: Extract<AlertLeadsDetail, { view: "leads" }>;
  user: SessionUser;
  onOpenLead: (id: string) => void;
  onClose: () => void;
}) {
  const { users } = useDirectory();
  const admin = isAdmin(user);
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

  // The alert's own filters, all of them, exactly as the website's
  // LeadDrillDownPanel passes its baseFilters to GET /leads (with no lead ids
  // and no agent that is every lead the person can see, same as the website).
  // The column filters only narrow them.
  const baseFilters = useMemo<LeadListFilters>(() => ({ ...(detail.filters as LeadListFilters) }), [detail.filters]);

  // Campaign column / filter: Admin only (website); options from this alert's own leads.
  useEffect(() => {
    if (!admin) return;
    let cancelled = false;
    apiGetDistinctCampaigns(baseFilters).then(r => { if (!cancelled) setCampaignOptions(r); }).catch(() => {});
    return () => { cancelled = true; };
  }, [admin, baseFilters]);

  const listFilters = useMemo<LeadListFilters>(() => ({
    ...baseFilters,
    status: narrow(statusPick, baseFilters.status, "__NONE__"),
    assignedAgentId: narrow(agentPick, baseFilters.assignedAgentId, NIL_UUID),
    campaign: campaignPick.length ? campaignPick : baseFilters.campaign,
    search: search || baseFilters.search,
    sortDir
  }), [baseFilters, statusPick, agentPick, campaignPick, search, sortDir]);

  const list = useServerPages<ApiLeadRow>((p, size) => apiListLeadsPage(p, size, listFilters), listFilters, rowVersion, undefined, "Could not load leads.");
  const { rows, loading, error } = list;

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
  };

  const columns: WebColumn<ApiLeadRow>[] = [
    {
      key: "name",
      width: 150,
      header: <HeaderSearch label="Lead Name" value={searchText} onChange={setSearchText} placeholder="Search name or phone..." />,
      render: l => (
        <View>
          <Pressable onPress={() => onOpenLead(l.id)} hitSlop={4}>
            <Text style={styles.leadName} numberOfLines={2}>{l.name}</Text>
          </Pressable>
          <Text style={styles.phone} numberOfLines={1}>{displayPhone(l.phone, user)}</Text>
          {/* MissedCountBadge: Admins and Managers only (as on the Leads table) */}
          {(admin || isManager) && !!l.missed_task_count && <Text style={styles.missed}>Missed ×{l.missed_task_count}</Text>}
        </View>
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
      // Assigned To filter stays hidden for sales agents (user's choice, same as the lead lists).
      header: isSalesMember(user) ? "Assigned To" : <SearchMultiSelect variant="header" label="Assigned To" options={agentOptions} selected={agentPick} onChange={setAgentPick} />,
      render: l => <CellText strong>{l.assigned_agent_name || "Unassigned"}</CellText>
    },
    { key: "date", width: 120, header: <SortHeader dir={sortDir} onChange={setSortDir} />, render: l => <DateTimeCell iso={l.created_at} /> },
    { key: "feedback", header: "Feedback", width: 200, render: l => <CellText lines={3}>{latestLogMessage(l)}</CellText> },
    { key: "nextCall", header: "Next Call Date", width: 130, render: l => <NextCallCell next={nextCallFor(l.task_due_at ?? undefined)} /> },
    ...(admin ? [{
      key: "campaign",
      width: 160,
      header: <SearchMultiSelect variant="header" label="Campaign" options={campaignOptions} selected={campaignPick} onChange={setCampaignPick} />,
      render: (l: ApiLeadRow) => <CellText>{l.campaign || l.source || "—"}</CellText>
    }] : []),
    {
      key: "actions",
      header: "Actions",
      width: 80,
      render: l => (
        <RowActionsMenu
          label="Lead actions"
          actions={[
            { label: "WhatsApp", icon: <Image source={WHATSAPP} style={styles.menuIcon} resizeMode="contain" />, onPress: () => calls.startWhatsApp(l) },
            { label: "Call", icon: <CallGlyph size={15} color="#475569" />, onPress: () => calls.startCall(l) }
          ]}
        />
      )
    }
  ];

  return (
    <>
      {!!message && <Text style={styles.message}>{message}</Text>}
      <WebTable
        columns={columns}
        rows={error ? [] : rows}
        rowKey={l => l.id}
        stickyFirst
        onRowPress={l => onOpenLead(l.id)}
        loading={loading && rows.length === 0 && !error}
        toolbar={<CardHead title={detail.title} onClose={onClose} />}
        empty={error ? <LoadError message={error} onRetry={list.reload} /> : <Text style={styles.empty}>No leads found.</Text>}
        footer={<Pager {...list.pagerProps} layout="table" rowLabel="Lead" />}
      />
      {statusLead && <StatusSheet open lead={statusLead} isAdmin={admin} onClose={() => setStatusLead(null)} onSave={saveStatus} />}
    </>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.page },
  content: { padding: 16, paddingBottom: 32, gap: 16 },
  backBtn: { alignSelf: "flex-start", flexDirection: "row", alignItems: "center", gap: 8, height: 38, paddingHorizontal: 14, borderRadius: 8, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.white },
  backPressed: { backgroundColor: "#F8FAFC" },
  backText: { fontSize: 13, fontWeight: "600", color: colors.text },
  card: { backgroundColor: colors.white, borderRadius: 16, borderWidth: 1, borderColor: colors.border, padding: 24 },
  head: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12, paddingHorizontal: 16, paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: "#F1F5F9" },
  headText: { flex: 1, minWidth: 0 },
  title: { fontSize: 15, fontWeight: "700", color: colors.text },
  desc: { fontSize: 12, color: colors.textSoft, marginTop: 2 },
  close: { fontSize: 11, fontWeight: "700", color: "#94A3B8" },
  empty: { textAlign: "center", color: colors.textFaint, fontStyle: "italic", fontSize: 12 },
  message: { fontSize: 12.5, color: colors.navy, fontWeight: "600" },
  recordName: { fontSize: 13.5, fontWeight: "700", color: colors.text, lineHeight: 18 },
  leadName: { fontSize: 13.5, fontWeight: "700", color: colors.navy, lineHeight: 18 },
  phone: { fontSize: 12, color: colors.textSoft, fontFamily: "monospace", marginTop: 2 },
  missed: { fontSize: 10.5, fontWeight: "600", color: "#DC2626", marginTop: 2 },
  overdueTag: { fontSize: 10, fontWeight: "700", letterSpacing: 0.4, color: "#DC2626" },
  overdue: { fontSize: 13.5, color: "#DC2626" },
  overdueSmall: { fontSize: 12, color: "#DC2626" },
  menuIcon: { width: 16, height: 16 }
});
