// The rows of the website's report tables, as phone cards. Same columns,
// wording and masking as TeamReports.tsx (MISSED_TASK_COLUMNS,
// DATA_CALLING_COLUMNS, SiteVisitCardList, Salesperson Site Visit Report).
// Each card opens its lead.
import React from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import type { TeamDataCallingLeadRow, TeamMissedTaskRow, TeamSiteVisitLead } from "../apiReports";
import { displayPhone, isAdminOrManager, SessionUser } from "../helpers";
import { statusOf } from "../leadStatus";
import { CALL_TYPE_LABEL, formatDate, formatDateTime, normalizeCallResult } from "../reportDetail";
import { colors } from "../theme";

export function KV({ label, value, strong }: { label: string; value: React.ReactNode; strong?: boolean }) {
  return (
    <View style={styles.kv}>
      <Text style={styles.kvLabel} numberOfLines={1}>{label}</Text>
      <Text style={[styles.kvValue, strong && styles.kvStrong]}>{value}</Text>
    </View>
  );
}

/** Lead name, masked phone and the "Missed ×n" badge (Admins and Managers only). */
export function LeadHead({ name, phone, missed, user, right }: { name: string; phone: string | null; missed?: number; user: SessionUser; right?: React.ReactNode }) {
  return (
    <View style={styles.head}>
      <View style={styles.headText}>
        <Text style={styles.name} numberOfLines={2}>{name}</Text>
        {!!phone && <Text style={styles.phone}>{displayPhone(phone, user)}</Text>}
        {isAdminOrManager(user) && !!missed && <Text style={styles.missed}>Missed ×{missed}</Text>}
      </View>
      {right}
    </View>
  );
}

export function RowCard({ onPress, children }: { onPress?: () => void; children: React.ReactNode }) {
  return (
    <Pressable disabled={!onPress} onPress={onPress} style={({ pressed }) => [styles.card, pressed && !!onPress && styles.pressed]}>
      {children}
    </Pressable>
  );
}

export function MissedTaskCard({ r, user, onOpenLead }: { r: TeamMissedTaskRow; user: SessionUser; onOpenLead: (id: string) => void }) {
  return (
    <RowCard onPress={() => onOpenLead(r.lead_id)}>
      <LeadHead name={r.lead_name} phone={r.phone} missed={r.missed_task_count} user={user} />
      <View style={styles.grid}>
        <KV label="Salesperson" value={r.assigned_to_name ?? "—"} />
        <KV label="Task" value={CALL_TYPE_LABEL[r.call_type] ?? r.call_type} />
        <KV label="Missed Date" value={formatDateTime(r.scheduled_at)} />
        <KV label="Lead Status" value={statusOf(r.lead_status)} />
        <KV label="Next Call Date" value={formatDateTime(r.next_call_at)} />
      </View>
    </RowCard>
  );
}

export function DataCallingCard({ r, user, onOpenLead }: { r: TeamDataCallingLeadRow; user: SessionUser; onOpenLead: (id: string) => void }) {
  const { callStatus, callSubStatus } = normalizeCallResult(r.call_status, r.call_sub_status);
  const qualification = callStatus === "Connected" && callSubStatus
    ? (callSubStatus === "Qualified" ? "Qualified" : "Not Qualified")
    : callStatus === "Not Reachable" && callSubStatus ? callSubStatus : "-";
  return (
    <RowCard onPress={() => onOpenLead(r.lead_id)}>
      <LeadHead name={r.lead_name} phone={r.phone} missed={r.missed_task_count} user={user} />
      <View style={styles.grid}>
        <KV label="Salesperson" value={r.assigned_to_name ?? "—"} />
        <KV label="Sub-Source" value={r.sub_source ?? "—"} />
        <KV label="Call Status" value={callStatus ?? "Not called yet"} />
        <KV label="Qualification" value={qualification} />
        <KV label="Last Called" value={formatDateTime(r.last_called_at)} />
        <KV label="Next Call Date" value={formatDateTime(r.next_call_at)} />
      </View>
    </RowCard>
  );
}

/** A Site Visit card's list row (website SiteVisitCardList). */
export function SiteVisitCardRow({ r, user, count, onOpenLead }: {
  r: TeamSiteVisitLead; user: SessionUser; count?: { label: string; value: (r: TeamSiteVisitLead) => number }; onOpenLead: (id: string) => void;
}) {
  return (
    <RowCard onPress={() => onOpenLead(r.leadId)}>
      <LeadHead name={r.name} phone={r.phone} missed={r.missedTaskCount} user={user} />
      <View style={styles.grid}>
        <KV label="Salesperson" value={r.salesperson ?? "—"} />
        <KV label="SV Schedule Date" value={formatDate(r.scheduledAt)} />
        <KV label="SV Done Date" value={r.doneAt ? formatDate(r.doneAt) : r.done ? "Done" : "-"} />
        <KV label="Lead Status" value={statusOf(r.status)} />
        {count && <KV label={count.label} value={count.value(r)} strong />}
      </View>
    </RowCard>
  );
}

/** Columns the website's Manage Columns can hide (SV_MENU); the rest always show. */
export type SvColumnKey = "missed" | "q2sv" | "missedTasks" | "nextCall";

/** Salesperson Site Visit Report row — the website table's columns (`show` = Manage Columns picks; left out = all). */
export function SiteVisitReportRow({ r, user, q2sv, onOpenLead, show }: {
  r: TeamSiteVisitLead; user: SessionUser; q2sv: string; onOpenLead: (id: string) => void; show?: Record<SvColumnKey, boolean>;
}) {
  const on = (k: SvColumnKey) => !show || show[k];
  return (
    <RowCard onPress={() => onOpenLead(r.leadId)}>
      <LeadHead name={r.name} phone={r.phone} missed={r.missedTaskCount} user={user} />
      <View style={styles.grid}>
        <KV label="SV Schedule Date" value={formatDate(r.scheduledAt)} />
        <KV label="SV Done Date" value={r.doneAt ? formatDate(r.doneAt) : r.done ? "Done" : "-"} />
        <KV label="SV Reschedule Date" value={formatDate(r.rescheduledAt)} />
        {on("missed") && <KV label="SV Missed" value={r.missedCount} />}
        <KV label="Reschedule Count" value={r.rescheduleCount} strong />
        {on("q2sv") && <KV label="Q2SV %age" value={q2sv} />}
        {on("missedTasks") && <KV label="SV Missed Tasks" value={r.allMissedCount} />}
        {on("nextCall") && <KV label="Next Call Date" value={formatDateTime(r.nextCallAt)} />}
      </View>
      <View style={styles.reason}>
        <Text style={styles.kvLabel}>Reschedule Reason</Text>
        <Text style={styles.reasonText}>{r.rescheduleReason || "-"}</Text>
      </View>
    </RowCard>
  );
}

export const rowStyles = StyleSheet.create({
  empty: { textAlign: "center", color: colors.textFaint, fontStyle: "italic", paddingVertical: 24, fontSize: 13 }
});

const styles = StyleSheet.create({
  card: { backgroundColor: colors.white, borderRadius: 14, borderWidth: 1, borderColor: "#EDEFF3", padding: 12, gap: 10 },
  pressed: { backgroundColor: "#F8FAFC" },
  head: { flexDirection: "row", alignItems: "flex-start", gap: 10 },
  headText: { flex: 1, minWidth: 0 },
  name: { fontSize: 14.5, fontWeight: "700", color: colors.text },
  phone: { fontSize: 12, color: colors.textSoft, marginTop: 2 },
  missed: { fontSize: 11, fontWeight: "700", color: "#DC2626", marginTop: 2 },
  grid: { flexDirection: "row", flexWrap: "wrap", rowGap: 8 },
  kv: { width: "50%", paddingRight: 8, gap: 1 },
  kvLabel: { fontSize: 11, color: colors.textSoft },
  kvValue: { fontSize: 12.5, color: colors.textMid },
  kvStrong: { fontWeight: "700", color: colors.text },
  reason: { gap: 1 },
  reasonText: { fontSize: 12.5, color: colors.textMid }
});
