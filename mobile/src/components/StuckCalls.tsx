// Admin / Manager: agents stuck on the call-feedback popup for 10+ minutes
// (StuckCallsPanel.tsx). Shows nothing on a normal day. Force Close frees the
// agent's app, with the same confirm and API as the website.
import React, { useEffect, useState } from "react";
import { Alert, Pressable, StyleSheet, Text, View } from "react-native";
import { apiListStuckCallAttempts, ApiStuckCallAttempt } from "../api";
import { apiForceCompleteCallAttempt } from "../apiUsersAdmin";
import { colors } from "../theme";

const SHOW_AFTER_MINUTES = 10;
const REFRESH_MS = 60_000;
const minutesOpen = (createdAt: string) => Math.max(0, Math.round((Date.now() - new Date(createdAt).getTime()) / 60000));
const timeStuck = (createdAt: string) => {
  const m = minutesOpen(createdAt);
  return m < 60 ? `${m}m` : `${Math.floor(m / 60)}h ${m % 60}m`;
};

export default function StuckCalls({ refreshKey }: { refreshKey: number }) {
  const [rows, setRows] = useState<ApiStuckCallAttempt[]>([]);
  const [closingId, setClosingId] = useState<string | null>(null);
  // The website's toast after a Force Close.
  const [note, setNote] = useState<{ text: string; ok: boolean } | null>(null);

  useEffect(() => {
    const load = () => apiListStuckCallAttempts()
      .then(all => setRows(all.filter(r => minutesOpen(r.created_at) >= SHOW_AFTER_MINUTES)))
      .catch(() => {});
    load();
    const timer = setInterval(load, REFRESH_MS);
    return () => clearInterval(timer);
  }, [refreshKey]);

  useEffect(() => {
    if (!note) return;
    const t = setTimeout(() => setNote(null), 4000);
    return () => clearTimeout(t);
  }, [note]);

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
              setRows(prev => prev.filter(r => r.id !== row.id));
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

  if (rows.length === 0 && !note) return null;
  if (rows.length === 0) return <Text style={[styles.note, !note!.ok && styles.noteError]}>{note!.text}</Text>;

  return (
    <View style={styles.card}>
      <Text style={styles.title}>⚠ {rows.length} agent{rows.length === 1 ? "" : "s"} stuck on a call-feedback popup</Text>
      {!!note && <Text style={[styles.note, !note.ok && styles.noteError]}>{note.text}</Text>}
      {rows.map(r => (
        <View key={r.id} style={styles.row}>
          <View style={styles.rowText}>
            <Text style={styles.name} numberOfLines={1}>{r.caller_name} · {r.lead_name ?? "Unknown lead"}</Text>
            <Text style={styles.meta}>{r.channel === "WHATSAPP" ? "WhatsApp" : "Call"} · stuck for {timeStuck(r.created_at)}</Text>
          </View>
          <Pressable
            onPress={() => forceClose(r)}
            disabled={closingId === r.id}
            style={({ pressed }) => [styles.btn, (pressed || closingId === r.id) && styles.faded]}
            hitSlop={4}
          >
            <Text style={styles.btnText}>{closingId === r.id ? "Closing..." : "Force Close"}</Text>
          </Pressable>
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { backgroundColor: colors.amberBg, borderWidth: 1, borderColor: colors.amberBorder, borderRadius: 16, padding: 14, gap: 8 },
  title: { fontSize: 14, fontWeight: "700", color: colors.amberText },
  row: { flexDirection: "row", alignItems: "center", gap: 10, backgroundColor: colors.white, borderRadius: 12, borderWidth: 1, borderColor: "#FEF3C7", paddingHorizontal: 12, paddingVertical: 8 },
  rowText: { flex: 1, minWidth: 0 },
  name: { fontSize: 12, fontWeight: "700", color: "#1E293B" },
  meta: { fontSize: 11, color: colors.textSoft },
  // Website: amber outline button, text-xs bold.
  btn: { borderWidth: 1, borderColor: "#FCD34D", borderRadius: 8, paddingHorizontal: 12, paddingVertical: 6 },
  btnText: { fontSize: 12, fontWeight: "700", color: "#B45309" },
  faded: { opacity: 0.6 },
  note: { fontSize: 12.5, fontWeight: "600", color: "#047857", backgroundColor: "#ECFDF5", borderRadius: 8, paddingHorizontal: 10, paddingVertical: 8 },
  noteError: { color: "#B91C1C", backgroundColor: "#FEF2F2" }
});
