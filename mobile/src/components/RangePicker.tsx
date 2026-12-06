// Phone version of the website's DateRangePicker (components/ui/DateRangePicker.tsx):
// "Date Range  This Week ▾" opens Today / Yesterday / This Week / This Month /
// All Time, plus Custom (a start and an end date). Same preset ranges as the
// website: This Week = last 7 days, This Month = the 1st up to today.
//   Clearable (Call Log): All Time means no range ("All Dates").
//   With allTimeRange (Reports): All Time is that fixed range.
import React, { useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text } from "react-native";
import { Check, ChevronDown, ChevronRight } from "lucide-react-native";
import { toYMD } from "../helpers";
import { colors } from "../theme";
import CenterDialog, { DialogOption } from "./CenterDialog";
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

export default function RangePicker({ value, onChange, emptyLabel = "All Dates", allTimeRange }: {
  value: YmdRange | null;
  onChange: (v: YmdRange | null) => void;
  emptyLabel?: string;
  allTimeRange?: YmdRange;
}) {
  const [open, setOpen] = useState(false);
  const quick = quickRanges(allTimeRange);
  const active = quick.find(q => same(q.range, value))?.label;

  const [customOpen, setCustomOpen] = useState(false);
  const chooseCustom = () => { setOpen(false); setCustomOpen(true); };

  return (
    <>
      <Pressable onPress={() => setOpen(true)} style={styles.button} hitSlop={4}>
        <Text style={styles.buttonText} numberOfLines={1}>
          <Text style={styles.buttonLabel}>Date Range </Text>{rangeLabel(value, emptyLabel, allTimeRange)}
        </Text>
        <ChevronDown size={14} color={colors.textSoft} />
      </Pressable>

      {/* Centred pop-up so every option stays clear of the phone's nav bar. */}
      <CenterDialog open={open} title="Date Range" onClose={() => setOpen(false)}>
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
  list: { flexGrow: 0, paddingVertical: 4 }
});
