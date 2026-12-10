// Phone version of the website's DateRangePicker (components/ui/DateRangePicker.tsx):
// "Date Range  This Week ▾" opens Today / Yesterday / This Week / This Month /
// All Time, plus Custom (a start and an end date). Same preset ranges as the
// website: This Week = last 7 days, This Month = the 1st up to today.
//   Clearable (Call Log): All Time means no range ("All Dates").
//   With allTimeRange (Reports): All Time is that fixed range.
import React, { useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { CalendarDays, Check, ChevronDown, ChevronRight } from "lucide-react-native";
import { toYMD } from "../helpers";
import { colors } from "../theme";
import CenterDialog, { afterDialogCloses, DialogOption } from "./CenterDialog";
import { DateRangeDialog } from "./AppDateTimePickers";

export interface YmdRange { start: string; end: string }

const daysAgo = (n: number) => { const d = new Date(); d.setDate(d.getDate() - n); return toYMD(d); };

function quickRanges(allTimeRange?: YmdRange): { label: string; range: YmdRange | null }[] {
  const today = new Date();
  return [
    { label: "Today", range: { start: daysAgo(0), end: daysAgo(0) } },
    { label: "Yesterday", range: { start: daysAgo(1), end: daysAgo(1) } },
    { label: "This Week", range: { start: daysAgo(6), end: daysAgo(0) } },
    { label: "This Month", range: { start: toYMD(new Date(today.getFullYear(), today.getMonth(), 1)), end: daysAgo(0) } },
    { label: "All Time", range: allTimeRange ?? null }
  ];
}

const same = (a: YmdRange | null, b: YmdRange | null) => a === b || (!!a && !!b && a.start === b.start && a.end === b.end);
const fmt = (ymd: string) => new Date(`${ymd}T00:00:00`).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });

export function rangeLabel(value: YmdRange | null, emptyLabel = "All Dates", allTimeRange?: YmdRange): string {
  const matched = quickRanges(allTimeRange).find(q => q.range && same(q.range, value));
  if (matched) return matched.label;
  if (!value) return emptyLabel;
  return value.start === value.end ? fmt(value.start) : `${fmt(value.start)} To ${fmt(value.end)}`;
}

/** "This Month (01 Dec 2026 To 06 Dec 2026)" — the picked range in full, for the toolbar pop-up. */
function fullRangeLabel(value: YmdRange | null, emptyLabel: string, allTimeRange?: YmdRange): string {
  const label = rangeLabel(value, emptyLabel, allTimeRange);
  if (!value || label === "All Time") return label;
  const dates = value.start === value.end ? fmt(value.start) : `${fmt(value.start)} To ${fmt(value.end)}`;
  return label === dates ? label : `${label} (${dates})`;
}

export default function RangePicker({ value, onChange, emptyLabel = "All Dates", allTimeRange, variant = "pill" }: {
  value: YmdRange | null;
  onChange: (v: YmdRange | null) => void;
  emptyLabel?: string;
  allTimeRange?: YmdRange;
  /**
   * toolbar = the website Reports filter button ("📅 Date Range", label="Date Range"):
   * always reads "Date Range"; the chosen range shows inside the pop-up.
   */
  variant?: "pill" | "toolbar";
}) {
  const [open, setOpen] = useState(false);
  const quick = quickRanges(allTimeRange);
  const active = quick.find(q => same(q.range, value))?.label;

  const [customOpen, setCustomOpen] = useState(false);
  // The calendar opens after the preset list has closed (two pop-ups at once lag on Android).
  const chooseCustom = () => { setOpen(false); afterDialogCloses(() => setCustomOpen(true)); };

  return (
    <>
      {variant === "toolbar" ? (
        <Pressable
          onPress={() => setOpen(true)}
          style={({ pressed }) => [styles.tool, pressed && styles.toolPressed]}
          hitSlop={4}
          accessibilityLabel={`Date Range, ${rangeLabel(value, emptyLabel, allTimeRange)}`}
        >
          <CalendarDays size={16} color={colors.link} />
          <Text style={styles.toolText} numberOfLines={1}>Date Range</Text>
        </Pressable>
      ) : (
        <Pressable onPress={() => setOpen(true)} style={styles.button} hitSlop={4}>
          <Text style={styles.buttonText} numberOfLines={1}>
            <Text style={styles.buttonLabel}>Date Range </Text>{rangeLabel(value, emptyLabel, allTimeRange)}
          </Text>
          <ChevronDown size={14} color={colors.textSoft} />
        </Pressable>
      )}

      {/* Centred pop-up so every option stays clear of the phone's nav bar. */}
      <CenterDialog
        open={open}
        title="Date Range"
        onClose={() => setOpen(false)}
        header={variant === "toolbar" ? (
          <View style={styles.current}>
            <Text style={styles.currentText} numberOfLines={2}>
              <Text style={styles.buttonLabel}>Selected: </Text>{fullRangeLabel(value, emptyLabel, allTimeRange)}
            </Text>
          </View>
        ) : undefined}
      >
        <ScrollView style={styles.list}>
          {quick.map(q => (
            <DialogOption
              key={q.label}
              label={q.label}
              selected={active === q.label}
              onPress={() => { onChange(q.range); setOpen(false); }}
              right={active === q.label ? <Check size={16} color={colors.navy} strokeWidth={2.6} /> : undefined}
            />
          ))}
          <DialogOption
            label="Custom"
            selected={!active && !!value}
            onPress={chooseCustom}
            right={!active && !!value ? <Check size={16} color={colors.navy} strokeWidth={2.6} /> : <ChevronRight size={16} color={colors.textSoft} />}
          />
        </ScrollView>
      </CenterDialog>

      {/* Start then end in one calendar; filters can't look into the future, like the website. */}
      <DateRangeDialog
        open={customOpen}
        value={!active ? value : null}
        max={new Date()}
        onClose={() => setCustomOpen(false)}
        onApply={onChange}
      />
    </>
  );
}

const styles = StyleSheet.create({
  button: { flexDirection: "row", alignItems: "center", gap: 4, borderWidth: 1, borderColor: colors.border, borderRadius: 8, paddingHorizontal: 10, height: 34, backgroundColor: colors.white, maxWidth: 260 },
  buttonText: { fontSize: 12, color: colors.text, fontWeight: "600", flexShrink: 1 },
  buttonLabel: { color: colors.textSoft, fontWeight: "400" },
  list: { flexGrow: 0, paddingVertical: 4 },
  // website Reports toolbar button
  tool: { flexDirection: "row", alignItems: "center", gap: 7, borderWidth: 1, borderColor: "#CBD5E1", borderRadius: 8, paddingHorizontal: 12, height: 40, backgroundColor: colors.white },
  toolPressed: { backgroundColor: "#F8FAFC" },
  toolText: { fontSize: 13, fontWeight: "700", color: colors.text },
  current: { paddingHorizontal: 16, paddingTop: 10, paddingBottom: 4 },
  currentText: { fontSize: 12.5, fontWeight: "600", color: colors.text }
});
