// Pop-up banners for notifications that arrive while the app is open — the
// website's NotificationPopup, in the app's plain style:
//   • bundled by type — a burst of new leads is ONE card ("+4 more");
//   • slides away on its own after 4s (paused while expanded), or swipe it
//     up / tap ✕;
//   • tap a bundle to expand it, tap an item to open it (same as the bell).
// Only notifications created in the last minute pop up, so a backlog stays
// in the bell. CRM only, like the app's bell.
import React, { useEffect, useRef, useState } from "react";
import { Animated, PanResponder, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { AlarmClock, Bell, Repeat, UserPlus, X } from "lucide-react-native";
import { apiMarkNotificationRead, ApiNotificationRow } from "../api";
import { NotificationTarget, notificationTarget } from "../notificationTarget";
import { announceNotificationRead, subscribeToNotifications } from "../notificationStream";
import { queueNotificationSound } from "../notificationSound";
import { colors } from "../theme";

const SHOW_MS = 4000;
const LEAVE_MS = 250;
const MAX_GROUPS = 2;
const FRESH_WINDOW_MS = 60_000;
const SWIPE_DISMISS_PX = 36;

type GroupKey = "leads" | "reminders" | "reassigned" | "activity";
const GROUPS: Record<GroupKey, { label: string; icon: typeof Bell }> = {
  leads: { label: "New Leads", icon: UserPlus },
  reminders: { label: "Reminders", icon: AlarmClock },
  reassigned: { label: "Reassigned to you", icon: Repeat },
  activity: { label: "Activity", icon: Bell }
};
const groupOf = (n: ApiNotificationRow): GroupKey =>
  n.category === "NEW_LEAD" ? "leads" : n.category === "REMINDER" ? "reminders" : n.category === "REASSIGNMENT" ? "reassigned" : "activity";

interface Bundle {
  key: GroupKey;
  items: ApiNotificationRow[]; // newest first
}

export default function NotificationBanner({ onNavigate }: { onNavigate: (target: NotificationTarget) => void }) {
  const [bundles, setBundles] = useState<Bundle[]>([]);
  const [expanded, setExpanded] = useState<GroupKey | null>(null);
  const timers = useRef<Partial<Record<GroupKey, ReturnType<typeof setTimeout>>>>({});
  const seen = useRef(new Set<string>());

  const leave = (key: GroupKey) => {
    clearTimeout(timers.current[key]);
    delete timers.current[key];
    setBundles(prev => prev.filter(b => b.key !== key));
    setExpanded(e => (e === key ? null : e));
  };

  const armTimer = (key: GroupKey) => {
    clearTimeout(timers.current[key]);
    timers.current[key] = setTimeout(() => leave(key), SHOW_MS);
  };
  const armRef = useRef(armTimer);
  armRef.current = armTimer;

  useEffect(() => subscribeToNotifications(n => {
    if (seen.current.has(n.id)) return;
    seen.current.add(n.id);
    if (n.read || n.system !== "CRM") return;
    const t = new Date(n.created_at).getTime();
    if (!isNaN(t) && Date.now() - t >= FRESH_WINDOW_MS) return;
    queueNotificationSound(n.id, n.category); // website's sound for this kind (debounced, mutable in Settings)
    const key = groupOf(n);
    setBundles(prev => {
      const existing = prev.find(b => b.key === key);
      const updated: Bundle = { key, items: [n, ...(existing ? existing.items : [])] };
      return [updated, ...prev.filter(b => b.key !== key)].slice(0, MAX_GROUPS);
    });
    armRef.current(key);
  }), []);

  // Pause auto-hide while a bundle is expanded.
  useEffect(() => {
    bundles.forEach(b => {
      if (b.key === expanded) {
        clearTimeout(timers.current[b.key]);
        delete timers.current[b.key];
      } else if (!timers.current[b.key]) {
        armTimer(b.key);
      }
    });
  }, [expanded]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => () => Object.values(timers.current).forEach(t => clearTimeout(t)), []);

  const openItem = (n: ApiNotificationRow) => {
    leave(groupOf(n));
    apiMarkNotificationRead(n.id).catch(() => {});
    announceNotificationRead(n);
    onNavigate(notificationTarget(n));
  };

  if (bundles.length === 0) return null;

  return (
    <View style={styles.wrap} pointerEvents="box-none">
      {bundles.map(b => (
        <BannerCard
          key={b.key}
          bundle={b}
          expanded={expanded === b.key}
          onTap={() => (b.items.length === 1 ? openItem(b.items[0]) : setExpanded(e => (e === b.key ? null : b.key)))}
          onOpenItem={openItem}
          onDismiss={() => leave(b.key)}
        />
      ))}
    </View>
  );
}

function BannerCard({ bundle, expanded, onTap, onOpenItem, onDismiss }: {
  bundle: Bundle;
  expanded: boolean;
  onTap: () => void;
  onOpenItem: (n: ApiNotificationRow) => void;
  onDismiss: () => void;
}) {
  const enter = useRef(new Animated.Value(0)).current;
  const drag = useRef(new Animated.Value(0)).current;
  const dismissRef = useRef(onDismiss);
  dismissRef.current = onDismiss;

  useEffect(() => {
    Animated.timing(enter, { toValue: 1, duration: LEAVE_MS, useNativeDriver: true }).start();
  }, [enter]);

  // Swipe up to dismiss.
  const pan = useRef(PanResponder.create({
    onMoveShouldSetPanResponder: (_e, g) => g.dy < -6 && Math.abs(g.dy) > Math.abs(g.dx),
    onPanResponderMove: (_e, g) => drag.setValue(Math.min(0, g.dy)),
    onPanResponderRelease: (_e, g) => {
      if (g.dy < -SWIPE_DISMISS_PX) {
        Animated.timing(drag, { toValue: -120, duration: LEAVE_MS, useNativeDriver: true }).start(() => dismissRef.current());
      } else {
        Animated.spring(drag, { toValue: 0, useNativeDriver: true }).start();
      }
    },
    onPanResponderTerminate: () => Animated.spring(drag, { toValue: 0, useNativeDriver: true }).start()
  })).current;

  const meta = GROUPS[bundle.key];
  const Icon = meta.icon;
  const top = bundle.items[0];
  const more = bundle.items.length - 1;
  const translateY = Animated.add(enter.interpolate({ inputRange: [0, 1], outputRange: [-24, 0] }), drag);

  return (
    <Animated.View style={[styles.card, { opacity: enter, transform: [{ translateY }] }]} {...pan.panHandlers}>
      <View style={styles.cardTop}>
        <Pressable onPress={onTap} style={styles.cardMain}>
          <Icon size={18} color={colors.primary} style={styles.cardIcon} />
          <View style={styles.cardBody}>
            <View style={styles.labelRow}>
              <Text style={styles.label} numberOfLines={1}>{meta.label}</Text>
              <Text style={styles.now}>now</Text>
            </View>
            <Text style={styles.title} numberOfLines={1}>{top.title}</Text>
            <Text style={styles.message} numberOfLines={2}>{top.message}</Text>
            {more > 0 && !expanded && <Text style={styles.more}>+{more} more · tap to see</Text>}
          </View>
        </Pressable>
        <Pressable onPress={onDismiss} hitSlop={10} style={styles.close} accessibilityLabel="Dismiss">
          <X size={14} color={colors.textSoft} />
        </Pressable>
      </View>

      {/* Expanded bundle: every notification in it, newest first */}
      {expanded && (
        <ScrollView style={styles.expanded} nestedScrollEnabled>
          {bundle.items.slice(1).map(n => (
            <Pressable key={n.id} onPress={() => onOpenItem(n)} style={styles.item}>
              <Text style={styles.itemTitle} numberOfLines={1}>{n.title}</Text>
              <Text style={styles.itemMessage} numberOfLines={1}>{n.message}</Text>
            </Pressable>
          ))}
        </ScrollView>
      )}
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  wrap: { position: "absolute", top: 8, left: 10, right: 10, gap: 10, zIndex: 50, elevation: 50 },
  card: { backgroundColor: colors.white, borderRadius: 14, borderWidth: 1, borderColor: colors.border, elevation: 6, shadowColor: "#000", shadowOpacity: 0.1, shadowRadius: 8, shadowOffset: { width: 0, height: 2 }, overflow: "hidden" },
  cardTop: { flexDirection: "row", alignItems: "flex-start", gap: 10, paddingHorizontal: 14, paddingVertical: 12 },
  cardMain: { flex: 1, minWidth: 0, flexDirection: "row", alignItems: "flex-start", gap: 10 },
  cardIcon: { marginTop: 2 },
  cardBody: { flex: 1, minWidth: 0 },
  labelRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  label: { flexShrink: 1, fontSize: 10, fontWeight: "700", textTransform: "uppercase", letterSpacing: 0.4, color: colors.textSoft },
  now: { fontSize: 10, color: colors.textFaint },
  title: { fontSize: 13, fontWeight: "600", color: colors.text, marginTop: 1 },
  message: { fontSize: 12, color: "#475569" },
  more: { marginTop: 4, fontSize: 11, fontWeight: "600", color: colors.navy },
  close: { width: 24, height: 24, borderRadius: 12, backgroundColor: "#F1F5F9", alignItems: "center", justifyContent: "center" },
  expanded: { borderTopWidth: 1, borderTopColor: colors.border, maxHeight: 320 },
  item: { paddingHorizontal: 16, paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: "#F1F5F9" },
  itemTitle: { fontSize: 12, fontWeight: "600", color: colors.text },
  itemMessage: { fontSize: 11, color: "#475569" }
});
