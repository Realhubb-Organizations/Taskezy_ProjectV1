// Fold-out panels under a Manage Users row — same as the website's
// settings/page.tsx: Access Control (Super Admin, Managers only),
// Registered devices (Admin) and a Manager's team (Managers card picked).
import React, { useEffect, useState } from "react";
import { StyleSheet, Switch, Text, View } from "react-native";
import { Monitor, Smartphone } from "lucide-react-native";
import { ApiUserDirectoryEntry } from "../api";
import { apiListUserDevices, ApiUserDevice } from "../apiUsersAdmin";
import { fullName } from "../directory";
import { initialsFor } from "../helpers";
import { colors } from "../theme";

const DOT = { active: "#22C55E", idle: "#F59E0B", offline: "#CBD5E1" } as const;

// ---------------- Access Control ----------------
export function AccessControlPanel({ name, bulkUpload, bulkProperty, busy, onToggle }: {
  name: string;
  bulkUpload: boolean;
  bulkProperty: boolean;
  busy: boolean;
  onToggle: (field: "canBulkUploadCrmLeads" | "canBulkChangeLeadProperty", next: boolean) => void;
}) {
  return (
    <View style={styles.panel}>
      <View style={styles.switchRow}>
        <View style={styles.switchText}>
          <Text style={styles.switchTitle}>CRM Leads bulk upload</Text>
          <Text style={styles.switchSub}>{name} can always bulk-upload via Data Calling. Enable this to also let them use the Leads page&apos;s bulk upload.</Text>
        </View>
        <Switch
          value={bulkUpload}
          disabled={busy}
          onValueChange={v => onToggle("canBulkUploadCrmLeads", v)}
          accessibilityLabel="CRM Leads bulk upload access"
          trackColor={{ false: "#CBD5E1", true: colors.navy }}
          thumbColor={colors.white}
        />
      </View>
      <View style={styles.switchRow}>
        <View style={styles.switchText}>
          <Text style={styles.switchTitle}>Bulk change lead property</Text>
          <Text style={styles.switchSub}>Lets {name} select many leads at once and change their Property in one go, from the Leads page toolbar.</Text>
        </View>
        <Switch
          value={bulkProperty}
          disabled={busy}
          onValueChange={v => onToggle("canBulkChangeLeadProperty", v)}
          accessibilityLabel="Bulk change lead property access"
          trackColor={{ false: "#CBD5E1", true: colors.navy }}
          thumbColor={colors.white}
        />
      </View>
    </View>
  );
}

// ---------------- Registered devices ----------------
// Fetched when opened, then refreshed every 15 s while it stays open (website).
export function DevicesPanel({ userId, name }: { userId: string; name: string }) {
  const [devices, setDevices] = useState<ApiUserDevice[] | null>(null);
  useEffect(() => {
    let cancelled = false;
    apiListUserDevices(userId)
      .then(d => { if (!cancelled) setDevices(d); })
      .catch(() => { if (!cancelled) setDevices([]); });
    const t = setInterval(() => {
      apiListUserDevices(userId).then(d => { if (!cancelled) setDevices(d); }).catch(() => {});
    }, 15_000);
    return () => { cancelled = true; clearInterval(t); };
  }, [userId]);

  const when = (iso: string, withYear: boolean) => new Date(iso).toLocaleString("en-IN", withYear
    ? { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }
    : { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });

  return (
    <View style={styles.panel}>
      {devices === null ? (
        <Text style={styles.muted}>Loading devices…</Text>
      ) : devices.length === 0 ? (
        <Text style={styles.muted}>No registered devices for {name} yet.</Text>
      ) : devices.map((d, i) => (
        <View key={i} style={styles.item}>
          <View style={styles.icon}>
            {d.source === "web" ? <Monitor size={14} color={colors.navy} /> : <Smartphone size={14} color={colors.navy} />}
          </View>
          <View style={styles.itemText}>
            <View style={styles.nameRow}>
              <Text style={styles.itemTitle} numberOfLines={1}>{d.device_name || "Unknown device"}</Text>
              <View style={[styles.dot, { backgroundColor: DOT[d.live_status] ?? DOT.offline }]} />
            </View>
            <Text style={styles.itemSub} numberOfLines={1}>{d.source === "web" ? "Web" : d.platform} · active {when(d.last_seen_at, false)}</Text>
            <Text style={styles.itemFaint} numberOfLines={1}>First login {when(d.created_at, true)}</Text>
          </View>
        </View>
      ))}
    </View>
  );
}

// ---------------- Manager's team ----------------
export function TeamPanel({ name, team }: { name: string; team: ApiUserDirectoryEntry[] }) {
  return (
    <View style={styles.panel}>
      {team.length === 0 ? (
        <Text style={styles.muted}>No sales agents report to {name} yet.</Text>
      ) : team.map(a => (
        <View key={a.id} style={styles.item}>
          <View style={styles.icon}><Text style={styles.initials}>{initialsFor(fullName(a))}</Text></View>
          <View style={styles.itemText}>
            <Text style={styles.itemTitle} numberOfLines={1}>{fullName(a)}</Text>
            <Text style={styles.itemSub} numberOfLines={1}>{a.designation || a.email}</Text>
          </View>
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  panel: { borderTopWidth: 1, borderTopColor: "#F1F5F9", backgroundColor: "#F8FAFC", paddingHorizontal: 14, paddingVertical: 10, gap: 8, borderBottomLeftRadius: 16, borderBottomRightRadius: 16 },
  muted: { fontSize: 12, color: colors.textFaint, fontStyle: "italic", paddingVertical: 2 },
  switchRow: { flexDirection: "row", alignItems: "center", gap: 12, backgroundColor: colors.white, borderWidth: 1, borderColor: "#EEF2F6", borderRadius: 12, paddingHorizontal: 12, paddingVertical: 10 },
  switchText: { flex: 1, gap: 2 },
  switchTitle: { fontSize: 13, fontWeight: "700", color: colors.textMid },
  switchSub: { fontSize: 11.5, color: colors.textSoft },
  item: { flexDirection: "row", alignItems: "center", gap: 10, backgroundColor: colors.white, borderWidth: 1, borderColor: colors.border, borderRadius: 12, paddingHorizontal: 10, paddingVertical: 8 },
  icon: { width: 28, height: 28, borderRadius: 14, backgroundColor: colors.tint, alignItems: "center", justifyContent: "center" },
  initials: { fontSize: 10, fontWeight: "700", color: colors.navy },
  itemText: { flex: 1, minWidth: 0 },
  nameRow: { flexDirection: "row", alignItems: "center", gap: 6 },
  itemTitle: { flexShrink: 1, fontSize: 12.5, fontWeight: "700", color: colors.text },
  itemSub: { fontSize: 11, color: colors.textSoft },
  itemFaint: { fontSize: 11, color: colors.textFaint },
  dot: { width: 8, height: 8, borderRadius: 4 }
});
