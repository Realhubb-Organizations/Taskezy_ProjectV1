// "Add note" / "Edit note" — the website's Notes cell (components/crm/LeadNoteCell.tsx).
// Only the lead's owner, their manager or an admin get here.
import React, { useEffect, useState } from "react";
import { Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { apiGetLead, apiUpdateLeadNote, isLeadChangedError } from "../api";
import { Sheet } from "./LeadActionSheets";
import { colors } from "../theme";

export default function LeadNoteSheet({ lead, onClose, onSaved }: {
  lead: { id: string; name: string; notes?: string } | null; // null = closed
  onClose: () => void;
  onSaved: (message: string) => void;
}) {
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  // Someone else changed the note after this sheet opened: their note (shown
  // above the typed one, which is kept), and what the next save replaces.
  const [theirs, setTheirs] = useState<string | null>(null);
  useEffect(() => { if (lead) { setNote(lead.notes ?? ""); setError(""); setTheirs(null); } }, [lead]);
  if (!lead) return null;
  const seenNote = theirs ?? lead.notes ?? "";

  const save = async () => {
    const v = note.trim();
    if (!v) return setError("Please write a note.");
    if (v.length > 2000) return setError("Notes are limited to 2,000 characters.");
    if (v === seenNote) return onClose();
    setSaving(true);
    setError("");
    try {
      await apiUpdateLeadNote(lead.id, v, seenNote);
      onSaved("Note saved.");
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save the note. Please try again.");
      if (isLeadChangedError(err)) {
        const fresh = await apiGetLead(lead.id).catch(() => null);
        if (fresh) setTheirs(fresh.notes ?? "");
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <Sheet open title={theirs !== null ? "Someone else changed this note" : lead.notes ? "Edit note" : "Add note"} subtitle={lead.name} onClose={() => !saving && onClose()}>
      <View style={styles.body}>
        {theirs !== null && (
          <>
            <Text style={styles.label}>Their note</Text>
            <Text style={styles.theirs}>{theirs || "(empty)"}</Text>
          </>
        )}
        <Text style={styles.label}>{theirs !== null ? "Your note" : "Note"}</Text>
        <TextInput
          value={note}
          onChangeText={v => { setNote(v); setError(""); }}
          multiline
          maxLength={2000}
          textAlignVertical="top"
          placeholder="e.g. Wants a 3BHK under 1.5 Cr, call after 6 pm"
          placeholderTextColor={colors.textFaint}
          style={styles.textarea}
        />
        {!!error && <Text style={styles.error}>{error}</Text>}
        <View style={styles.row2}>
          <Pressable onPress={onClose} disabled={saving} style={styles.secondary}><Text style={styles.secondaryText}>{theirs !== null ? "Not now" : "Cancel"}</Text></Pressable>
          <Pressable onPress={save} disabled={saving} style={[styles.primary, saving && styles.disabled]}><Text style={styles.primaryText}>{saving ? "Saving..." : theirs !== null ? "Save mine anyway" : "Save note"}</Text></Pressable>
        </View>
      </View>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  body: { paddingHorizontal: 20, gap: 10 },
  label: { fontSize: 12.5, fontWeight: "600", color: colors.textMid },
  theirs: { borderWidth: 1, borderColor: colors.border, borderRadius: 11, padding: 12, fontSize: 14, color: colors.textMid },
  textarea: { minHeight: 110, borderWidth: 1, borderColor: colors.border, borderRadius: 11, padding: 12, fontSize: 14, color: colors.text },
  error: { fontSize: 13, color: colors.error },
  row2: { flexDirection: "row", gap: 10, marginTop: 4 },
  secondary: { flex: 1, height: 48, borderRadius: 12, borderWidth: 1, borderColor: colors.border, alignItems: "center", justifyContent: "center" },
  secondaryText: { fontSize: 14.5, fontWeight: "600", color: colors.text },
  primary: { flex: 1, height: 48, borderRadius: 12, backgroundColor: colors.primary, alignItems: "center", justifyContent: "center" },
  primaryText: { fontSize: 14.5, fontWeight: "600", color: colors.white },
  disabled: { opacity: 0.6 }
});
