// Bell with the red unread badge, opening the same CRM notification tabs as
// the website (New Leads / Reminder Alerts / Activity Alerts). Starts at 5 per
// page (user's choice; Rows per page picks more).
// Tapping a notification marks it read and opens what the website opens
// (see notificationTarget.ts). New notifications arrive live over the same
// stream the website uses. "Clear all" deletes your own CRM notifications.
import React, { useCallback, useEffect, useRef, useState } from "react";
import { ActivityIndicator, Alert, AppState, FlatList, Modal, Pressable, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { AlarmClock, AlertTriangle, Bell, Briefcase, DollarSign, Repeat, UserPlus, X } from "lucide-react-native";
import {
  apiGetNotificationCounts, apiListNotificationsPage, apiMarkNotificationRead,
  ApiNotificationRow, NotificationCounts, NotificationListFilters
} from "../api";
import { apiClearNotifications } from "../apiNotifications";
import { NotificationTarget, notificationTarget } from "../notificationTarget";
import { announceNotificationRead, reconnectStream, subscribeToStream } from "../notificationStream";
import Pager, { DEFAULT_PAGE_SIZE } from "./Pager";
import { colors } from "../theme";

// Coming back to the app after this long reconnects the live stream and
// refreshes, like the website's 30s visibility safety net.
const STALE_AFTER_MS = 30_000;

type GroupKey = "new-leads" | "reminders" | "activity" | "hrms";
const GROUPS: {
  key: GroupKey;
  label: string;
  emptyText: string;
  filters: NotificationListFilters;
  matches: (n: ApiNotificationRow) => boolean;
  count: (g: NotificationCounts["groups"]) => number;
}[] = [
  { key: "new-leads", label: "New Leads", emptyText: "No new leads right now.", filters: { system: "CRM", category: ["NEW_LEAD"] }, matches: n => n.system === "CRM" && n.category === "NEW_LEAD", count: g => g.newLeads },
  { key: "reminders", label: "Reminder Alerts", emptyText: "No reminders scheduled.", filters: { system: "CRM", category: ["REMINDER"] }, matches: n => n.system === "CRM" && n.category === "REMINDER", count: g => g.reminders },
  { key: "activity", label: "Activity Alerts", emptyText: "No other alerts.", filters: { system: "CRM", excludeCategory: ["NEW_LEAD", "REMINDER"] }, matches: n => n.system === "CRM" && n.category !== "NEW_LEAD" && n.category !== "REMINDER", count: g => g.activity },
  // Dastak's alerts (Dastak ADR 0050). Shown only when there are some, so CRM-only people see no empty tab.
  { key: "hrms", label: "HRMS", emptyText: "No HRMS notifications.", filters: { system: "HRMS" }, matches: n => n.system === "HRMS", count: g => g.hrms }
];

/** Systems whose unread alerts count on the bell's badge. */
const BADGE_SYSTEMS = ["CRM", "HRMS"] as const;

export function categoryIcon(category: string) {
  switch (category) {
    case "NEW_LEAD": return UserPlus;
    case "REMINDER": return AlarmClock;
    case "REASSIGNMENT": return Repeat;
    case "MISSED_SLA": return AlertTriangle;
    case "REGULARIZATION": case "ATTENDANCE": case "LEAVE": return Briefcase;
    case "INVOICE": case "CLAIM": case "KYC": return DollarSign;
    default: return Bell;
  }
}

export function timeAgo(iso: string): string {
  const mins = Math.floor((Date.now() - new Date(iso).getTime()) / 60000);
  if (mins < 1) return "Just now";
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  return `${Math.floor(hrs / 24)}d ago`;
}

export default function NotificationBell({ onOpenLead, onNavigate }: {
  /** Used for lead notifications when onNavigate isn't given. */
  onOpenLead?: (leadId: string) => void;
  /** Opens what a notification points to (lead, alert leads list, or a section). */
  onNavigate?: (target: NotificationTarget) => void;
}) {
  // The panel opens over the whole screen, so keep it below the phone's status bar.
  const insets = useSafeAreaInsets();
  const [counts, setCounts] = useState<NotificationCounts | null>(null);
  const [open, setOpen] = useState(false);
  const [groupKey, setGroupKey] = useState<GroupKey>("new-leads");
  const [rows, setRows] = useState<ApiNotificationRow[]>([]);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(DEFAULT_PAGE_SIZE);
  const [totalCount, setTotalCount] = useState(0);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [clearError, setClearError] = useState("");
  const [reloadKey, setReloadKey] = useState(0);

  const group = GROUPS.find(g => g.key === groupKey)!;

  // Latest values for the live-stream listener (subscribed once).
  const live = useRef({ open, group, page, pageSize, rows });
  live.current = { open, group, page, pageSize, rows };

  const refreshCounts = useCallback(() => {
    apiGetNotificationCounts().then(setCounts).catch(() => {});
  }, []);

  useEffect(() => { refreshCounts(); }, [refreshCounts]);

  // Live notifications: a new one refreshes the badge/tab counts and, when
  // page 1 of its tab is showing, appears at the top of the list.
  useEffect(() => subscribeToStream((event, data) => {
    if (event === "open") { refreshCounts(); return; }
    if (event === "local-read") {
      // Opened here or from the pop-up banner.
      const row = data as ApiNotificationRow;
      if (!row.read && (row.system === "CRM" || row.system === "HRMS")) {
        const system = row.system;
        setCounts(prev => prev && { ...prev, unreadBySystem: { ...prev.unreadBySystem, [system]: Math.max(0, prev.unreadBySystem[system] - 1) } });
      }
      setRows(prev => prev.map(r => (r.id === row.id ? { ...r, read: true } : r)));
      return;
    }
    if (event !== "notification" || !data || typeof data !== "object") return;
    const row = data as ApiNotificationRow;
    refreshCounts();
    const { open: isOpen, group: g, page: p, pageSize: size, rows: shown } = live.current;
    if (isOpen && p === 1 && g.matches(row) && !shown.some(r => r.id === row.id)) {
      setRows(prev => [row, ...prev.filter(r => r.id !== row.id)].slice(0, size));
      setTotalCount(t => t + 1);
    }
  }), [refreshCounts]);

  // Back in the app after a while: the connection may have died in the
  // background, so reconnect and refresh.
  useEffect(() => {
    let hiddenAt: number | null = null;
    const sub = AppState.addEventListener("change", state => {
      if (state !== "active") { if (hiddenAt === null) hiddenAt = Date.now(); return; }
      if (hiddenAt !== null && Date.now() - hiddenAt > STALE_AFTER_MS) {
        reconnectStream();
        refreshCounts();
        if (live.current.open) setReloadKey(k => k + 1);
      }
      hiddenAt = null;
    });
    return () => sub.remove();
  }, [refreshCounts]);

  // Fresh list at page 1 whenever the panel opens or the tab changes.
  useEffect(() => {
    if (!open) return;
    setPage(1);
    setRows([]);
    setTotalCount(0);
    setClearError("");
    refreshCounts();
  }, [open, groupKey]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setLoading(true);
    setLoadError(false);
    apiListNotificationsPage(page, pageSize, group.filters)
      .then(result => {
        if (cancelled) return;
        setRows(result.rows);
        setTotalCount(result.totalCount);
      })
      .catch(() => { if (!cancelled) setLoadError(true); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [open, groupKey, page, pageSize, reloadKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const openItem = (n: ApiNotificationRow) => {
    apiMarkNotificationRead(n.id).catch(() => {});
    // Lowers the badge and marks the row read (see the "local-read" listener).
    announceNotificationRead(n);
    setOpen(false);
    const target = notificationTarget(n);
    if (onNavigate) onNavigate(target);
    else if (target.kind === "lead") onOpenLead?.(target.leadId);
  };

  const confirmClearAll = () => {
    // Clears the system of the tab that is open: CRM, or HRMS on the HRMS tab.
    const system = group.filters.system ?? "CRM";
    Alert.alert("Clear Notifications", `Clear all your ${system} notifications? This cannot be undone.`, [
      { text: "Cancel", style: "cancel" },
      {
        text: "Clear all",
        style: "destructive",
        onPress: async () => {
          setClearing(true);
          setClearError("");
          try {
            await apiClearNotifications(system);
            setRows([]);
            setTotalCount(0);
            setPage(1);
            refreshCounts();
          } catch {
            setClearError("Could not clear notifications. Please try again.");
          } finally {
            setClearing(false);
          }
        }
      }
    ]);
  };

  const unread = counts ? BADGE_SYSTEMS.reduce((sum, system) => sum + counts.unreadBySystem[system], 0) : 0;
  const shownGroups = GROUPS.filter(g => g.key !== "hrms" || groupKey === "hrms" || (counts?.groups.hrms ?? 0) > 0);

  return (
    <>
      <Pressable onPress={() => setOpen(true)} hitSlop={8} style={styles.bellButton} accessibilityLabel="Notifications">
        <Bell size={20} color={colors.textSoft} />
        {unread > 0 && (
          <View style={styles.badge}>
            <Text style={styles.badgeText}>{unread > 9 ? "9+" : unread}</Text>
          </View>
        )}
      </Pressable>

      <Modal visible={open} animationType="slide" onRequestClose={() => setOpen(false)} statusBarTranslucent navigationBarTranslucent>
        <View style={[styles.panel, { paddingTop: insets.top, paddingBottom: insets.bottom }]}>
          <View style={styles.panelTop}>
            <Text style={styles.panelTitle}>Notifications</Text>
            <Pressable onPress={() => setOpen(false)} hitSlop={10} accessibilityLabel="Close">
              <X size={22} color={colors.textFaint} />
            </Pressable>
          </View>

          <View style={styles.tabsWrap}>
            <View style={styles.tabs}>
              {shownGroups.map(g => {
                const count = counts ? g.count(counts.groups) : 0;
                const active = g.key === groupKey;
                return (
                  <Pressable key={g.key} onPress={() => setGroupKey(g.key)} style={[styles.tab, active && styles.tabActive]}>
                    <Text style={[styles.tabText, active && styles.tabTextActive]} numberOfLines={2}>
                      {g.label}{count > 0 ? ` (${count})` : ""}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </View>

          <FlatList
            data={loading ? [] : rows}
            keyExtractor={n => n.id}
            style={styles.list}
            ListEmptyComponent={
              loading ? <ActivityIndicator style={styles.loader} color={colors.primary} />
              : loadError ? (
                <View style={styles.errorRow}>
                  <AlertTriangle size={14} color="#D97706" />
                  <Text style={styles.errorText}>Couldn't load notifications.</Text>
                </View>
              )
              : <Text style={styles.empty}>{group.emptyText}</Text>
            }
            renderItem={({ item: n }) => {
              const Icon = categoryIcon(n.category);
              return (
                <Pressable onPress={() => openItem(n)} style={({ pressed }) => [styles.row, !n.read && styles.rowUnread, pressed && styles.rowPressed]}>
                  <Icon size={16} color={n.read ? colors.textFaint : colors.primary} style={styles.rowIcon} />
                  <View style={styles.rowBody}>
                    <View style={styles.rowTop}>
                      <Text style={[styles.rowTitle, !n.read && styles.rowTitleUnread]} numberOfLines={1}>{n.title}</Text>
                      {!n.read && <View style={styles.dot} />}
                    </View>
                    <Text style={styles.rowMessage} numberOfLines={2}>{n.message}</Text>
                    <Text style={styles.rowTime}>{timeAgo(n.created_at)}</Text>
                  </View>
                </Pressable>
              );
            }}
          />

          {totalCount > DEFAULT_PAGE_SIZE && (
            <View style={styles.pager}>
              <Pager page={page} pageSize={pageSize} total={totalCount} onPage={setPage} onPageSize={setPageSize} />
            </View>
          )}

          {rows.length > 0 && (
            <View style={styles.footer}>
              {!!clearError && (
                <View style={styles.clearError}>
                  <AlertTriangle size={14} color="#B91C1C" />
                  <Text style={styles.clearErrorText}>{clearError}</Text>
                </View>
              )}
              <Pressable onPress={confirmClearAll} disabled={clearing} style={[styles.clearButton, clearing && styles.clearButtonDisabled]}>
                <Text style={styles.clearText}>{clearing ? "Clearing..." : "Clear all"}</Text>
              </Pressable>
            </View>
          )}
        </View>
      </Modal>
    </>
  );
}

const styles = StyleSheet.create({
  bellButton: { padding: 6 },
  badge: { position: "absolute", top: 0, right: 0, minWidth: 16, height: 16, borderRadius: 8, paddingHorizontal: 3, backgroundColor: "#DC2626", alignItems: "center", justifyContent: "center" },
  badgeText: { color: colors.white, fontSize: 9, fontWeight: "700" },
  panel: { flex: 1, backgroundColor: colors.white },
  panelTop: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 24, paddingTop: 20, paddingBottom: 12 },
  panelTitle: { fontSize: 18, fontWeight: "700", color: colors.text },
  // Website: segmented toggle tabs (ui-toggle) under the title.
  tabsWrap: { paddingHorizontal: 24, paddingTop: 8, paddingBottom: 12, borderBottomWidth: 1, borderBottomColor: colors.border },
  tabs: { flexDirection: "row", backgroundColor: "#F1F5F9", borderRadius: 8, padding: 3 },
  tab: { flex: 1, minWidth: 0, paddingVertical: 7, paddingHorizontal: 4, justifyContent: "center", borderRadius: 6, alignItems: "center" },
  tabActive: { backgroundColor: colors.white, elevation: 1, shadowColor: "#000", shadowOpacity: 0.06, shadowRadius: 2, shadowOffset: { width: 0, height: 1 } },
  tabText: { fontSize: 12, textAlign: "center", fontWeight: "600", color: colors.textSoft },
  tabTextActive: { color: colors.navy, fontWeight: "700" },
  list: { flex: 1 },
  row: { flexDirection: "row", gap: 12, paddingHorizontal: 24, paddingVertical: 14, borderBottomWidth: 1, borderBottomColor: colors.border },
  rowUnread: { backgroundColor: "#F7F8FE" },
  rowPressed: { backgroundColor: "#F8FAFC" },
  rowIcon: { marginTop: 2 },
  rowBody: { flex: 1, minWidth: 0 },
  rowTop: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 },
  rowTitle: { flex: 1, fontSize: 12.5, fontWeight: "700", color: "#475569" },
  rowTitleUnread: { color: "#000" },
  dot: { width: 6, height: 6, borderRadius: 3, backgroundColor: colors.primary },
  rowMessage: { fontSize: 12, color: "#475569", marginTop: 2 },
  rowTime: { fontSize: 10.5, color: colors.textFaint, marginTop: 4 },
  empty: { textAlign: "center", color: colors.textFaint, fontStyle: "italic", paddingVertical: 24, fontSize: 11 },
  errorRow: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6, paddingVertical: 24 },
  errorText: { fontSize: 11, fontWeight: "600", color: "#D97706" },
  loader: { paddingVertical: 24 },
  pager: { paddingHorizontal: 24, paddingVertical: 10, borderTopWidth: 1, borderTopColor: colors.border },
  footer: { paddingHorizontal: 24, paddingVertical: 12, borderTopWidth: 1, borderTopColor: colors.border, gap: 8 },
  clearError: { flexDirection: "row", alignItems: "center", gap: 8, padding: 10, backgroundColor: "#FEF2F2", borderWidth: 1, borderColor: "#FEE2E2", borderRadius: 12 },
  clearErrorText: { flex: 1, fontSize: 11, fontWeight: "700", color: "#B91C1C" },
  clearButton: { height: 40, borderRadius: 8, borderWidth: 0.5, borderColor: "#EF4444", backgroundColor: colors.white, alignItems: "center", justifyContent: "center" },
  clearButtonDisabled: { opacity: 0.5 },
  clearText: { fontSize: 13, fontWeight: "600", color: "#DC2626" }
});
