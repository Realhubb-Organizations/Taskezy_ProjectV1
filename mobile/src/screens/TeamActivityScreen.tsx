// Phone version of the website's Team Activity page
// (frontend/src/app/(app)/dashboard/team-activity/page.tsx): who has the app
// open right now, in Active / Idle / Offline sections, refreshed every 15 s.
import React, { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, ScrollView, StyleSheet, Text, View } from "react-native";
import { apiGetPresence, ApiPresenceRow } from "../apiOrg";
import Pager, { usePagination } from "../components/Pager";
import LoadError from "../components/LoadError";
import { colors } from "../theme";

const POLL_INTERVAL_MS = 15_000;

function timeAgo(ms: number | null): string {
  if (ms === null) return "never";
  const diffMin = Math.round((Date.now() - ms) / 60_000);
  if (diffMin < 1) return "just now";
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.round(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  return `${Math.round(diffHr / 24)}d ago`;
}

const SECTIONS: { status: ApiPresenceRow["status"]; label: string }[] = [
  { status: "active", label: "Active" },
  { status: "idle", label: "Idle" },
  { status: "offline", label: "Offline" }
];

// Website PresenceDot colours (emerald-500 / amber-400 / rose-400).
const DOT: Record<ApiPresenceRow["status"], string> = { active: "#10B981", idle: "#FBBF24", offline: "#FB7185" };

export default function TeamActivityScreen() {
  const [rows, setRows] = useState<ApiPresenceRow[] | null>(null);
  const [error, setError] = useState("");

  const fetchPresence = useCallback(() => {
    return apiGetPresence()
      .then(data => { setRows(data); setError(""); })
      // Website keeps showing the last known state; only the first load can fail visibly.
      .catch(err => setError(err instanceof Error ? err.message : ""));
  }, []);

  useEffect(() => {
    let cancelled = false;
    const run = () => { if (!cancelled) fetchPresence(); };
    run();
    const interval = setInterval(run, POLL_INTERVAL_MS);
    return () => { cancelled = true; clearInterval(interval); };
  }, [fetchPresence]);

  return (
    <ScrollView style={styles.flex} contentContainerStyle={styles.content}>
      <View style={styles.card}>
        <Text style={styles.title}>Team Activity</Text>
        <Text style={styles.sub}>Who has the app open right now — updates every 15 seconds.</Text>
      </View>

      {rows === null ? (
        error ? (
          <View style={styles.card}><LoadError message={error} onRetry={() => { setError(""); fetchPresence(); }} /></View>
        ) : (
          <View style={styles.card}><ActivityIndicator color={colors.textFaint} /></View>
        )
      ) : (
        SECTIONS.map(({ status, label }) => (
          <Section key={status} status={status} label={label} people={rows.filter(r => r.status === status)} />
        ))
      )}
    </ScrollView>
  );
}

function Section({ status, label, people }: { status: ApiPresenceRow["status"]; label: string; people: ApiPresenceRow[] }) {
  const pg = usePagination(people);
  return (
    <View style={styles.card}>
      <Text style={styles.sectionTitle}>{label}</Text>
      {people.length === 0 ? (
        <Text style={styles.nobody}>Nobody here.</Text>
      ) : (
        <>
          {pg.pageRows.map((p, i) => (
            <View key={p.userId} style={[styles.row, i > 0 && styles.rowDivider]}>
              <View style={styles.who}>
                <View style={[styles.dot, { backgroundColor: DOT[p.status] }]} />
                <Text style={styles.name} numberOfLines={1}>{p.name}</Text>
                <Text style={styles.role}>{p.role}</Text>
              </View>
              <Text style={styles.when}>{status === "active" ? "active now" : `last active ${timeAgo(p.lastActiveAt)}`}</Text>
            </View>
          ))}
          <Pager {...pg.pagerProps} rowLabel="User" />
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, backgroundColor: colors.page },
  content: { padding: 16, paddingBottom: 32, gap: 12 },
  card: { backgroundColor: colors.white, borderWidth: 1, borderColor: "#EDEFF3", borderRadius: 16, padding: 14, gap: 6 },
  title: { fontSize: 16, fontWeight: "700", color: colors.text },
  sub: { fontSize: 12.5, color: colors.textSoft },
  sectionTitle: { fontSize: 14, fontWeight: "700", color: colors.textMid, marginBottom: 4 },
  nobody: { fontSize: 12.5, color: colors.textFaint },
  row: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8, paddingVertical: 8 },
  rowDivider: { borderTopWidth: 1, borderTopColor: "#F1F5F9" },
  who: { flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center", gap: 8 },
  dot: { width: 10, height: 10, borderRadius: 5 },
  name: { flexShrink: 1, fontSize: 13.5, fontWeight: "600", color: colors.text },
  role: { fontSize: 10.5, fontWeight: "700", color: colors.textFaint, textTransform: "uppercase" },
  when: { fontSize: 12, color: colors.textFaint }
});
