// The confirm sheets behind the bulk action bar — phone versions of the
// website's Assign/Reshuffle Leads, Set Property / Change Property and
// Delete Leads modals (data-calling/page.tsx and LeadDashboard.tsx). Each
// sheet only collects the choice; the caller runs the API calls.
import React from "react";
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { AlertTriangle } from "lucide-react-native";
import { Sheet } from "./LeadActionSheets";
import { colors } from "../theme";
import { useScrollToEndOnKeyboard } from "../useKeyboardHeight";

export function SheetButtons({ cancel = "Cancel", confirm, onCancel, onConfirm, ready, busy, danger }: {
  cancel?: string; confirm: string; onCancel: () => void; onConfirm: () => void; ready: boolean; busy: boolean; danger?: boolean;
}) {
  const on = ready && !busy;
  return (
    <View style={styles.row2}>
      <Pressable onPress={onCancel} disabled={busy} style={[styles.secondary, busy && styles.disabled]}>
        <Text style={styles.secondaryText}>{cancel}</Text>
      </Pressable>
      <Pressable onPress={onConfirm} disabled={!on} style={[styles.primary, danger && styles.danger, !on && styles.primaryOff]}>
        <Text style={[styles.primaryText, !on && styles.primaryTextOff]}>{confirm}</Text>
      </Pressable>
    </View>
  );
}

export function NoteField({ value, onChange, placeholder, hint }: { value: string; onChange: (v: string) => void; placeholder: string; hint: string }) {
  return (
    <View style={styles.field}>
      <Text style={styles.label}>Note <Text style={styles.star}>*</Text></Text>
      <TextInput
        value={value}
        onChangeText={onChange}
        multiline
        maxLength={2000}
        textAlignVertical="top"
        placeholder={placeholder}
        placeholderTextColor={colors.textFaint}
        style={styles.note}
      />
      <Text style={styles.hint}>{hint}</Text>
    </View>
  );
}

export function ErrorBox({ text }: { text: string }) {
  if (!text) return null;
  return (
    <View style={styles.errorBox}>
      <AlertTriangle size={14} color="#B91C1C" />
      <Text style={styles.errorText}>{text}</Text>
    </View>
  );
}

export function BulkSheet({ open, title, intro, onClose, children }: {
  open: boolean; title: string; intro?: string; onClose: () => void; children: React.ReactNode;
}) {
  // Typing the note: keep it and the buttons above the keyboard.
  const scrollRef = useScrollToEndOnKeyboard(open);
  return (
    <Sheet open={open} title={title} onClose={onClose}>
      {/* Scrolls when the pickers + note don't fit above the phone's nav bar. */}
      <ScrollView ref={scrollRef} style={styles.scroll} contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
        {!!intro && <Text style={styles.intro}>{intro}</Text>}
        {children}
      </ScrollView>
    </Sheet>
  );
}

/** Website delete modal text. `isAll` = "Delete All" (every lead currently shown). */
export function DeleteLeadsSheet({ open, count, isAll, dataCalling, busy, error, onCancel, onConfirm }: {
  open: boolean; count: number; isAll?: boolean; dataCalling: boolean; busy: boolean; error: string; onCancel: () => void; onConfirm: () => void;
}) {
  const text = count === 1
    ? "Permanently delete this lead? This cannot be undone."
    : isAll
      ? `Permanently delete all ${count} leads currently shown? This cannot be undone.`
      : `Permanently delete ${count} selected leads? This cannot be undone.`;
  return (
    <BulkSheet open={open} title={count === 1 ? "Delete Lead" : "Delete Leads"} onClose={busy ? () => {} : onCancel}>
      <Text style={styles.body14}>{text}</Text>
      {dataCalling && <Text style={styles.hint}>Qualified leads that are already in Leads are only removed from Data Calling — they stay in Leads.</Text>}
      {count > 1 && <Text style={styles.hint}>Leads with invoices cannot be deleted and will be skipped.</Text>}
      <ErrorBox text={error} />
      <SheetButtons confirm={busy ? "Deleting..." : "Delete"} onCancel={onCancel} onConfirm={onConfirm} ready busy={busy} danger />
    </BulkSheet>
  );
}

export const sheetStyles = StyleSheet.create({
  small: { fontSize: 11.5, color: colors.textFaint },
  italic: { fontSize: 11.5, color: colors.textFaint, fontStyle: "italic" }
});

const styles = StyleSheet.create({
  scroll: { flexGrow: 0, flexShrink: 1 },
  body: { paddingHorizontal: 20, gap: 14 },
  intro: { fontSize: 13, color: colors.textSoft },
  body14: { fontSize: 14, color: colors.textMid, lineHeight: 20 },
  field: { gap: 6 },
  label: { fontSize: 12.5, fontWeight: "600", color: colors.textMid },
  star: { color: "#EF4444" },
  note: { height: 96, borderWidth: 1, borderColor: colors.border, borderRadius: 11, paddingHorizontal: 12, paddingTop: 10, fontSize: 14, color: colors.text },
  hint: { fontSize: 11.5, color: colors.textFaint },
  errorBox: { flexDirection: "row", gap: 8, alignItems: "center", backgroundColor: "#FEF2F2", borderWidth: 1, borderColor: "#FEE2E2", borderRadius: 10, padding: 10 },
  errorText: { flex: 1, fontSize: 12, fontWeight: "700", color: "#B91C1C" },
  row2: { flexDirection: "row", gap: 10, marginTop: 4 },
  secondary: { flex: 1, height: 48, borderRadius: 12, borderWidth: 1, borderColor: colors.border, alignItems: "center", justifyContent: "center" },
  secondaryText: { fontSize: 14.5, fontWeight: "600", color: colors.text },
  primary: { flex: 1, height: 48, borderRadius: 12, backgroundColor: colors.primary, alignItems: "center", justifyContent: "center" },
  danger: { backgroundColor: colors.error },
  primaryText: { fontSize: 14.5, fontWeight: "600", color: colors.white },
  primaryOff: { backgroundColor: "#E5E7EB" },
  primaryTextOff: { color: "#9CA3AF" },
  disabled: { opacity: 0.6 }
});
