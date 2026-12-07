// Small pieces shared by the website-style drill-down tables (dashboard tile
// lists, report details, campaign leads, missed tasks): the card heading with
// "Close ✕", the "← Back to …" button above the card, the Lead Name cell
// (navy name, grey monospace phone, Missed ×N) and the row "•••" menu's
// WhatsApp / Call actions.
import React from "react";
import { Image, Pressable, StyleSheet, Text, View } from "react-native";
import { ArrowLeft } from "lucide-react-native";
import type { RowAction } from "./RowActionsMenu";
import { CallGlyph } from "./DcLeadCard";
import { CopyIcon } from "./WebTable";
import { colors } from "../theme";

const WHATSAPP = require("../../assets/icons/whatsapp.png");

/** Card heading: title (and a line under it) with "Close ✕" on the right; `right` replaces / adds icons. */
export function CardHead({ title, desc, onClose, right }: { title: string; desc?: string; onClose?: () => void; right?: React.ReactNode }) {
  return (
    <View style={styles.head}>
      <View style={styles.headText}>
        <Text style={styles.title}>{title}</Text>
        {!!desc && <Text style={styles.desc}>{desc}</Text>}
      </View>
      {right}
      {!!onClose && (
        <Pressable onPress={onClose} hitSlop={10} accessibilityLabel="Close">
          <Text style={styles.close}>Close ✕</Text>
        </Pressable>
      )}
    </View>
  );
}

/** Website ui-btn-secondary "← Back to …" above the card. */
export function BackButton({ label, onPress }: { label: string; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} style={({ pressed }) => [styles.backBtn, pressed && styles.backPressed]} accessibilityRole="button">
      <ArrowLeft size={16} color={colors.text} />
      <Text style={styles.backText}>{label}</Text>
    </Pressable>
  );
}

/** Lead Name cell: navy name (opens the lead), grey monospace phone, optional copy icon and Missed ×N. */
export function LeadNameCell({ name, phone, onOpen, missed, copyValue }: {
  name: string;
  /** Already masked for this person. */
  phone?: string | null;
  onOpen?: () => void;
  missed?: number;
  /** Admin only: the full phone to copy. */
  copyValue?: string;
}) {
  return (
    <View>
      {onOpen ? (
        <Pressable onPress={onOpen} hitSlop={4}>
          <Text style={styles.name} numberOfLines={2}>{name || "—"}</Text>
        </Pressable>
      ) : <Text style={[styles.name, styles.nameStatic]} numberOfLines={2}>{name || "—"}</Text>}
      {!!phone && (
        <View style={styles.phoneRow}>
          <Text style={styles.phone} numberOfLines={1}>{phone}</Text>
          {!!copyValue && <CopyIcon value={copyValue} label="Copy phone" />}
        </View>
      )}
      {!!missed && <Text style={styles.missed}>Missed ×{missed}</Text>}
    </View>
  );
}

/** WhatsApp + Call for a row's "•••" menu. */
export function callActions(onWhatsApp: () => void, onCall: () => void): RowAction[] {
  return [
    { label: "WhatsApp", icon: <Image source={WHATSAPP} style={styles.menuIcon} resizeMode="contain" />, onPress: onWhatsApp },
    { label: "Call", icon: <CallGlyph size={15} color="#475569" />, onPress: onCall }
  ];
}

export const tableStyles = StyleSheet.create({
  empty: { textAlign: "center", color: colors.textFaint, fontStyle: "italic", fontSize: 12.5 },
  message: { fontSize: 12.5, color: colors.navy, fontWeight: "600" }
});

const styles = StyleSheet.create({
  head: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12, paddingHorizontal: 16, paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: "#F1F5F9" },
  headText: { flex: 1, minWidth: 0 },
  title: { fontSize: 15, fontWeight: "700", color: colors.text },
  desc: { fontSize: 12, color: colors.textSoft, marginTop: 2 },
  close: { fontSize: 11, fontWeight: "700", color: "#94A3B8" },
  backBtn: { alignSelf: "flex-start", flexDirection: "row", alignItems: "center", gap: 8, height: 38, paddingHorizontal: 14, borderRadius: 8, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.white },
  backPressed: { backgroundColor: "#F8FAFC" },
  backText: { fontSize: 13, fontWeight: "600", color: colors.text },
  name: { fontSize: 13.5, fontWeight: "700", color: colors.navy, lineHeight: 18 },
  nameStatic: { color: colors.text },
  phoneRow: { flexDirection: "row", alignItems: "center", gap: 6, marginTop: 2 },
  phone: { fontSize: 12, color: colors.textSoft, fontFamily: "monospace", flexShrink: 1 },
  missed: { fontSize: 10.5, fontWeight: "600", color: "#DC2626", marginTop: 2 },
  menuIcon: { width: 16, height: 16 }
});
