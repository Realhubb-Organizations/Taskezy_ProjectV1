// Manager Reports → a missed follow-ups count → its rows (website
// ReportDetailView.tsx MISSED_FOLLOWUP_COLUMNS: Lead Name, Salesperson,
// Task, Was Due). Opens the lead.
import React from "react";
import { View } from "react-native";
import type { ApiFollowupRow } from "../apiReportsAdmin";
import type { SessionUser } from "../helpers";
import { KV, LeadHead, RowCard } from "./ReportRows";

const wasDue = (iso: string | null) =>
  iso ? new Date(iso).toLocaleString("en-IN", { day: "2-digit", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" }) : "-";
const taskLabel = (t: ApiFollowupRow["call_type"]) => (t === "SITE_VISIT" ? "Site Visit" : t === "MEETING" ? "Meeting" : "Call Back");

export function MissedFollowupCard({ r, user, onOpenLead }: { r: ApiFollowupRow; user: SessionUser; onOpenLead: (id: string) => void }) {
  const leadId = r.lead_id;
  return (
    <RowCard onPress={leadId ? () => onOpenLead(leadId) : undefined}>
      <LeadHead name={r.lead_name} phone={r.phone} missed={r.lead_missed_count ?? undefined} user={user} />
      <View style={{ flexDirection: "row", flexWrap: "wrap", rowGap: 8 }}>
        <KV label="Salesperson" value={r.assigned_to_name ?? "—"} />
        <KV label="Task" value={taskLabel(r.call_type)} />
        <KV label="Was Due" value={wasDue(r.scheduled_at)} />
      </View>
    </RowCard>
  );
}
