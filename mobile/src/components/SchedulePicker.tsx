// Calendly-style picker: a month calendar, then the hour, then the exact
// minute (:00–:59). Any minute can be picked. Minutes within 5 minutes of a
// call the agent already has are greyed out — the website's clash rule, shown
// up front. Hours outside 9 AM – 9 PM still work (the sheet shows the warning).
import React, { useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, ScrollViewInstance, StyleSheet, Text, View } from "react-native";
import { Check, ChevronDown, ChevronLeft, ChevronRight, ChevronUp } from "lucide-react-native";
import { apiListFollowupsPage } from "../api";
import { toYMD } from "../helpers";
import { colors } from "../theme";

const WEEKDAYS = ["SUN", "MON", "TUE", "WED", "THU", "FRI", "SAT"];
const HOUR_CHIP = 76; // chip width + gap, to scroll the hour row to 9 AM
const CLASH_MS = 5 * 60 * 1000;
const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate());

export interface PickedTime { date: Date; hour: number; minute: number }

export default function SchedulePicker({ agentId, leadId, value, onChange }: {
  agentId: string | null;
  leadId: string;
  value: PickedTime | null;
  onChange: (v: PickedTime | null) => void;
}) {
  const today = startOfDay(new Date());
  const [month, setMonth] = useState(new Date(today.getFullYear(), today.getMonth(), 1));
  const [day, setDay] = useState<Date | null>(value ? startOfDay(value.date) : null);
  const [bookedCalls, setBookedCalls] = useState<{ at: number; name: string }[]>([]);
  const booked = useMemo(() => bookedCalls.map(b => b.at), [bookedCalls]);
  const [loading, setLoading] = useState(false);

  // The agent's upcoming calls that day (other leads), for "Booked" slots.
  useEffect(() => {
    if (!day || !agentId) { setBookedCalls([]); return; }
    let cancelled = false;
    setLoading(true);
    const d = toYMD(day);
    apiListFollowupsPage(1, 100, { assignedToId: [agentId], status: ["UPCOMING"], dateFrom: d, dateTo: d })
      .then(r => { if (!cancelled) setBookedCalls(r.rows.filter(x => x.lead_id !== leadId).map(x => ({ at: new Date(x.scheduled_at).getTime(), name: x.lead_name })).sort((a, b) => a.at - b.at)); })
      .catch(() => { if (!cancelled) setBookedCalls([]); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [day, agentId, leadId]);

  // Month grid with blanks before the 1st.
  const cells = useMemo(() => {
    const first = month.getDay();
    const days = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
    return [...Array(first).fill(null), ...Array.from({ length: days }, (_, i) => new Date(month.getFullYear(), month.getMonth(), i + 1))] as (Date | null)[];
  }, [month]);
  const canGoBack = month > new Date(today.getFullYear(), today.getMonth(), 1);

  const [hour, setHour] = useState<number | null>(value ? value.hour : null);
  const [showBooked, setShowBooked] = useState(false);
  useEffect(() => setShowBooked(false), [day]);
  const hourScroll = useRef<ScrollViewInstance>(null);
  useEffect(() => { if (value) setHour(value.hour); }, [value]);

  const isPast = (h: number, m: number) => !!day && new Date(day.getFullYear(), day.getMonth(), day.getDate(), h, m).getTime() <= Date.now();
  const isBooked = (h: number, m: number) => {
    if (!day) return false;
    const at = new Date(day.getFullYear(), day.getMonth(), day.getDate(), h, m).getTime();
    return booked.some(b => Math.abs(b - at) < CLASH_MS);
  };
  // Hours that still have at least one future minute.
  const hours = useMemo(() => (day ? Array.from({ length: 24 }, (_, h) => h).filter(h => !isPast(h, 59)) : []),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [day]);
  const hasBooking = (h: number) => bookedCalls.some(b => new Date(b.at).getHours() === h);
  const timeLabel = (ms: number) => new Date(ms).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" });
  const hourLabel = (h: number) => new Date(2000, 0, 1, h, 0).toLocaleTimeString("en-IN", { hour: "numeric" });
  const isPicked = (h: number, m: number) => !!value && !!day && value.hour === h && value.minute === m && startOfDay(value.date).getTime() === day.getTime();
  const pick = (h: number, m: number) => day && onChange({ date: day, hour: h, minute: m });

  return (
    <View style={styles.wrap}>
      <View style={styles.monthRow}>
        <Pressable onPress={() => canGoBack && setMonth(new Date(month.getFullYear(), month.getMonth() - 1, 1))} disabled={!canGoBack} style={[styles.navBtn, !canGoBack && styles.navOff]} accessibilityLabel="Previous month">
          <ChevronLeft size={18} color={colors.text} />
        </Pressable>
        <Text style={styles.month}>{month.toLocaleDateString("en-IN", { month: "long", year: "numeric" })}</Text>
        <Pressable onPress={() => setMonth(new Date(month.getFullYear(), month.getMonth() + 1, 1))} style={styles.navBtn} accessibilityLabel="Next month">
          <ChevronRight size={18} color={colors.text} />
        </Pressable>
      </View>

      <View style={styles.grid}>
        {WEEKDAYS.map(w => <Text key={w} style={styles.weekday}>{w}</Text>)}
        {cells.map((d, i) => {
          if (!d) return <View key={`b${i}`} style={styles.cell} />;
          const past = d < today;
          const on = !!day && d.getTime() === day.getTime();
          const isToday = d.getTime() === today.getTime();
          return (
            <View key={d.toISOString()} style={styles.cell}>
              <Pressable
                disabled={past}
                onPress={() => { setDay(d); if (value && startOfDay(value.date).getTime() !== d.getTime()) onChange(null); }}
                style={[styles.dayBtn, !past && styles.dayOpen, on && styles.dayOn]}
                accessibilityLabel={d.toDateString()}
              >
                <Text style={[styles.dayText, past && styles.dayPast, on && styles.dayTextOn]}>{d.getDate()}</Text>
              </Pressable>
              {isToday && !on && <View style={styles.todayDot} />}
            </View>
          );
        })}
      </View>

      {day && (
        <View style={styles.slotsWrap}>
          <Text style={styles.slotsTitle}>{day.toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "long" })}</Text>
          {/* Just a small yellow pill; tap it to see which calls are booked. */}
          {!loading && bookedCalls.length > 0 && (
            <Pressable onPress={() => setShowBooked(v => !v)} style={styles.bookedPill} accessibilityLabel="Show booked calls">
              <View style={styles.bookedDot} />
              <Text style={styles.bookedPillText}>{bookedCalls.length} booked call{bookedCalls.length === 1 ? "" : "s"}</Text>
              {showBooked ? <ChevronUp size={14} color="#92400E" /> : <ChevronDown size={14} color="#92400E" />}
            </Pressable>
          )}
          {!loading && showBooked && bookedCalls.length > 0 && (
            <View style={styles.bookedBox}>
              {bookedCalls.map(b => (
                <View key={`${b.at}-${b.name}`} style={styles.bookedRow}>
                  <View style={styles.bookedDot} />
                  <Text style={styles.bookedTime}>{timeLabel(b.at)}</Text>
                  <Text style={styles.bookedName} numberOfLines={1}>{b.name}</Text>
                </View>
              ))}
            </View>
          )}
          {loading ? <ActivityIndicator style={styles.loader} /> : hours.length === 0 ? (
            <Text style={styles.muted}>No times left on this day.</Text>
          ) : (
            <>
              <Text style={styles.stepLabel}>Hour</Text>
              <ScrollView
                ref={hourScroll}
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.hourRow}
                onContentSizeChange={() => {
                  // Open on 9 AM (or the first hour left today).
                  const idx = Math.max(0, hours.indexOf(hour ?? Math.max(9, hours[0])));
                  hourScroll.current?.scrollTo({ x: Math.max(0, idx * HOUR_CHIP - 8), animated: false });
                }}
              >
                {hours.map(h => {
                  const on = hour === h;
                  const outside = h < 9 || h >= 21;
                  return (
                    <Pressable key={h} onPress={() => { setHour(h); if (value && value.hour !== h) onChange(null); }} style={[styles.hourChip, outside && styles.hourOutside, on && styles.slotOn]}>
                      <Text style={[styles.slotText, outside && styles.textOutside, on && styles.slotTextOn]}>{hourLabel(h)}</Text>
                      {hasBooking(h) && <View style={[styles.hourDot, on && styles.hourDotOn]} />}
                    </Pressable>
                  );
                })}
              </ScrollView>
              {hour !== null && (
                <>
                  <Text style={styles.stepLabel}>Minute</Text>
                  <View style={styles.minutes}>
                    {Array.from({ length: 60 }, (_, m) => m).map(m => {
                      const past = isPast(hour, m);
                      const taken = isBooked(hour, m);
                      const on = isPicked(hour, m);
                      if (past) return <View key={m} style={styles.minuteCell} />;
                      return (
                        <Pressable key={m} disabled={taken} onPress={() => pick(hour, m)} style={[styles.minuteCell, styles.minute, taken && styles.slotBooked, on && styles.slotOn]}
                          accessibilityLabel={taken ? `${hourLabel(hour)} :${String(m).padStart(2, "0")} booked` : undefined}>
                          <Text style={[styles.minuteText, taken && styles.slotTextBooked, on && styles.slotTextOn]}>:{String(m).padStart(2, "0")}</Text>
                        </Pressable>
                      );
                    })}
                  </View>
                  {bookedCalls.some(b => new Date(b.at).getHours() === hour || Math.abs(new Date(b.at).getHours() - hour) === 1) && <Text style={styles.hint}>Greyed-out minutes are within 5 minutes of a booked call.</Text>}
                </>
              )}
            </>
          )}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: 12 },
  monthRow: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 18 },
  navBtn: { width: 38, height: 38, borderRadius: 19, backgroundColor: colors.tint, alignItems: "center", justifyContent: "center" },
  navOff: { opacity: 0.35 },
  month: { fontSize: 16, fontWeight: "700", color: colors.text, minWidth: 150, textAlign: "center" },
  grid: { flexDirection: "row", flexWrap: "wrap" },
  weekday: { width: "14.285%", textAlign: "center", fontSize: 11, fontWeight: "600", color: colors.textSoft, paddingVertical: 6 },
  cell: { width: "14.285%", alignItems: "center", paddingVertical: 3 },
  dayBtn: { width: 40, height: 40, borderRadius: 20, alignItems: "center", justifyContent: "center" },
  dayOpen: { backgroundColor: colors.tint },
  dayOn: { backgroundColor: colors.navy },
  dayText: { fontSize: 14.5, fontWeight: "600", color: colors.navy },
  dayPast: { color: "#CBD5E1", fontWeight: "400" },
  dayTextOn: { color: colors.white, fontWeight: "700" },
  todayDot: { position: "absolute", bottom: 0, width: 5, height: 5, borderRadius: 3, backgroundColor: colors.navy },
  slotsWrap: { gap: 10, borderTopWidth: 1, borderTopColor: "#EDEFF3", paddingTop: 12 },
  slotsTitle: { fontSize: 14, fontWeight: "700", color: colors.text },
  loader: { paddingVertical: 12 },
  muted: { fontSize: 13, color: colors.textFaint },
  stepLabel: { fontSize: 12, fontWeight: "700", color: colors.textSoft, letterSpacing: 0.3 },
  hourRow: { gap: 8, paddingRight: 8 },
  hourChip: { width: 68, height: 40, borderRadius: 10, backgroundColor: colors.tint, alignItems: "center", justifyContent: "center" },
  hourOutside: { backgroundColor: "#F8FAFC", borderWidth: 1, borderColor: "#E2E8F0" },
  textOutside: { color: colors.textSoft },
  minutes: { flexDirection: "row", flexWrap: "wrap", rowGap: 8 },
  minuteCell: { width: "16.666%", height: 38, paddingHorizontal: 3 },
  minute: { borderRadius: 9, backgroundColor: colors.tint, alignItems: "center", justifyContent: "center", borderWidth: 3, borderColor: colors.white },
  minuteText: { fontSize: 13, fontWeight: "600", color: colors.navy },
  hint: { fontSize: 11.5, color: colors.textFaint },
  hourDot: { position: "absolute", top: 6, right: 8, width: 6, height: 6, borderRadius: 3, backgroundColor: "#F59E0B" },
  hourDotOn: { backgroundColor: "#FCD34D" },
  bookedBox: { backgroundColor: "#FFFBEB", borderWidth: 1, borderColor: "#FDE68A", borderRadius: 12, padding: 12, gap: 6 },
  bookedPill: { alignSelf: "flex-start", height: 30, paddingHorizontal: 12, borderRadius: 15, backgroundColor: "#FFFBEB", borderWidth: 1, borderColor: "#FDE68A", flexDirection: "row", alignItems: "center", gap: 6 },
  bookedPillText: { fontSize: 12.5, fontWeight: "700", color: "#92400E" },
  bookedRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  bookedDot: { width: 6, height: 6, borderRadius: 3, backgroundColor: "#F59E0B" },
  bookedTime: { width: 70, fontSize: 13, fontWeight: "700", color: colors.text },
  bookedName: { flex: 1, fontSize: 13, color: colors.textMid },
  slotOn: { backgroundColor: colors.navy },
  slotBooked: { backgroundColor: "#F1F5F9" },
  slotText: { fontSize: 13.5, fontWeight: "600", color: colors.navy },
  slotTextOn: { color: colors.white },
  slotTextBooked: { color: colors.textFaint, fontWeight: "500" },

});
