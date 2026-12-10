// Leads → Download for Managers (website LeadDashboard's "Download Leads"
// popup): a reason is required, then the server sends the CSV (every lead
// matching the list's filters) and emails Tech and Sanjeev. The file goes to
// the share sheet like every other download in the app.
import React, { useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { apiExportLeads, LeadListFilters } from "../api";
import { shareTextFile, isShareCancel } from "../download";
import { toYMD } from "../helpers";
import { colors } from "../theme";
import CenterDialog, { dialogStyles } from "./CenterDialog";

const REASON_MIN = 5;

export default function LeadExportDialog({ open, count, filters, onClose }: {
  open: boolean;
  /** Leads matching the filters (the list's total), shown in the dialog. */
  count: number;
  filters: LeadListFilters;
  onClose: () => void;
}) {
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  // Each time it opens, start empty.
  const [wasOpen, setWasOpen] = useState(false);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) { setReason(""); setError(""); }
  }

  const close = () => { if (!busy) onClose(); };
  const ready = reason.trim().length >= REASON_MIN;

  const download = async () => {
    if (!ready || busy) return;
    setBusy(true);
    setError("");
    try {
      const csv = await apiExportLeads(filters, reason.trim());
      onClose();
      await shareTextFile(`leads-export-${toYMD(new Date())}.csv`, csv);
    } catch (err) {
      if (!isShareCancel(err)) setError(err instanceof Error ? err.message : "Couldn't export the leads. Please try again.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <CenterDialog
      open={open}
      title="Download Leads"
      onClose={close}
      footer={
        <View style={dialogStyles.footer}>
          <Pressable onPress={close} disabled={busy} style={[dialogStyles.btnGhost, busy && dialogStyles.disabled]}>
            <Text style={dialogStyles.btnGhostText}>Cancel</Text>
          </Pressable>
          <Pressable onPress={download} disabled={!ready || busy} style={[dialogStyles.btnPrimary, (!ready || busy) && dialogStyles.disabled]}>
            {busy ? <ActivityIndicator size="small" color={colors.white} /> : <Text style={dialogStyles.btnPrimaryText}>Download</Text>}
          </Pressable>
        </View>
      }
    >
      <View style={styles.body}>
        <Text style={styles.info}>
          {count.toLocaleString("en-IN")} lead{count === 1 ? "" : "s"} matching the current filters will be downloaded as a CSV file.
        </Text>
        <Text style={styles.label}>Reason for export <Text style={styles.required}>*</Text></Text>
        <TextInput
          value={reason}
          onChangeText={v => { setReason(v); if (error) setError(""); }}
          multiline
          maxLength={500}
          textAlignVertical="top"
          placeholder="Why do you need these leads?"
          placeholderTextColor={colors.textFaint}
          editable={!busy}
          style={styles.textarea}
        />
        {!!error && <Text style={styles.error}>{error}</Text>}
      </View>
    </CenterDialog>
  );
}

const styles = StyleSheet.create({
  body: { paddingHorizontal: 16, paddingVertical: 12, gap: 8 },
  info: { fontSize: 13.5, color: colors.textMid, lineHeight: 19 },
  label: { fontSize: 12.5, fontWeight: "700", color: colors.textMid, marginTop: 4 },
  required: { color: colors.error },
  textarea: { minHeight: 90, borderWidth: 1, borderColor: colors.border, borderRadius: 11, padding: 12, fontSize: 14, color: colors.text },
  error: { fontSize: 12.5, fontWeight: "600", color: colors.error }
});
