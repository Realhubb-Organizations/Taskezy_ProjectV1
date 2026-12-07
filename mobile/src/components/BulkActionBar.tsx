// Select mode for lead lists — the phone stand-in for the website's table
// tick boxes. "Select" (or a long press on a card) turns it on; each card
// gets a tick box and taps tick it instead of opening the lead; a bar at the
// bottom holds the bulk actions (the website's toolbar buttons).
import React, { useCallback, useMemo, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Check, CheckSquare, UserX, X } from "lucide-react-native";
import { colors } from "../theme";
import { useBackHandler } from "../backStack";

export interface Selection<T> {
  selecting: boolean;
  selected: Map<string, T>;
  count: number;
  has: (id: string) => boolean;
  toggle: (id: string, item: T) => void;
  /** Turn select mode on, optionally ticking the first item (long press). */
  start: (id?: string, item?: T) => void;
  exit: () => void;
  /** Untick these (after an action finished on them). */
  remove: (ids: string[]) => void;
  /** Tick or untick all of these together. */
  setMany: (items: { id: string; item: T }[], on: boolean) => void;
}

export function useSelection<T>(): Selection<T> {
  const [selecting, setSelecting] = useState(false);
  const [selected, setSelected] = useState<Map<string, T>>(new Map());

  const toggle = useCallback((id: string, item: T) => setSelected(prev => {
    const next = new Map(prev);
    if (next.has(id)) next.delete(id); else next.set(id, item);
    return next;
  }), []);
  const start = useCallback((id?: string, item?: T) => {
    setSelecting(true);
    if (id !== undefined && item !== undefined) setSelected(prev => new Map(prev).set(id, item));
  }, []);
  const exit = useCallback(() => { setSelecting(false); setSelected(new Map()); }, []);
  const remove = useCallback((ids: string[]) => setSelected(prev => {
    const next = new Map(prev);
    ids.forEach(id => next.delete(id));
    return next;
  }), []);
  const setMany = useCallback((items: { id: string; item: T }[], on: boolean) => setSelected(prev => {
    const next = new Map(prev);
    items.forEach(({ id, item }) => { if (on) next.set(id, item); else next.delete(id); });
    return next;
  }), []);

  // Android back leaves select mode first.
  useBackHandler(selecting, exit);

  return useMemo(() => ({
    selecting, selected, count: selected.size, has: (id: string) => selected.has(id), toggle, start, exit, remove, setMany
  }), [selecting, selected, toggle, start, exit, remove, setMany]);
}

/** Wraps a card: in select mode a tick box sits on its left and a tap ticks it. */
export function SelectableRow({ selecting, selected, onToggle, children }: {
  selecting: boolean; selected: boolean; onToggle: () => void; children: React.ReactNode;
}) {
  if (!selecting) return <>{children}</>;
  return (
    <Pressable onPress={onToggle} style={styles.row} accessibilityRole="checkbox" accessibilityState={{ checked: selected }}>
      <View style={[styles.box, selected && styles.boxOn]}>{selected && <Check size={14} color={colors.white} strokeWidth={3} />}</View>
      <View style={[styles.card, selected && styles.cardOn]} pointerEvents="none">{children}</View>
    </Pressable>
  );
}

/** "Select" / "Cancel" — an outlined toolbar button, same box as "All Time" / "Settings". */
export function SelectButton({ selecting, onStart, onExit }: { selecting: boolean; onStart: () => void; onExit: () => void }) {
  return (
    <Pressable onPress={selecting ? onExit : onStart} hitSlop={4} style={styles.selectBtn} accessibilityLabel={selecting ? "Cancel select" : "Select"}>
      {selecting ? <X size={13} color={colors.link} /> : <CheckSquare size={13} color={colors.link} />}
      <Text style={styles.selectText}>{selecting ? "Cancel" : "Select"}</Text>
    </Pressable>
  );
}

/** "Unassigned" quick filter for the toolbar — outlined; navy fill when on. */
export function UnassignedButton({ on, onPress }: { on: boolean; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} hitSlop={4} style={[styles.selectBtn, on && styles.toggleOn]} accessibilityRole="button" accessibilityState={{ selected: on }} accessibilityLabel="Show unassigned leads">
      <UserX size={13} color={on ? colors.white : colors.link} />
      <Text style={[styles.selectText, on && styles.toggleOnText]}>Unassigned</Text>
    </Pressable>
  );
}

export interface BulkAction { key: string; label: string; onPress: () => void; danger?: boolean }

/** The bottom bar: "N selected", Select all, then the actions. */
export function BulkActionBar({ count, allOn, onSelectAll, onExit, actions }: {
  count: number;
  /** Every lead on screen is ticked. */
  allOn: boolean;
  onSelectAll: () => void;
  onExit: () => void;
  actions: BulkAction[];
}) {
  const insets = useSafeAreaInsets();
  return (
    <View style={[styles.bar, { paddingBottom: insets.bottom > 0 ? 8 : 12 }]}>
      <View style={styles.barTop}>
        <Text style={styles.count}>{count} selected</Text>
        <Pressable onPress={onSelectAll} hitSlop={8}><Text style={styles.link}>{allOn ? "Unselect all" : "Select all"}</Text></Pressable>
        <Pressable onPress={onExit} hitSlop={8}><Text style={styles.cancel}>Cancel</Text></Pressable>
      </View>
      {count === 0 ? (
        <Text style={styles.hint}>Tick leads to see what you can do with them.</Text>
      ) : actions.length === 0 ? (
        <Text style={styles.hint}>No bulk action for these leads.</Text>
      ) : (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.actions}>
          {actions.map(a => (
            <Pressable key={a.key} onPress={a.onPress} style={[styles.action, a.danger && styles.actionDanger]}>
              <Text style={[styles.actionText, a.danger && styles.actionDangerText]}>{a.label}</Text>
            </Pressable>
          ))}
        </ScrollView>
      )}
    </View>
  );
}

/** A short message line (the website's toast after a bulk action). */
export function BulkMessage({ text }: { text: string }) {
  if (!text) return null;
  return <Text style={styles.message}>{text}</Text>;
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "center", gap: 10 },
  box: { width: 22, height: 22, borderRadius: 6, borderWidth: 1.5, borderColor: colors.tintBorder, backgroundColor: colors.white, alignItems: "center", justifyContent: "center" },
  boxOn: { backgroundColor: colors.navy, borderColor: colors.navy },
  card: { flex: 1, borderRadius: 17, borderWidth: 1.5, borderColor: "transparent" },
  cardOn: { borderColor: colors.navy },
  selectBtn: { height: 35, paddingHorizontal: 12, borderRadius: 6.5, borderWidth: 0.5, borderColor: "#000000", backgroundColor: colors.white, flexDirection: "row", alignItems: "center", gap: 7 },
  selectText: { fontSize: 12.5, color: colors.text },
  toggleOn: { backgroundColor: colors.primary, borderColor: colors.primary },
  toggleOnText: { color: colors.white, fontWeight: "600" },
  bar: { backgroundColor: colors.white, borderTopWidth: 1, borderTopColor: colors.border, paddingTop: 10, paddingHorizontal: 16, gap: 10 },
  barTop: { flexDirection: "row", alignItems: "center", gap: 16 },
  count: { flex: 1, fontSize: 14, fontWeight: "700", color: colors.text },
  link: { fontSize: 13, fontWeight: "600", color: colors.navy },
  cancel: { fontSize: 13, fontWeight: "600", color: colors.textSoft },
  hint: { fontSize: 12.5, color: colors.textFaint, paddingBottom: 4 },
  actions: { gap: 8, paddingBottom: 2 },
  action: { height: 40, paddingHorizontal: 14, borderRadius: 10, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.white, alignItems: "center", justifyContent: "center" },
  actionText: { fontSize: 13.5, fontWeight: "600", color: colors.navy },
  actionDanger: { borderColor: "#FECACA" },
  actionDangerText: { color: colors.error },
  message: { fontSize: 13, fontWeight: "600", color: colors.navy, backgroundColor: colors.tint, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 9, marginHorizontal: 16, marginBottom: 8 }
});
