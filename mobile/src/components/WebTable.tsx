// The website's phone table, for the app: a rounded white card holding a
// table that scrolls sideways (thin scroll bar), small grey UPPERCASE
// headings, rows split by thin lines, and the TablePagination footer inside
// the card. Used by Leads, Leads Analytics, Data Calling and Data Calling
// Analytics, the same way the website lays those pages out on a phone.
//   - columns have fixed widths; when they don't fill the card, the first
//     column takes the spare room (the website's table-fixed w-full)
//   - stickyFirst keeps the first column in view while the rest scroll
//     (the website's `sticky left-0` name column)
//   - select mode puts a tick box in the first column; a tap then ticks
// Also here: the bits those tables share — heading search, toolbar buttons,
// the Settings (columns) drawer, status pill, note / next-call / date cells.
import React, { useState } from "react";
import {
  ActivityIndicator, Animated, LayoutChangeEvent, Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View
} from "react-native";
import * as Clipboard from "expo-clipboard";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { ArrowDown, ArrowUp, ArrowUpDown, Check, ChevronDown, Copy, FileText, Minus, Search, SlidersHorizontal, X } from "lucide-react-native";
import { formatFollowupDate, formatFollowupTime, NextCall } from "../dataCalling";
import { StickyCard } from "./StickyCards";
import { colors } from "../theme";

// Website palette for these tables.
const CARD_BORDER = "#E5E7EB";
const HEAD_LINE = "#E2E8F0"; // slate-200
const ROW_LINE = "#F1F5F9"; // slate-100
const HEAD_TEXT = "#64748B"; // slate-500
const CELL_TEXT = "#334155"; // slate-700
const PRESSED = "#F8FAFC";
const SELECTED = "#EFF6FF"; // website bg-blue-50 on a ticked row
const CHECK_W = 30;

export interface WebColumn<T> {
  key: string;
  /** A string is drawn as the standard grey uppercase heading. */
  header: React.ReactNode;
  width: number;
  render: (row: T, index: number) => React.ReactNode;
}

export interface TableSelection<T> {
  active: boolean;
  isSelected: (row: T) => boolean;
  onToggle: (row: T) => void;
  allSelected: boolean;
  onToggleAll: () => void;
}

export default function WebTable<T>({
  columns, rows, rowKey, onRowPress, onRowLongPress, stickyFirst = false, columnLines = false,
  selection, loading = false, empty, toolbar, title, footer, renderAfterRow, rowBackground, bare = false
}: {
  columns: WebColumn<T>[];
  rows: T[];
  rowKey: (row: T) => string;
  /** Tapping the row (outside its own buttons). */
  onRowPress?: (row: T) => void;
  onRowLongPress?: (row: T) => void;
  stickyFirst?: boolean;
  /** Thin lines between columns (the website's phone lead tables). */
  columnLines?: boolean;
  selection?: TableSelection<T>;
  /** Spinner instead of rows (first load). */
  loading?: boolean;
  /** Shown under the headings when there are no rows. */
  empty?: React.ReactNode;
  /** Above the table, inside the card (e.g. the analytics toolbar). */
  toolbar?: React.ReactNode;
  /** Card heading above the table ("Salesperson Performance"). */
  title?: string;
  /** Inside the card, under the table (the Pager, layout="table"). */
  footer?: React.ReactNode;
  /** Extra full-width content under a row (an expanded team). */
  renderAfterRow?: (row: T) => React.ReactNode;
  rowBackground?: (row: T) => string | undefined;
  /** No card of its own (a table inside another table's row). */
  bare?: boolean;
}) {
  const [boxW, setBoxW] = useState(0);
  const [scrollX] = useState(() => new Animated.Value(0));
  const selecting = !!selection?.active;

  const base = columns.map(c => c.width);
  if (selecting && base.length) base[0] += CHECK_W;
  const sum = base.reduce((a, b) => a + b, 0);
  const widths = base.slice();
  if (boxW > sum && widths.length) widths[0] += boxW - sum;
  const totalW = Math.max(sum, boxW);

  const stickyStyle = stickyFirst
    ? { transform: [{ translateX: scrollX.interpolate({ inputRange: [0, 1], outputRange: [0, 1], extrapolateLeft: "clamp" }) }], zIndex: 2 }
    : null;
  const edgeOpacity = scrollX.interpolate({ inputRange: [0, 8], outputRange: [0, 1], extrapolate: "clamp" });

  const onLayout = (e: LayoutChangeEvent) => {
    const w = Math.round(e.nativeEvent.layout.width);
    if (w !== boxW) setBoxW(w);
  };

  const box = (on: boolean) => (
    <View style={[styles.box, on && styles.boxOn]}>{on && <Check size={12} color={colors.white} strokeWidth={3} />}</View>
  );

  const header = (
    <View style={[styles.headRow, { width: totalW }]}>
      {columns.map((c, i) => {
        const inner = (
          <View style={styles.headInner}>
            {i === 0 && selecting && (
              <Pressable onPress={selection!.onToggleAll} hitSlop={8} style={styles.checkWrap} accessibilityLabel="Select all on this page">
                {box(selection!.allSelected)}
              </Pressable>
            )}
            {typeof c.header === "string" ? <HeaderLabel text={c.header} /> : c.header}
          </View>
        );
        const cellStyle = [styles.headCell, { width: widths[i] }, columnLines && i > 0 && styles.colLine];
        return i === 0 && stickyStyle ? (
          <Animated.View key={c.key} style={[cellStyle, styles.stickyBg, stickyStyle]}>
            {inner}
            <Animated.View pointerEvents="none" style={[styles.edge, { opacity: edgeOpacity }]} />
          </Animated.View>
        ) : (
          <View key={c.key} style={cellStyle}>{inner}</View>
        );
      })}
    </View>
  );

  const body = rows.map((row, ri) => {
    const on = !!selection?.isSelected(row);
    const press = selecting ? () => selection!.onToggle(row) : onRowPress ? () => onRowPress(row) : undefined;
    const after = renderAfterRow?.(row);
    return (
      <React.Fragment key={rowKey(row)}>
        <Pressable
          onPress={press}
          onLongPress={!selecting && onRowLongPress ? () => onRowLongPress(row) : undefined}
          disabled={!press && !onRowLongPress}
          style={[styles.row, { width: totalW }, ri > 0 && styles.rowLine]}
          accessibilityState={selecting ? { checked: on } : undefined}
        >
          {({ pressed }) => {
            const bg = on ? SELECTED : pressed ? PRESSED : rowBackground?.(row) ?? colors.white;
            return columns.map((c, i) => {
              const content = (
                <View style={styles.cellInner}>
                  {i === 0 && selecting && <View style={styles.checkWrap}>{box(on)}</View>}
                  <View style={styles.cellBody}>{c.render(row, ri)}</View>
                </View>
              );
              const cellStyle = [styles.cell, { width: widths[i], backgroundColor: bg }, columnLines && i > 0 && styles.colLine];
              return i === 0 && stickyStyle ? (
                <Animated.View key={c.key} style={[cellStyle, stickyStyle]} pointerEvents={selecting ? "none" : "auto"}>
                  {content}
                  <Animated.View pointerEvents="none" style={[styles.edge, { opacity: edgeOpacity }]} />
                </Animated.View>
              ) : (
                <View key={c.key} style={cellStyle} pointerEvents={selecting ? "none" : "auto"}>{content}</View>
              );
            });
          }}
        </Pressable>
        {!!after && <View style={[styles.after, { width: totalW }]}>{after}</View>}
      </React.Fragment>
    );
  });

  return (
    <StickyCard
      style={bare ? null : styles.card}
      head={!!title || toolbar ? <>{!!title && <Text style={styles.title}>{title}</Text>}{toolbar}</> : null}
    >
      <View onLayout={onLayout}>
        <Animated.ScrollView
          horizontal
          persistentScrollbar
          showsHorizontalScrollIndicator={sum > boxW}
          scrollEventThrottle={16}
          onScroll={Animated.event([{ nativeEvent: { contentOffset: { x: scrollX } } }], { useNativeDriver: true })}
          keyboardShouldPersistTaps="handled"
          nestedScrollEnabled
        >
          <View>
            {header}
            {!loading && body}
          </View>
        </Animated.ScrollView>
        {loading ? <ActivityIndicator style={styles.loader} /> : rows.length === 0 && empty ? <View style={styles.empty}>{empty}</View> : null}
      </View>
      {footer}
    </StickyCard>
  );
}

// ---------------------------------------------------------------- headings

// Cells below are memoised (React.memo): a table re-draw skips cells whose
// values didn't change — same look, less work on big pages.
export const HeaderLabel = React.memo(function HeaderLabel({ text }: { text: string }) {
  return <Text style={styles.headText} numberOfLines={2}>{text}</Text>;
});

/**
 * A heading with a 🔍 that turns into a search box — the website's
 * "Lead Name 🔍" / "Member Name 🔍". Stays open while it has text; ✕ clears.
 */
export function HeaderSearch({ label, value, onChange, placeholder, extra }: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  placeholder: string;
  /** More heading icons (the Super Admin's phone-number search). */
  extra?: React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  if (open || value) {
    return (
      <View style={styles.searchBox}>
        <TextInput
          autoFocus={open && !value}
          value={value}
          onChangeText={onChange}
          onBlur={() => { if (!value.trim()) setOpen(false); }}
          placeholder={placeholder}
          placeholderTextColor={colors.textFaint}
          style={styles.searchInput}
          returnKeyType="search"
        />
        <Pressable onPress={() => { onChange(""); setOpen(false); }} hitSlop={10} accessibilityLabel="Close search">
          <X size={14} color={colors.textFaint} />
        </Pressable>
      </View>
    );
  }
  return (
    <View style={styles.headSearch}>
      <Pressable onPress={() => setOpen(true)} hitSlop={6} style={styles.headSearchBtn} accessibilityLabel={`Search ${label}`}>
        <HeaderLabel text={label} />
        <Search size={13} color={colors.textFaint} />
      </Pressable>
      {extra}
    </View>
  );
}

/** The website's DateSortButton heading: normal order → newest first → oldest first → normal. */
export function SortHeader({ label = "Date", dir, onChange }: { label?: string; dir?: "asc" | "desc"; onChange: (d: "asc" | "desc" | undefined) => void }) {
  const next = dir === undefined ? "desc" : dir === "desc" ? "asc" : undefined;
  return (
    <Pressable onPress={() => onChange(next)} hitSlop={8} style={styles.headSearchBtn} accessibilityLabel={`${label}, ${dir === "desc" ? "newest first" : dir === "asc" ? "oldest first" : "normal order"}`}>
      <HeaderLabel text={label} />
      {dir === undefined ? <ArrowUpDown size={12} color={colors.textFaint} />
        : dir === "desc" ? <ArrowDown size={12} color={colors.navy} /> : <ArrowUp size={12} color={colors.navy} />}
    </Pressable>
  );
}

// ---------------------------------------------------------------- toolbar

/** The website's "⚙ Settings" button (SettingsButton.tsx): 105 × 35, radius 6.5. */
export function SettingsButton({ onPress }: { onPress: () => void }) {
  return (
    <Pressable onPress={onPress} style={({ pressed }) => [styles.settingsBtn, pressed && styles.toolPressed]} hitSlop={4} accessibilityLabel="Settings">
      <SlidersHorizontal size={13} color={colors.link} />
      <Text style={styles.settingsText}>Settings</Text>
    </Pressable>
  );
}

/** A square 35 × 35 toolbar icon button (Leads Analytics' download / filter). */
export function IconToolButton({ icon, onPress, disabled, label }: { icon: React.ReactNode; onPress?: () => void; disabled?: boolean; label: string }) {
  return (
    <Pressable onPress={onPress} disabled={disabled} style={({ pressed }) => [styles.iconTool, pressed && styles.toolPressed, disabled && styles.faded]} accessibilityLabel={label}>
      {icon}
    </Pressable>
  );
}

/**
 * The website's Settings drawer: "Columns" with Select All, then every
 * column as a chip — a dark bar on its left when it's shown.
 */
export function ColumnSettingsSheet({ open, onClose, columns, visible, onToggle, onToggleAll }: {
  open: boolean;
  onClose: () => void;
  columns: { key: string; label: string }[];
  visible: Record<string, boolean>;
  onToggle: (key: string) => void;
  onToggleAll: () => void;
}) {
  const insets = useSafeAreaInsets();
  return (
    <Modal visible={open} transparent animationType="fade" onRequestClose={onClose} statusBarTranslucent navigationBarTranslucent>
      <View style={styles.drawerWrap}>
        <Pressable style={styles.drawerShade} onPress={onClose} />
        {/* Starts under the app's top bar and stops above the phone's nav bar, like the website's side panel. */}
        <View style={[styles.drawer, { marginTop: insets.top + 56, marginBottom: insets.bottom + 8, paddingTop: 12, paddingBottom: 16 }]}>
          {/* Website drawer: close button on its own bar, then a big "Settings" title. */}
          <View style={styles.drawerBar}>
            <Pressable onPress={onClose} hitSlop={10} accessibilityLabel="Close"><X size={24} color={colors.textSoft} /></Pressable>
          </View>
          <Text style={styles.drawerTitle}>Settings</Text>
          <View style={styles.drawerRow}>
            <Text style={styles.drawerLabel}>Columns</Text>
            <Pressable onPress={onToggleAll} style={styles.selectAll} hitSlop={6}>
              <View style={styles.selectAllBox}><Minus size={10} color={colors.white} strokeWidth={3} /></View>
              <Text style={styles.selectAllText}>Select All</Text>
            </Pressable>
          </View>
          <ScrollView contentContainerStyle={styles.chips}>
            {columns.map(c => {
              const on = !!visible[c.key];
              return (
                <Pressable key={c.key} onPress={() => onToggle(c.key)} style={[styles.chip, on && styles.chipOn]} accessibilityRole="checkbox" accessibilityState={{ checked: on }}>
                  <Text style={styles.chipText} numberOfLines={1}>{c.label}</Text>
                </Pressable>
              );
            })}
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

// ---------------------------------------------------------------- cells

/** Plain cell text (13.5, slate-700). */
export const CellText = React.memo(function CellText({ children, strong, faint, lines = 2 }: { children: React.ReactNode; strong?: boolean; faint?: boolean; lines?: number }) {
  return <Text style={[styles.cellText, strong && styles.cellStrong, faint && styles.cellFaint]} numberOfLines={lines}>{children}</Text>;
});

/**
 * Status cell: a light-blue pill with ▾ when this person may change it
 * (opens the picker), a grey pill otherwise — the website's phone status cell.
 */
export function StatusPill({ text, editable, onPress }: { text: string; editable: boolean; onPress?: () => void }) {
  if (!editable) {
    return <View style={[styles.pill, styles.pillLocked]}><Text style={[styles.pillText, styles.pillLockedText]} numberOfLines={2}>{text}</Text></View>;
  }
  return (
    <Pressable onPress={onPress} hitSlop={4} style={({ pressed }) => [styles.pill, styles.pillOn, pressed && styles.pillPressed]} accessibilityLabel={`Status ${text}, change`}>
      <Text style={[styles.pillText, styles.pillOnText]} numberOfLines={2}>{text}</Text>
      <ChevronDown size={12} color="#2563EB" strokeWidth={2.5} />
    </Pressable>
  );
}

/** Notes cell (website LeadNoteCell, compact): note icon + the note; taps to edit when allowed. */
export function NoteCell({ note, editable, onPress }: { note?: string | null; editable: boolean; onPress?: () => void }) {
  const body = (
    <>
      <FileText size={15} color="#64748B" style={styles.noteIcon} />
      <Text style={[styles.noteText, !note && styles.cellFaint]} numberOfLines={2}>{note || (editable ? "Add note" : "—")}</Text>
    </>
  );
  return editable
    ? <Pressable onPress={onPress} hitSlop={4} style={styles.note} accessibilityLabel={note ? "Edit note" : "Add note"}>{body}</Pressable>
    : <View style={styles.note}>{body}</View>;
}

/** Next Call Date cell (website NextCallCell): date over time; red "Overdue", amber "Due now". */
export const NextCallCell = React.memo(function NextCallCell({ next }: { next: NextCall | null }) {
  if (!next) return <CellText faint>—</CellText>;
  const tone = next.overdue ? "#DC2626" : next.due ? "#D97706" : undefined;
  return (
    <View>
      {(next.overdue || next.due) && <Text style={[styles.tag, { color: tone }]}>{next.overdue ? "OVERDUE" : "DUE NOW"}</Text>}
      <Text style={[styles.cellText, tone ? { color: tone } : null]} numberOfLines={1}>{formatFollowupDate(next.at)}</Text>
      <Text style={[styles.small, { color: tone ?? colors.textFaint }]} numberOfLines={1}>{formatFollowupTime(next.at)}</Text>
    </View>
  );
}, (a, b) => a.next === b.next || (!!a.next && !!b.next && a.next.at.getTime() === b.next.at.getTime() && a.next.overdue === b.next.overdue && a.next.due === b.next.due));

/** Date cell: date over time (website DateTimeLines). */
export const DateTimeCell = React.memo(function DateTimeCell({ iso }: { iso?: string | null }) {
  const d = iso ? new Date(iso) : null;
  if (!d || isNaN(d.getTime())) return <CellText faint>—</CellText>;
  return (
    <View>
      <Text style={styles.cellText} numberOfLines={1}>{d.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" })}</Text>
      <Text style={[styles.small, { color: colors.textSoft }]} numberOfLines={1}>{d.toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" })}</Text>
    </View>
  );
});

/** Small copy icon (website: Admin only, next to a full phone / email). Copies only. */
export const CopyIcon = React.memo(function CopyIcon({ value, label }: { value: string; label: string }) {
  const [done, setDone] = useState(false);
  return (
    <Pressable
      onPress={async () => { await Clipboard.setStringAsync(value); setDone(true); setTimeout(() => setDone(false), 1500); }}
      hitSlop={10}
      accessibilityLabel={label}
    >
      {done ? <Check size={12} color="#059669" /> : <Copy size={12} color="#94A3B8" />}
    </Pressable>
  );
});

const styles = StyleSheet.create({
  card: { backgroundColor: colors.white, borderRadius: 16, borderWidth: 1, borderColor: CARD_BORDER, overflow: "hidden" },
  title: { fontSize: 15, fontWeight: "700", color: colors.text, paddingHorizontal: 16, paddingVertical: 14, borderBottomWidth: 1, borderBottomColor: HEAD_LINE },
  headRow: { flexDirection: "row", borderBottomWidth: 1, borderBottomColor: HEAD_LINE, backgroundColor: colors.white },
  headCell: { paddingHorizontal: 10, paddingVertical: 12, justifyContent: "center", backgroundColor: colors.white },
  headInner: { flexDirection: "row", alignItems: "center" },
  headText: { fontSize: 11.5, fontWeight: "600", color: HEAD_TEXT, letterSpacing: 0.6, textTransform: "uppercase", flexShrink: 1 },
  stickyBg: { backgroundColor: colors.white },
  edge: { position: "absolute", top: 0, bottom: 0, right: -6, width: 6, backgroundColor: "rgba(15,23,42,0.06)" },
  colLine: { borderLeftWidth: 1, borderLeftColor: ROW_LINE },
  row: { flexDirection: "row", alignItems: "stretch" },
  rowLine: { borderTopWidth: 1, borderTopColor: ROW_LINE },
  cell: { paddingHorizontal: 10, paddingVertical: 14, justifyContent: "center" },
  cellInner: { flexDirection: "row", alignItems: "center" },
  cellBody: { flex: 1, minWidth: 0 },
  checkWrap: { width: CHECK_W, justifyContent: "center" },
  box: { width: 18, height: 18, borderRadius: 4, borderWidth: 1.5, borderColor: "#94A3B8", backgroundColor: colors.white, alignItems: "center", justifyContent: "center" },
  boxOn: { backgroundColor: colors.navy, borderColor: colors.navy },
  after: { borderTopWidth: 1, borderTopColor: ROW_LINE, backgroundColor: colors.white },
  loader: { paddingVertical: 24 },
  empty: { paddingVertical: 28, paddingHorizontal: 16, alignItems: "center" },
  // heading search
  headSearch: { flexDirection: "row", alignItems: "center", gap: 8, flexShrink: 1 },
  headSearchBtn: { flexDirection: "row", alignItems: "center", gap: 5, flexShrink: 1 },
  searchBox: { flex: 1, height: 30, flexDirection: "row", alignItems: "center", gap: 4, borderWidth: 1, borderColor: "#60A5FA", borderRadius: 6, paddingHorizontal: 6, backgroundColor: colors.white },
  searchInput: { flex: 1, fontSize: 12.5, color: colors.text, paddingVertical: 0 },
  // toolbar
  settingsBtn: { height: 35, width: 105, borderRadius: 6.5, borderWidth: 0.5, borderColor: "#000000", backgroundColor: colors.white, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8 },
  settingsText: { fontSize: 12.5, color: colors.text },
  iconTool: { width: 35, height: 35, borderRadius: 12, borderWidth: 1, borderColor: HEAD_LINE, backgroundColor: colors.white, alignItems: "center", justifyContent: "center" },
  toolPressed: { backgroundColor: PRESSED },
  faded: { opacity: 0.4 },
  // Settings drawer (website ui-drawer)
  drawerWrap: { flex: 1, flexDirection: "row", justifyContent: "flex-end" },
  drawerShade: { position: "absolute", left: 0, right: 0, top: 0, bottom: 0, backgroundColor: "rgba(0,0,0,0.2)" },
  drawer: { width: "84%", maxWidth: 380, backgroundColor: colors.white, paddingHorizontal: 20, borderTopLeftRadius: 16, borderBottomLeftRadius: 16, borderWidth: 1, borderRightWidth: 0, borderColor: "#475569", overflow: "hidden" },
  drawerBar: { flexDirection: "row", justifyContent: "flex-end", marginHorizontal: -20, paddingHorizontal: 20, paddingBottom: 16, borderBottomWidth: 1, borderBottomColor: "#E5E7EB" },
  drawerTitle: { fontSize: 20, fontWeight: "700", color: colors.text, marginTop: 28, marginBottom: 24 },
  drawerRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: 20 },
  drawerLabel: { fontSize: 14, fontWeight: "600", color: colors.text },
  selectAll: { flexDirection: "row", alignItems: "center", gap: 6 },
  selectAllBox: { width: 14, height: 14, borderRadius: 3, backgroundColor: "#64748B", alignItems: "center", justifyContent: "center" },
  selectAllText: { fontSize: 12.5, color: "#000000" },
  chips: { flexDirection: "row", flexWrap: "wrap", justifyContent: "space-between", rowGap: 14, paddingBottom: 12 },
  chip: { width: "48%", height: 36, justifyContent: "center", paddingHorizontal: 12, borderWidth: 1, borderColor: "#E5E5E5", borderRadius: 4, backgroundColor: colors.white },
  chipOn: { borderLeftWidth: 3, borderLeftColor: colors.primary, paddingLeft: 10 },
  chipText: { fontSize: 12.5, color: "#000000" },
  // cells
  cellText: { fontSize: 13.5, color: CELL_TEXT },
  cellStrong: { fontWeight: "700", color: colors.text },
  cellFaint: { color: colors.textFaint },
  small: { fontSize: 12 },
  tag: { fontSize: 10, fontWeight: "700", letterSpacing: 0.4 },
  pill: { alignSelf: "flex-start", maxWidth: "100%", flexDirection: "row", alignItems: "center", gap: 4, borderRadius: 12, paddingHorizontal: 9, paddingVertical: 6 },
  pillOn: { backgroundColor: "#EFF6FF" },
  pillPressed: { backgroundColor: "#DBEAFE" },
  pillLocked: { backgroundColor: "#F1F5F9" },
  pillText: { fontSize: 12, fontWeight: "600", flexShrink: 1 },
  pillOnText: { color: "#2563EB" },
  pillLockedText: { color: "#475569" },
  note: { flexDirection: "row", alignItems: "flex-start", gap: 6 },
  noteIcon: { marginTop: 1 },
  noteText: { flex: 1, fontSize: 13, lineHeight: 18, color: CELL_TEXT }
});
