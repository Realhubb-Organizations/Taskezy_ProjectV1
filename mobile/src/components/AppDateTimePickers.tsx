// The app's own date / date-range / time pickers, shown in a CenterDialog.
// They replace Android's built-in (teal) pickers so every picker matches the
// SchedulePicker look: navy selected day, light-tint day circles, ‹ › month
// nav, weekday header; hour chips + a :00–:59 minute grid for times.
// Values in and out are the same strings as before: "YYYY-MM-DD" and "HH:MM" (24h).
import React, { useMemo, useRef, useState } from "react";
import { Pressable, ScrollView, ScrollViewInstance, StyleSheet, Text, View } from "react-native";
import { ChevronLeft, ChevronRight } from "lucide-react-native";
import { toYMD } from "../helpers";
import { colors } from "../theme";
import CenterDialog, { dialogStyles } from "./CenterDialog";

const WEEKDAYS = ["SUN", "MON", "TUE", "WED", "THU", "FRI", "SAT"];
const HOUR_CHIP = 76; // chip width + gap, to scroll the hour row
const pad = (n: number) => String(n).padStart(2, "0");
const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
const firstOfMonth = (d: Date) => new Date(d.getFullYear(), d.getMonth(), 1);
const parseYmd = (s?: string | null) => {
  if (!s) return null;
  const d = new Date(`${s}T00:00:00`);
  return isNaN(d.getTime()) ? null : d;
};
const longDate = (d: Date) => d.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
const hourLabel = (h: number) => new Date(2000, 0, 1, h, 0).toLocaleTimeString("en-IN", { hour: "numeric" });

// Month to open on: the picked day's month, kept inside min / max.
function openingMonth(picked: Date | null, min?: Date, max?: Date) {
  let d = picked ?? new Date();
  if (max && d > max) d = max;
  if (min && d < min) d = min;
  return firstOfMonth(d);
}

/** The month grid shared by the single-date and range pickers. */
function MonthCalendar({ month, setMonth, min, max, isOn, isBetween, onPick }: {
  month: Date;
  setMonth: (d: Date) => void;
  min?: Date;
  max?: Date;
  isOn: (d: Date) => boolean;
  isBetween?: (d: Date) => boolean;
  onPick: (d: Date) => void;
}) {
  const today = startOfDay(new Date());
  const cells = useMemo(() => {
    const first = month.getDay();
    const days = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
    return [...Array(first).fill(null), ...Array.from({ length: days }, (_, i) => new Date(month.getFullYear(), month.getMonth(), i + 1))] as (Date | null)[];
  }, [month]);
  const canGoBack = !min || month > firstOfMonth(min);
  const canGoNext = !max || month < firstOfMonth(max);
  const off = (d: Date) => (!!min && d < startOfDay(min)) || (!!max && d > startOfDay(max));

  return (
    <View style={styles.cal}>
      <View style={styles.monthRow}>
        <Pressable onPress={() => canGoBack && setMonth(new Date(month.getFullYear(), month.getMonth() - 1, 1))} disabled={!canGoBack} style={[styles.navBtn, !canGoBack && styles.navOff]} accessibilityLabel="Previous month">
          <ChevronLeft size={18} color={colors.text} />
        </Pressable>
        <Text style={styles.month}>{month.toLocaleDateString("en-IN", { month: "long", year: "numeric" })}</Text>
        <Pressable onPress={() => canGoNext && setMonth(new Date(month.getFullYear(), month.getMonth() + 1, 1))} disabled={!canGoNext} style={[styles.navBtn, !canGoNext && styles.navOff]} accessibilityLabel="Next month">
          <ChevronRight size={18} color={colors.text} />
        </Pressable>
      </View>
      <View style={styles.grid}>
        {WEEKDAYS.map(w => <Text key={w} style={styles.weekday}>{w}</Text>)}
        {cells.map((d, i) => {
          if (!d) return <View key={`b${i}`} style={styles.cell} />;
          const disabled = off(d);
          const on = isOn(d);
          const between = !on && !!isBetween?.(d);
          const isToday = d.getTime() === today.getTime();
          return (
            <View key={d.toISOString()} style={styles.cell}>
              <Pressable
                disabled={disabled}
                onPress={() => onPick(d)}
                style={[styles.dayBtn, !disabled && styles.dayOpen, between && styles.dayBetween, on && styles.dayOn]}
                accessibilityLabel={d.toDateString()}
                accessibilityState={{ selected: on, disabled }}
              >
                <Text style={[styles.dayText, disabled && styles.dayPast, on && styles.dayTextOn]}>{d.getDate()}</Text>
              </Pressable>
              {isToday && !on && <View style={styles.todayDot} />}
            </View>
          );
        })}
      </View>
    </View>
  );
}

/** One date. Tapping a day picks it and closes. Value / result: "YYYY-MM-DD". */
export function DatePickerDialog({ open, title, value, min, max, onClose, onPick }: {
  open: boolean;
  title: string;
  value: string;
  min?: Date;
  max?: Date;
  onClose: () => void;
  onPick: (ymd: string) => void;
}) {
  const picked = parseYmd(value);
  const [month, setMonth] = useState(() => openingMonth(picked, min, max));
  // Re-open on the picked month each time (reset while rendering, not in an effect).
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) setMonth(openingMonth(picked, min, max));
  }
  return (
    <CenterDialog open={open} title={title} onClose={onClose}>
      <ScrollView style={styles.scroll} contentContainerStyle={styles.body}>
        <MonthCalendar
          month={month}
          setMonth={setMonth}
          min={min}
          max={max}
          isOn={d => !!picked && d.getTime() === startOfDay(picked).getTime()}
          onPick={d => { onPick(toYMD(d)); onClose(); }}
        />
      </ScrollView>
    </CenterDialog>
  );
}

/** A start and an end date in one dialog, with Clear / Apply. */
export function DateRangeDialog({ open, title = "Custom Range", value, min, max, onClose, onApply }: {
  open: boolean;
  title?: string;
  value: { start: string; end: string } | null;
  min?: Date;
  max?: Date;
  onClose: () => void;
  onApply: (r: { start: string; end: string }) => void;
}) {
  const [start, setStart] = useState<Date | null>(null);
  const [end, setEnd] = useState<Date | null>(null);
  const [month, setMonth] = useState(() => openingMonth(parseYmd(value?.start), min, max));
  // Each time it opens, start from the current range.
  const [wasOpen, setWasOpen] = useState(false);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      const s = parseYmd(value?.start);
      setStart(s);
      setEnd(parseYmd(value?.end));
      setMonth(openingMonth(s, min, max));
    }
  }

  // First tap = start, second tap = end (an earlier day restarts the range).
  const pick = (d: Date) => {
    if (!start || end || d < start) { setStart(d); setEnd(null); return; }
    setEnd(d);
  };
  const apply = () => {
    if (!start) return;
    onApply({ start: toYMD(start), end: toYMD(end ?? start) });
    onClose();
  };
  const t = (d: Date) => d.getTime();

  return (
    <CenterDialog
      open={open}
      title={title}
      onClose={onClose}
      footer={
        <View style={dialogStyles.footer}>
          <Pressable onPress={() => { setStart(null); setEnd(null); }} style={dialogStyles.btnGhost}>
            <Text style={dialogStyles.btnGhostText}>Clear</Text>
          </Pressable>
          <Pressable onPress={apply} disabled={!start} style={[dialogStyles.btnPrimary, !start && dialogStyles.disabled]}>
            <Text style={dialogStyles.btnPrimaryText}>Apply</Text>
          </Pressable>
        </View>
      }
    >
      <ScrollView style={styles.scroll} contentContainerStyle={styles.body}>
        <View style={styles.rangeRow}>
          <View style={[styles.rangeBox, !start && styles.rangeBoxActive]}>
            <Text style={styles.rangeLabel}>Start date</Text>
            <Text style={[styles.rangeValue, !start && styles.rangeEmpty]}>{start ? longDate(start) : "Select"}</Text>
          </View>
          <View style={[styles.rangeBox, !!start && !end && styles.rangeBoxActive]}>
            <Text style={styles.rangeLabel}>End date</Text>
            <Text style={[styles.rangeValue, !end && styles.rangeEmpty]}>{end ? longDate(end) : "Select"}</Text>
          </View>
        </View>
        <MonthCalendar
          month={month}
          setMonth={setMonth}
          min={min}
          max={max}
          isOn={d => (!!start && t(d) === t(start)) || (!!end && t(d) === t(end))}
          isBetween={d => !!start && !!end && t(d) > t(start) && t(d) < t(end)}
          onPick={pick}
        />
      </ScrollView>
    </CenterDialog>
  );
}

/** A time: hour chips (12-hour labels) + every minute :00–:59. Value / result: "HH:MM" (24h). */
export function TimePickerDialog({ open, title = "Select Time", value, fallback = "10:00", onClose, onPick }: {
  open: boolean;
  title?: string;
  value: string;
  /** Pre-selected when there's no value yet. */
  fallback?: string;
  onClose: () => void;
  onPick: (hhmm: string) => void;
}) {
  const split = (s: string) => {
    const [h, m] = (s || fallback).split(":").map(Number);
    return { h: Number.isFinite(h) ? Math.min(23, Math.max(0, h)) : 10, m: Number.isFinite(m) ? Math.min(59, Math.max(0, m)) : 0 };
  };
  const [hour, setHour] = useState(() => split(value).h);
  const [minute, setMinute] = useState(() => split(value).m);
  const hourScroll = useRef<ScrollViewInstance>(null);
  // Each time it opens, start from the current value.
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      const v = split(value);
      setHour(v.h);
      setMinute(v.m);
    }
  }
  const shown = new Date(2000, 0, 1, hour, minute).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" });

  return (
    <CenterDialog
      open={open}
      title={title}
      onClose={onClose}
      footer={
        <View style={dialogStyles.footer}>
          <Pressable onPress={onClose} style={dialogStyles.btnGhost}>
            <Text style={dialogStyles.btnGhostText}>Cancel</Text>
          </Pressable>
          <Pressable onPress={() => { onPick(`${pad(hour)}:${pad(minute)}`); onClose(); }} style={dialogStyles.btnPrimary}>
            <Text style={dialogStyles.btnPrimaryText}>OK</Text>
          </Pressable>
        </View>
      }
    >
      <ScrollView style={styles.scroll} contentContainerStyle={styles.body}>
        <Text style={styles.timeShown}>{shown}</Text>
        <Text style={styles.stepLabel}>Hour</Text>
        <ScrollView
          ref={hourScroll}
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.hourRow}
          onContentSizeChange={() => hourScroll.current?.scrollTo({ x: Math.max(0, hour * HOUR_CHIP - 8), animated: false })}
        >
          {Array.from({ length: 24 }, (_, h) => h).map(h => {
            const on = hour === h;
            return (
              <Pressable key={h} onPress={() => setHour(h)} style={[styles.hourChip, on && styles.slotOn]} accessibilityState={{ selected: on }}>
                <Text style={[styles.slotText, on && styles.slotTextOn]}>{hourLabel(h)}</Text>
              </Pressable>
            );
          })}
        </ScrollView>
        <Text style={styles.stepLabel}>Minute</Text>
        <View style={styles.minutes}>
          {Array.from({ length: 60 }, (_, m) => m).map(m => {
            const on = minute === m;
            return (
              <Pressable key={m} onPress={() => setMinute(m)} style={[styles.minuteCell, styles.minute, on && styles.slotOn]} accessibilityState={{ selected: on }}>
                <Text style={[styles.minuteText, on && styles.slotTextOn]}>:{pad(m)}</Text>
              </Pressable>
            );
          })}
        </View>
      </ScrollView>
    </CenterDialog>
  );
}

const styles = StyleSheet.create({
  scroll: { flexGrow: 0 },
  body: { padding: 16, gap: 12 },
  cal: { gap: 12 },
  monthRow: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 18 },
  navBtn: { width: 38, height: 38, borderRadius: 19, backgroundColor: colors.tint, alignItems: "center", justifyContent: "center" },
  navOff: { opacity: 0.35 },
  month: { fontSize: 16, fontWeight: "700", color: colors.text, minWidth: 150, textAlign: "center" },
  grid: { flexDirection: "row", flexWrap: "wrap" },
  weekday: { width: "14.285%", textAlign: "center", fontSize: 11, fontWeight: "600", color: colors.textSoft, paddingVertical: 6 },
  cell: { width: "14.285%", alignItems: "center", paddingVertical: 3 },
  dayBtn: { width: 40, height: 40, borderRadius: 20, alignItems: "center", justifyContent: "center" },
  dayOpen: { backgroundColor: colors.tint },
  dayBetween: { backgroundColor: colors.tintBorder },
  dayOn: { backgroundColor: colors.navy },
  dayText: { fontSize: 14.5, fontWeight: "600", color: colors.navy },
  dayPast: { color: "#CBD5E1", fontWeight: "400" },
  dayTextOn: { color: colors.white, fontWeight: "700" },
  todayDot: { position: "absolute", bottom: 0, width: 5, height: 5, borderRadius: 3, backgroundColor: colors.navy },
  rangeRow: { flexDirection: "row", gap: 10 },
  rangeBox: { flex: 1, borderWidth: 1, borderColor: colors.border, borderRadius: 10, paddingHorizontal: 10, paddingVertical: 8, gap: 2 },
  rangeBoxActive: { borderColor: colors.navy },
  rangeLabel: { fontSize: 11, fontWeight: "600", color: colors.textSoft },
  rangeValue: { fontSize: 13.5, fontWeight: "600", color: colors.text },
  rangeEmpty: { color: colors.textFaint, fontWeight: "400" },
  timeShown: { fontSize: 20, fontWeight: "700", color: colors.navy, textAlign: "center" },
  stepLabel: { fontSize: 12, fontWeight: "700", color: colors.textSoft, letterSpacing: 0.3 },
  hourRow: { gap: 8, paddingRight: 8 },
  hourChip: { width: 68, height: 40, borderRadius: 10, backgroundColor: colors.tint, alignItems: "center", justifyContent: "center" },
  minutes: { flexDirection: "row", flexWrap: "wrap", rowGap: 8 },
  minuteCell: { width: "16.666%", height: 38, paddingHorizontal: 3 },
  minute: { borderRadius: 9, backgroundColor: colors.tint, alignItems: "center", justifyContent: "center", borderWidth: 3, borderColor: colors.white },
  minuteText: { fontSize: 13, fontWeight: "600", color: colors.navy },
  slotOn: { backgroundColor: colors.navy },
  slotText: { fontSize: 13.5, fontWeight: "600", color: colors.navy },
  slotTextOn: { color: colors.white }
});
