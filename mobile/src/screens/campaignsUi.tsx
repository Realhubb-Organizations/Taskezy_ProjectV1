// Small pieces shared by the Campaigns screen and its Analytics tab.
import React from "react";
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { Search, X } from "lucide-react-native";
import CenterDialog, { dialogStyles } from "../components/CenterDialog";
import type { CampaignStatus } from "../apiCampaigns";
import { colors } from "../theme";

/** Status badge colours from the website's getStatusBadge (emerald / amber / rose). */
const BADGE: Record<CampaignStatus, { text: string; bg: string; border: string }> = {
  Active: { text: "#047857", bg: "#D1FAE5", border: "#6EE7B7" },
  Pause: { text: "#B45309", bg: "#FEF3C7", border: "#FCD34D" },
  Stopped: { text: "#BE123C", bg: "#FFE4E6", border: "#FDA4AF" }
};

export function StatusBadge({ status }: { status: CampaignStatus }) {
  const s = BADGE[status];
  return (
    <View style={[ui.badge, { backgroundColor: s.bg, borderColor: s.border }]}>
      <Text style={[ui.badgeText, { color: s.text }]}>{status}</Text>
    </View>
  );
}

export function Mini({ label, value, color, faint, wide }: { label: string; value: React.ReactNode; color?: string; faint?: boolean; wide?: boolean }) {
  return (
    <View style={[ui.mini, wide && ui.miniWide]}>
      <Text style={ui.miniLabel} numberOfLines={1}>{label}</Text>
      {typeof value === "string" || typeof value === "number" ? (
        <Text style={[ui.miniValue, color ? { color } : null, faint && ui.faint]} numberOfLines={wide ? 2 : 1}>{value}</Text>
      ) : value}
    </View>
  );
}

export function SearchBox({ value, onChange, placeholder }: { value: string; onChange: (v: string) => void; placeholder: string }) {
  return (
    <View style={ui.search}>
      <Search size={16} color={colors.textSoft} />
      <TextInput
        value={value}
        onChangeText={onChange}
        placeholder={placeholder}
        placeholderTextColor={colors.textFaint}
        style={ui.searchInput}
        returnKeyType="search"
      />
      {!!value && <Pressable onPress={() => onChange("")} hitSlop={8}><X size={15} color={colors.textFaint} /></Pressable>}
    </View>
  );
}

/** Small pill choice (the website's SearchableSelect "pill" variant). */
export function PillChoice<T extends string>({ options, value, onChange }: { options: { value: T; label: string }[]; value: T; onChange: (v: T) => void }) {
  return (
    <View style={ui.pills}>
      {options.map(o => {
        const on = o.value === value;
        return (
          <Pressable key={o.value} onPress={() => onChange(o.value)} style={[ui.pill, on && ui.pillOn]}>
            <Text style={[ui.pillText, on && ui.pillTextOn]}>{o.label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

/** The website's Filter → "Settings" drawer: column chips + Select All. */
export function ColumnsSheet<K extends string>({ open, onClose, columns, visible, onToggle, onToggleAll }: {
  open: boolean;
  onClose: () => void;
  columns: { key: K; label: string }[];
  visible: Record<K, boolean>;
  onToggle: (k: K) => void;
  onToggleAll: () => void;
}) {
  return (
    // Centred pop-up so Done stays clear of the phone's nav bar.
    <CenterDialog
      open={open}
      title="Settings"
      onClose={onClose}
      footer={
        <View style={dialogStyles.footer}>
          <Pressable onPress={onClose} style={dialogStyles.btnPrimary}><Text style={dialogStyles.btnPrimaryText}>Done</Text></Pressable>
        </View>
      }
    >
      <ScrollView style={ui.sheetScroll} contentContainerStyle={ui.sheetBody}>
        <View style={ui.colsTop}>
          <Text style={ui.colsLabel}>Columns</Text>
          <Pressable onPress={onToggleAll} hitSlop={8}><Text style={ui.selectAll}>Select All</Text></Pressable>
        </View>
        <View style={ui.chips}>
          {columns.map(c => {
            const on = visible[c.key];
            return (
              <Pressable key={c.key} onPress={() => onToggle(c.key)} style={[ui.chip, on && ui.chipOn]}>
                <Text style={[ui.chipText, on && ui.chipTextOn]} numberOfLines={1}>{c.label}</Text>
              </Pressable>
            );
          })}
        </View>
      </ScrollView>
    </CenterDialog>
  );
}

export const ui = StyleSheet.create({
  card: { backgroundColor: colors.white, borderRadius: 16, borderWidth: 1, borderColor: "#EDEFF3", padding: 14, gap: 12 },
  cardHead: { flexDirection: "row", alignItems: "flex-start", justifyContent: "space-between", gap: 10 },
  cardTitle: { fontSize: 15, fontWeight: "700", color: colors.text },
  name: { fontSize: 14.5, fontWeight: "700", color: colors.text, lineHeight: 20, flexShrink: 1 },
  badge: { height: 24, paddingHorizontal: 10, borderRadius: 12, borderWidth: 1, alignItems: "center", justifyContent: "center", flexShrink: 0 },
  badgeText: { fontSize: 11.5, fontWeight: "700" },
  grid: { flexDirection: "row", flexWrap: "wrap", rowGap: 10 },
  mini: { width: "33.333%", paddingRight: 8, gap: 2 },
  miniWide: { width: "100%" },
  miniLabel: { fontSize: 11, color: colors.textSoft },
  miniValue: { fontSize: 14.5, fontWeight: "700", color: colors.text },
  faint: { color: "#CBD5E1" },
  search: { flex: 1, height: 42, borderRadius: 12, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.white, flexDirection: "row", alignItems: "center", paddingHorizontal: 12, gap: 8 },
  searchInput: { flex: 1, fontSize: 13.5, color: colors.text, paddingVertical: 0 },
  pills: { flexDirection: "row", backgroundColor: "#F1F3F6", borderRadius: 9, padding: 2 },
  pill: { height: 28, paddingHorizontal: 10, borderRadius: 7, alignItems: "center", justifyContent: "center" },
  pillOn: { backgroundColor: colors.white, elevation: 1 },
  pillText: { fontSize: 12, fontWeight: "600", color: colors.textSoft },
  pillTextOn: { color: colors.navy, fontWeight: "700" },
  iconBtn: { width: 34, height: 34, borderRadius: 9, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.white, alignItems: "center", justifyContent: "center" },
  link: { fontSize: 14.5, fontWeight: "700", color: colors.navy, textDecorationLine: "underline" },
  muted: { fontSize: 12.5, color: colors.textFaint, fontStyle: "italic", textAlign: "center", paddingVertical: 8 },
  more: { height: 40, borderRadius: 10, borderWidth: 1, borderColor: colors.border, alignItems: "center", justifyContent: "center" },
  moreText: { fontSize: 13, fontWeight: "600", color: colors.navy },
  sheetScroll: { flexGrow: 0 },
  sheetBody: { paddingHorizontal: 18, gap: 14, paddingTop: 14, paddingBottom: 14 },
  colsTop: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  colsLabel: { fontSize: 13, fontWeight: "700", color: colors.textMid },
  selectAll: { fontSize: 13, fontWeight: "600", color: colors.link },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  chip: { height: 36, paddingHorizontal: 14, borderRadius: 18, borderWidth: 1, borderColor: colors.border, justifyContent: "center" },
  chipOn: { borderColor: colors.navy, backgroundColor: colors.tint },
  chipText: { fontSize: 13, color: colors.textMid, fontWeight: "500" },
  chipTextOn: { color: colors.navy, fontWeight: "700" },
  done: { marginHorizontal: 20, height: 48, borderRadius: 12, backgroundColor: colors.primary, alignItems: "center", justifyContent: "center" },
  doneText: { color: colors.white, fontSize: 15, fontWeight: "600" }
});
