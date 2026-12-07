// Settings › Manage Users › Stuck Calls — Super Admin only. Phone version of
// the website's StuckCallsButton.tsx: lists everyone stuck on the
// call-feedback popup (no 10-minute cut-off here) and "Solve" force-closes one.
import React, { useEffect, useState } from "react";
import { ActivityIndicator, Alert, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { apiListStuckCallAttempts, ApiStuckCallAttempt } from "../api";
import { apiForceCompleteCallAttempt } from "../apiUsersAdmin";
import { Sheet } from "./LeadActionSheets";
import { colors } from "../theme";

const timeStuck = (createdAt: string) => {
  const minutes = Math.max(0, Math.round((Date.now() - new Date(createdAt).getTime()) / 60000));
  return minutes < 60 ? `${minutes}m` : `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
};

export default function StuckCallsSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [rows, setRows] = useState<ApiStuckCallAttempt[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [closingId, setClosingId] = useState<string | null>(null);
  const [note, setNote] = useState<{ text: string; ok: boolean } | null>(null);

  useEffect(() => {
    if (!open) return;
    setNote(null);
    setLoading(true);
    apiListStuckCallAttempts()
      .then(setRows)
      .catch(() => setRows([]))
      .finally(() => setLoading(false));
  }, [open]);

  const forceClose = (row: ApiStuckCallAttempt) => {
    Alert.alert(
      "Force-close this call?",
      `${row.caller_name} has been stuck on "${row.lead_name ?? "a lead"}" for ${timeStuck(row.created_at)}. This frees their app. The feedback stays pending on this lead, and they'll have to fill it before working on the lead again.`,
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Force Close", style: "destructive", onPress: async () => {
            setClosingId(row.id);
            try {
              await apiForceCompleteCallAttempt(row.id);
              setRows(prev => prev?.filter(r => r.id !== row.id) ?? null);
              setNote({ text: `Freed ${row.caller_name}. The feedback is now pending on "${row.lead_name ?? "the lead"}".`, ok: true });
            } catch (err) {
              setNote({ text: err instanceof Error ? err.message : "Could not force-close this call.", ok: false });
            } finally {
              setClosingId(null);
            }
          }
        }
      ]
    );
  };

  return (
    <Sheet open={open} title="Agents stuck on a call-feedback popup" onClose={onClose}>
      <ScrollView contentContainerStyle={styles.body}>
        {!!note && <Text style={[styles.note, !note.ok && styles.noteError]}>{note.text}</Text>}
        {loading ? (
          <View style={styles.row1}><ActivityIndicator size="small" /><Text style={styles.muted}>Checking...</Text></View>
        ) : !rows || rows.length === 0 ? (
          <Text style={styles.muted}>Nobody&apos;s stuck right now.</Text>
        ) : rows.map(row => (
          <View key={row.id} style={styles.item}>
            <View style={styles.itemText}>
              <Text style={styles.name} numberOfLines={1}>{row.caller_name} · {row.lead_name ?? "Unknown lead"}</Text>
              <Text style={styles.meta}>{row.channel === "WHATSAPP" ? "WhatsApp" : "Call"} · stuck for {timeStuck(row.created_at)}</Text>
            </View>
            <Pressable onPress={() => forceClose(row)} disabled={closingId === row.id} style={[styles.solve, closingId === row.id && styles.disabled]}>
              <Text style={styles.solveText}>{closingId === row.id ? "Closing..." : "Solve"}</Text>
            </Pressable>
          </View>
        ))}
      </ScrollView>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  body: { paddingHorizontal: 20, paddingBottom: 8, gap: 8 },
  row1: { flexDirection: "row", alignItems: "center", gap: 8 },
  muted: { fontSize: 13, color: colors.textSoft },
  note: { fontSize: 12.5, color: "#047857", backgroundColor: "#ECFDF5", borderRadius: 10, padding: 10 },
  noteError: { color: colors.error, backgroundColor: "#FEF2F2" },
  item: { flexDirection: "row", alignItems: "center", gap: 10, backgroundColor: colors.amberBg, borderWidth: 1, borderColor: "#FEF3C7", borderRadius: 12, paddingHorizontal: 12, paddingVertical: 8 },
  itemText: { flex: 1, minWidth: 0 },
  name: { fontSize: 12.5, fontWeight: "700", color: "#1E293B" },
  meta: { fontSize: 11.5, color: colors.textSoft },
  solve: { borderWidth: 1, borderColor: "#FCD34D", borderRadius: 8, paddingHorizontal: 12, height: 32, justifyContent: "center" },
  solveText: { fontSize: 12.5, fontWeight: "700", color: "#B45309" },
  disabled: { opacity: 0.6 }
});
