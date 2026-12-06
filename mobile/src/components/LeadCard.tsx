// One lead in a list — the approved card layout: name + status, phone · email
// on one line, a 2-column grid (agent, property, created, campaign, source), the note,
// then the next call time. Masking follows the website (Admin sees full).
import React from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { Tag } from "lucide-react-native";
import type { ApiLeadRow } from "../api";
import { displayEmail, displayPhone, formatTaskClock, isAdmin, isAdminOrManager, SessionUser } from "../helpers";
import { statusOf } from "../leadStatus";
import { nextCallFor } from "../dataCalling";
import StatusChip from "./StatusChip";
import WebIcon from "./WebIcon";
import { colors } from "../theme";

const shortDate = (iso: string) => {
  const d = new Date(iso);
  return isNaN(d.getTime()) ? "—" : d.toLocaleDateString("en-IN", { day: "2-digit", month: "short" });
};

function Cell({ icon, text }: { icon: React.ReactNode; text: string }) {
  return (
    <View style={styles.cell}>
      <View style={styles.cellIcon}>{icon}</View>
      <Text style={styles.cellText} numberOfLines={1}>{text}</Text>
    </View>
  );
}

export default function LeadCard({ lead, user, onPress, onLongPress }: {
  lead: ApiLeadRow;
  user: SessionUser;
  onPress: () => void;
  /** Long press starts select mode (bulk actions). */
  onLongPress?: () => void;
}) {
  // Website lib/followups.ts: "Due now" for its first 10 minutes, then overdue.
  const next = nextCallFor(lead.task_due_at ?? undefined);
  const due = next?.at ?? null;
  const overdue = !!next?.overdue;
  const dueNow = !!next?.due;
  const status = statusOf(lead.status_code);
  const agent = lead.assigned_agent_name || "Unassigned";

  return (
    <Pressable onPress={onPress} onLongPress={onLongPress} style={({ pressed }) => [styles.card, pressed && styles.pressed]}>
      <View style={styles.top}>
        <View style={styles.topText}>
          <Text style={styles.name} numberOfLines={2}>{lead.name}</Text>
          <Text style={styles.contact} numberOfLines={1}>
            {displayPhone(lead.phone, user)}
            {lead.email ? <Text style={styles.sep}> · </Text> : null}
            {lead.email ? displayEmail(lead.email, user) : ""}
          </Text>
        </View>
        <StatusChip label={status} />
      </View>

      <View style={styles.grid}>
        <Cell icon={<WebIcon name="agent" size={14} />} text={agent} />
        <Cell icon={<WebIcon name="properties" size={14} />} text={lead.property_name || "No property"} />
        <Cell icon={<WebIcon name="calendar" size={14} />} text={`Created ${shortDate(lead.created_at)}`} />
        {/* Campaign is Admin-only on the website. */}
        {isAdmin(user) && <Cell icon={<WebIcon name="campaigns" size={14} />} text={lead.campaign || "—"} />}
        {/* Website Source column: Admin and Manager (canSeeSource). */}
        {isAdminOrManager(user) && <Cell icon={<Tag size={13} color={colors.navIcon} />} text={lead.source || "—"} />}
      </View>

      {!!lead.notes && (
        <View style={styles.note}>
          <WebIcon name="notes" size={13} color={colors.textFaint} style={styles.noteIcon} />
          <Text style={styles.noteText} numberOfLines={3}>{lead.notes}</Text>
        </View>
      )}

      <View style={styles.foot}>
        <WebIcon name="calllog" size={14} color={overdue ? "#B91C1C" : dueNow ? "#B45309" : undefined} />
        <Text style={[styles.next, overdue && styles.overdue, dueNow && styles.dueNow]} numberOfLines={1}>
          {due
            ? `${overdue ? "Overdue · " : dueNow ? "Due now · " : "Next call · "}${shortDate(lead.task_due_at!)}, ${formatTaskClock(due).slice(0, 5)}`
            : "No call scheduled"}
        </Text>
        {/* MissedCountBadge: Admins and Managers only */}
        {isAdminOrManager(user) && !!lead.missed_task_count && <Text style={styles.missed}>Missed ×{lead.missed_task_count}</Text>}
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: { backgroundColor: colors.white, borderRadius: 16, borderWidth: 1, borderColor: "#EDEFF3", padding: 14, gap: 10 },
  pressed: { backgroundColor: "#F8FAFC" },
  top: { flexDirection: "row", alignItems: "flex-start", gap: 10 },
  topText: { flex: 1, minWidth: 0 },
  name: { fontSize: 15, fontWeight: "700", color: colors.text },
  contact: { fontSize: 13, color: "#475569", marginTop: 4 },
  sep: { color: "#CBD5E1" },
  grid: { flexDirection: "row", flexWrap: "wrap", rowGap: 8 },
  cell: { width: "50%", flexDirection: "row", alignItems: "center", gap: 7, paddingRight: 8 },
  cellIcon: { width: 15, alignItems: "center" },
  cellText: { flex: 1, fontSize: 12.5, color: colors.textSoft },
  note: { flexDirection: "row", gap: 8, backgroundColor: "#F8FAFC", borderRadius: 8, paddingHorizontal: 10, paddingVertical: 8 },
  noteIcon: { marginTop: 2 },
  noteText: { flex: 1, fontSize: 12.5, lineHeight: 18, color: colors.textMid },
  foot: { flexDirection: "row", alignItems: "center", gap: 6, paddingTop: 10, borderTopWidth: 1, borderTopColor: "#F1F5F9" },
  next: { flex: 1, fontSize: 12.5, fontWeight: "600", color: "#475569" },
  overdue: { color: "#B91C1C" },
  dueNow: { color: "#B45309" },
  missed: { fontSize: 11, fontWeight: "700", color: "#DC2626" }
});
