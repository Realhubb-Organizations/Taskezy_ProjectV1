// (No longer used by the Data Calling list, which is now the website's phone
// table — kept for CallGlyph, which the tables' Call action uses.)
// One Data Calling lead — the approved card: name + phone, the call result
// pill (tap to update it), NC count, agent and property, the note, the next
// call, and WhatsApp / Call. Same rules as the website's table row:
//   - phone masked for everyone but Admin (displayPhone)
//   - call status editable by the owner, their manager or an admin
//   - "Assigned To" changeable by admins and managers (their team's leads)
//   - note editable by the owner, their manager or an admin
//   - Delete for admins only
import React from "react";
import { Image, Pressable, StyleSheet, Text, View } from "react-native";
import Svg, { Path } from "react-native-svg";
import { ChevronDown, Trash2 } from "lucide-react-native";
import { callResultLabel, DcLead, formatFollowupDate, formatFollowupTime, ncLabel, nextCallFor } from "../dataCalling";
import { displayPhone, isAdminOrManager, SessionUser } from "../helpers";
import WebIcon from "./WebIcon";
import { colors } from "../theme";

const WHATSAPP = require("../../assets/icons/whatsapp.png");

// Call result pill colours (design mock CALLST).
const CALL_COLORS: Record<string, { fg: string; bg: string }> = {
  Connected: { fg: "#15803D", bg: "#DCFCE7" },
  "Call Back": { fg: "#1D4ED8", bg: "#E0E7FF" },
  RNR: { fg: "#B45309", bg: "#FEF3C7" },
  "Not Reachable": { fg: "#C2410C", bg: "#FFEDD5" },
  none: { fg: "#475569", bg: "#F1F5F9" }
};

/** The website's solid phone-receiver glyph (ContactIcons CallIcon). */
export function CallGlyph({ size = 16, color = colors.white }: { size?: number; color?: string }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 512 512">
      <Path fill={color} d="M164.9 24.6c-7.7-18.6-28-28.5-47.4-23.2l-88 24C12.1 30.2 0 46 0 64 0 311.4 200.6 512 448 512c18 0 33.8-12.1 38.6-29.5l24-88c5.3-19.4-4.6-39.7-23.2-47.4l-96-40c-16.3-6.8-35.2-2.1-46.3 11.6l-40.4 49.3C234.3 334.7 177.3 277.7 144 207.3L184.6 167c11.1-13.7 15.8-32.6 11.6-46.3l-40-96z" />
    </Svg>
  );
}

export default function DcLeadCard({
  lead, user, canEditStatus, canReassign, canEditNote, canEditProperty,
  onOpen, onCallStatus, onReassign, onNote, onProperty, onCall, onWhatsApp, onDelete, onLongPress
}: {
  lead: DcLead;
  user: SessionUser;
  canEditStatus: boolean;
  canReassign: boolean;
  canEditNote: boolean;
  canEditProperty: boolean;
  onOpen: () => void;
  onCallStatus: () => void;
  onReassign: () => void;
  onNote: () => void;
  onProperty: () => void;
  onCall: () => void;
  onWhatsApp: () => void;
  onDelete?: () => void; // Admin only
  /** Long press starts select mode (bulk actions). */
  onLongPress?: () => void;
}) {
  const c = CALL_COLORS[lead.callStatus ?? "none"];
  const statusText = lead.callStatus ? callResultLabel(lead) : "Not called yet";
  const nc = ncLabel(lead);
  const next = nextCallFor(lead.taskDueAt);
  const nextColor = next?.overdue ? "#B91C1C" : next?.due ? "#B45309" : "#475569";
  const nextText = !next ? "Next call · —"
    : `${next.overdue ? "Overdue · " : next.due ? "Due now · " : "Next call · "}${formatFollowupDate(next.at)}, ${formatFollowupTime(next.at)}`;

  return (
    <Pressable onPress={onOpen} onLongPress={onLongPress} style={({ pressed }) => [styles.card, pressed && styles.pressed]}>
      <View style={styles.top}>
        <View style={styles.topText}>
          <Text style={styles.name} numberOfLines={2}>{lead.name}</Text>
          {/* Plain text: tapping the name / phone opens the lead; only the Call button dials. */}
          {!!lead.phone && <Text style={styles.phone}>{displayPhone(lead.phone, user)}</Text>}
        </View>
        <View style={styles.pills}>
          {!!nc && <View style={styles.nc}><Text style={styles.ncText}>{nc}</Text></View>}
          <Pressable
            onPress={canEditStatus ? onCallStatus : undefined}
            disabled={!canEditStatus}
            style={[styles.pill, { backgroundColor: c.bg }]}
            accessibilityLabel={canEditStatus ? `Call status ${statusText}, change` : `Call status ${statusText}`}
          >
            <Text style={[styles.pillText, { color: c.fg }]} numberOfLines={1}>{statusText}</Text>
            {canEditStatus && <ChevronDown size={12} color={c.fg} strokeWidth={2.6} />}
          </Pressable>
        </View>
      </View>

      <View style={styles.grid}>
        <Pressable style={styles.cell} onPress={canReassign ? onReassign : undefined} disabled={!canReassign}>
          <View style={styles.cellIcon}><WebIcon name="agent" size={14} /></View>
          <Text style={styles.cellText} numberOfLines={1}>{lead.assignedAgent || "—"}</Text>
          {canReassign && <ChevronDown size={12} color={colors.textFaint} />}
        </Pressable>
        <Pressable style={styles.cell} onPress={canEditProperty ? onProperty : undefined} disabled={!canEditProperty}>
          <View style={styles.cellIcon}><WebIcon name="properties" size={14} /></View>
          <Text style={styles.cellText} numberOfLines={1}>{lead.property || "No property"}</Text>
          {canEditProperty && <ChevronDown size={12} color={colors.textFaint} />}
        </Pressable>
      </View>

      {(!!lead.notes || canEditNote) && (
        <Pressable onPress={canEditNote ? onNote : undefined} disabled={!canEditNote} style={styles.note}>
          <WebIcon name="notes" size={13} color={colors.textFaint} style={styles.noteIcon} />
          <Text style={[styles.noteText, !lead.notes && styles.noteEmpty]} numberOfLines={3}>{lead.notes || "Add note"}</Text>
        </Pressable>
      )}

      <View style={styles.foot}>
        <View style={styles.nextWrap}>
          <WebIcon name="calendar" size={14} color={next?.overdue ? "#B91C1C" : undefined} />
          <View style={styles.nextText}>
            <Text style={[styles.next, { color: nextColor }]} numberOfLines={1}>{nextText}</Text>
            {/* MissedCountBadge: Admins and Managers only */}
            {isAdminOrManager(user) && !!lead.missedTaskCount && <Text style={styles.missed}>Missed ×{lead.missedTaskCount}</Text>}
          </View>
        </View>
        {onDelete && (
          <Pressable onPress={onDelete} style={styles.iconBtn} accessibilityLabel="Delete">
            <Trash2 size={16} color="#DC2626" />
          </Pressable>
        )}
        <Pressable onPress={onWhatsApp} style={styles.iconBtn} accessibilityLabel="WhatsApp">
          <Image source={WHATSAPP} style={styles.wa} resizeMode="contain" />
        </Pressable>
        <Pressable onPress={onCall} style={[styles.iconBtn, styles.callBtn]} accessibilityLabel="Call">
          <CallGlyph size={15} />
        </Pressable>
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
  phone: { fontSize: 13, color: "#475569", marginTop: 4 },
  pills: { flexDirection: "row", alignItems: "center", gap: 6, flexShrink: 1, maxWidth: "62%" },
  nc: { height: 22, paddingHorizontal: 8, borderRadius: 11, backgroundColor: "#FEF3C7", justifyContent: "center" },
  ncText: { fontSize: 11, fontWeight: "700", color: "#B45309" },
  pill: { height: 28, paddingHorizontal: 10, borderRadius: 14, flexDirection: "row", alignItems: "center", gap: 4, flexShrink: 1 },
  pillText: { fontSize: 12, fontWeight: "700", flexShrink: 1 },
  grid: { flexDirection: "row" },
  cell: { width: "50%", flexDirection: "row", alignItems: "center", gap: 7, paddingRight: 8, minHeight: 24 },
  cellIcon: { width: 15, alignItems: "center" },
  cellText: { flexShrink: 1, fontSize: 12.5, color: colors.textSoft },
  note: { flexDirection: "row", gap: 8, backgroundColor: "#F8FAFC", borderRadius: 8, paddingHorizontal: 10, paddingVertical: 8 },
  noteIcon: { marginTop: 2 },
  noteText: { flex: 1, fontSize: 12.5, lineHeight: 18, color: colors.textMid },
  noteEmpty: { color: colors.textFaint },
  foot: { flexDirection: "row", alignItems: "center", gap: 8, paddingTop: 10, borderTopWidth: 1, borderTopColor: "#F1F5F9" },
  nextWrap: { flex: 1, flexDirection: "row", alignItems: "center", gap: 6, minWidth: 0 },
  nextText: { flex: 1, minWidth: 0 },
  next: { fontSize: 12.5 },
  missed: { fontSize: 10.5, fontWeight: "700", color: "#DC2626", marginTop: 1 },
  iconBtn: { width: 38, height: 38, borderRadius: 10, borderWidth: 1, borderColor: colors.border, alignItems: "center", justifyContent: "center" },
  callBtn: { backgroundColor: colors.primary, borderColor: colors.primary },
  wa: { width: 18, height: 18 }
});
