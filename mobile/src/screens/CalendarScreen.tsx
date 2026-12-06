// Phone version of the website's CRM Calendar (crm/calendar/page.tsx).
// Same data and look rules:
//   - Only the month on screen is fetched (GET /calendar-events with that
//     month's dateFrom/dateTo, up to 500), CRM events only.
//   - Dots on each day coloured by type (max 3, then "+n"); the legend on top.
//   - Tapping a day lists its events, sorted by time; an event with a lead
//     opens that lead.
// The website's CRM Calendar has no add / edit, so neither does this.
// (The Admin "Global Operations Calendar" also shows HRMS / Finance events —
// not part of the CRM app.)
import React, { useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from "react-native";
import { ChevronLeft, ChevronRight } from "lucide-react-native";
import { apiListCalendarEventsPage, CalendarEvent, mapCalendarEvent } from "../apiCalendar";
import { SessionUser, toYMD } from "../helpers";
import WebIcon from "../components/WebIcon";
import Pager, { DEFAULT_PAGE_SIZE, usePagination } from "../components/Pager";
import LoadError from "../components/LoadError";
import { colors } from "../theme";

// Website TYPE_META colours (Tailwind blue/amber/emerald/purple-500).
const TYPE_META: Record<string, { label: string; color: string }> = {
  SITE_VISIT: { label: "Site Visit", color: "#3B82F6" },
  FOLLOWUP: { label: "Follow-up", color: "#F59E0B" },
  BOOKING: { label: "Booking", color: "#10B981" },
  EOI: { label: "EOI", color: "#A855F7" }
};
const OTHER_COLOR = "#94A3B8";
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

function monthBounds(cursor: Date): { dateFrom: string; dateTo: string } {
  return {
    dateFrom: toYMD(new Date(cursor.getFullYear(), cursor.getMonth(), 1)),
    dateTo: toYMD(new Date(cursor.getFullYear(), cursor.getMonth() + 1, 0))
  };
}

export default function CalendarScreen({ onOpenLead, refreshKey = 0 }: {
  user: SessionUser;
  onOpenLead: (id: string) => void;
  /** Bumped on live server changes / coming back to the app: reload quietly (same month and day). */
  refreshKey?: number;
}) {
  const todayKey = toYMD(new Date());
  const [selectedDate, setSelectedDate] = useState(todayKey);
  const [cursor, setCursor] = useState(() => new Date());
  const [events, setEvents] = useState<CalendarEvent[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [nonce, setNonce] = useState(0);
  const [loadError, setLoadError] = useState("");

  const year = cursor.getFullYear();
  const month = cursor.getMonth();

  const lastLive = useRef(refreshKey);
  useEffect(() => {
    let cancelled = false;
    const quiet = lastLive.current !== refreshKey;
    lastLive.current = refreshKey;
    if (!quiet) { setLoading(true); setLoadError(""); }
    apiListCalendarEventsPage(1, 500, monthBounds(new Date(year, month, 1)))
      .then(r => { if (!cancelled) { setEvents(r.rows.map(mapCalendarEvent).filter(e => e.system === "CRM")); setLoadError(""); } })
      .catch(err => { if (!cancelled && !quiet) setLoadError(err instanceof Error ? err.message : "Could not load the calendar."); }) // keep what's showing
      .finally(() => { if (!cancelled) { setLoading(false); setRefreshing(false); } });
    return () => { cancelled = true; };
  }, [year, month, nonce, refreshKey]);


  const byDate = useMemo(() => {
    const m: Record<string, CalendarEvent[]> = {};
    events.forEach(e => { (m[e.date] ||= []).push(e); });
    return m;
  }, [events]);

  const cells = useMemo(() => {
    const blanks = new Date(year, month, 1).getDay();
    const days = new Date(year, month + 1, 0).getDate();
    return [...Array(blanks).fill(null), ...Array.from({ length: days }, (_, i) => i + 1)] as (number | null)[];
  }, [year, month]);

  const dayEvents = useMemo(
    () => (byDate[selectedDate] || []).slice().sort((a, b) => (a.time || "").localeCompare(b.time || "")),
    [byDate, selectedDate]
  );
  // Website: usePagination(dayEvents, …, selectedDate) — back to page 1 on a new day. Starts at 5 rows (user's choice).
  const dayPg = usePagination(dayEvents, DEFAULT_PAGE_SIZE, selectedDate);

  // A new month selects its 1st (or today, in the current month) so the day list matches the grid.
  const goMonth = (delta: number) => {
    const first = new Date(year, month + delta, 1);
    setCursor(first);
    const now = new Date();
    setSelectedDate(first.getFullYear() === now.getFullYear() && first.getMonth() === now.getMonth() ? toYMD(now) : toYMD(first));
  };

  const monthLabel = cursor.toLocaleDateString("en-US", { month: "long", year: "numeric" });
  const dayLabel = new Date(`${selectedDate}T00:00:00`).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });

  return (
    <ScrollView
      style={styles.page}
      contentContainerStyle={styles.content}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); setNonce(n => n + 1); }} />}
    >
      <Text style={styles.desc}>Site visits, follow-up callbacks, bookings, and EOI submissions across the pipeline.</Text>

      <View style={styles.legend}>
        {Object.entries(TYPE_META).map(([key, m]) => (
          <View key={key} style={styles.legendItem}>
            <View style={[styles.legendDot, { backgroundColor: m.color }]} />
            <Text style={styles.legendText}>{m.label}</Text>
          </View>
        ))}
      </View>

      <View style={styles.card}>
        <View style={styles.monthHead}>
          <Text style={styles.monthLabel}>{monthLabel}</Text>
          <View style={styles.monthBtns}>
            <Pressable onPress={() => goMonth(-1)} style={styles.iconBtn} accessibilityLabel="Previous month">
              <ChevronLeft size={18} color={colors.textMid} />
            </Pressable>
            <Pressable onPress={() => { setCursor(new Date()); setSelectedDate(todayKey); }} style={styles.todayBtn}>
              <Text style={styles.todayText}>Today</Text>
            </Pressable>
            <Pressable onPress={() => goMonth(1)} style={styles.iconBtn} accessibilityLabel="Next month">
              <ChevronRight size={18} color={colors.textMid} />
            </Pressable>
          </View>
        </View>

        <View style={styles.grid}>
          {WEEKDAYS.map(w => <Text key={w} style={styles.weekday}>{w}</Text>)}
          {cells.map((d, idx) => {
            if (d === null) return <View key={`b${idx}`} style={styles.cell} />;
            const key = toYMD(new Date(year, month, d));
            const list = byDate[key] || [];
            const isToday = key === todayKey;
            const isSelected = key === selectedDate;
            return (
              <Pressable key={key} onPress={() => setSelectedDate(key)} style={styles.cell}>
                <View style={[styles.dayInner, isSelected && styles.daySelected]}>
                  <View style={[styles.num, isToday && styles.numToday]}>
                    <Text style={[styles.numText, isToday && styles.numTextToday]}>{d}</Text>
                  </View>
                  <View style={styles.dots}>
                    {list.slice(0, 3).map(e => (
                      <View key={e.id} style={[styles.dot, { backgroundColor: TYPE_META[e.type]?.color ?? OTHER_COLOR }]} />
                    ))}
                    {list.length > 3 && <Text style={styles.more}>+{list.length - 3}</Text>}
                  </View>
                </View>
              </Pressable>
            );
          })}
        </View>
      </View>

      <View style={styles.card}>
        <Text style={styles.dayTitle}>{dayLabel}</Text>
        {loading && dayEvents.length === 0 ? (
          <ActivityIndicator style={styles.loader} color={colors.primary} />
        ) : dayEvents.length === 0 && loadError ? (
          <LoadError message={loadError} onRetry={() => setNonce(n => n + 1)} />
        ) : dayEvents.length === 0 ? (
          <Text style={styles.empty}>No scheduled activity on this date.</Text>
        ) : (
          <View>
            {dayPg.pageRows.map((e, i, arr) => {
              const meta = TYPE_META[e.type] || TYPE_META.FOLLOWUP;
              const leadId = e.leadId;
              return (
                <Pressable
                  key={e.id}
                  disabled={!leadId}
                  onPress={() => leadId && onOpenLead(leadId)}
                  style={({ pressed }) => [styles.event, i < arr.length - 1 && styles.eventLine, pressed && !!leadId && styles.pressed]}
                >
                  <View style={[styles.bar, { backgroundColor: meta.color }]} />
                  <View style={styles.eventBody}>
                    <View style={styles.eventTop}>
                      <Text style={styles.eventTitle} numberOfLines={2}>{e.title}</Text>
                      {!!e.time && <Text style={styles.eventTime}>{e.time}</Text>}
                    </View>
                    <Text style={styles.eventKind}>{meta.label}</Text>
                    {!!e.description && <Text style={styles.eventDesc}>{e.description}</Text>}
                    {!!e.createdBy && (
                      <View style={styles.byLine}>
                        <WebIcon name="agent" size={13} />
                        <Text style={styles.by}>Added by {e.createdBy}</Text>
                      </View>
                    )}
                  </View>
                </Pressable>
              );
            })}
            <View style={styles.dayPager}><Pager {...dayPg.pagerProps} rowLabel="Event" /></View>
          </View>
        )}
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.page },
  content: { padding: 16, gap: 12, paddingBottom: 32 },
  desc: { fontSize: 13, color: colors.textSoft, lineHeight: 18 },
  legend: { flexDirection: "row", flexWrap: "wrap", gap: 14 },
  legendItem: { flexDirection: "row", alignItems: "center", gap: 6 },
  legendDot: { width: 8, height: 8, borderRadius: 4 },
  legendText: { fontSize: 12, color: "#475569", fontWeight: "600" },
  card: { backgroundColor: colors.white, borderRadius: 16, borderWidth: 1, borderColor: "#EDEFF3", padding: 14, gap: 10 },
  monthHead: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  monthLabel: { fontSize: 16, fontWeight: "700", color: colors.text },
  monthBtns: { flexDirection: "row", alignItems: "center", gap: 6 },
  iconBtn: { width: 36, height: 36, borderRadius: 9, alignItems: "center", justifyContent: "center" },
  todayBtn: { height: 36, paddingHorizontal: 12, borderRadius: 9, borderWidth: 1, borderColor: colors.border, justifyContent: "center" },
  todayText: { fontSize: 12.5, fontWeight: "600", color: colors.text },
  grid: { flexDirection: "row", flexWrap: "wrap" },
  weekday: { width: "14.2857%", textAlign: "center", fontSize: 11, fontWeight: "600", color: colors.textSoft, paddingBottom: 6 },
  cell: { width: "14.2857%", height: 48, padding: 2 },
  dayInner: { flex: 1, alignItems: "center", paddingTop: 2, gap: 3, borderRadius: 10 },
  daySelected: { backgroundColor: colors.activeCard },
  num: { width: 28, height: 28, borderRadius: 14, alignItems: "center", justifyContent: "center" },
  numToday: { backgroundColor: colors.navy },
  numText: { fontSize: 13, fontWeight: "500", color: colors.text },
  numTextToday: { color: colors.white, fontWeight: "700" },
  dots: { flexDirection: "row", alignItems: "center", gap: 3, height: 8 },
  dot: { width: 5, height: 5, borderRadius: 3 },
  more: { fontSize: 8, fontWeight: "700", color: colors.textFaint },
  dayTitle: { fontSize: 15, fontWeight: "700", color: colors.text, paddingBottom: 8, borderBottomWidth: 1, borderBottomColor: "#F1F5F9" },
  loader: { paddingVertical: 20 },
  empty: { fontSize: 12.5, color: colors.textFaint, fontStyle: "italic", textAlign: "center", paddingVertical: 16 },
  event: { flexDirection: "row", gap: 12, paddingVertical: 12 },
  eventLine: { borderBottomWidth: 1, borderBottomColor: "#F1F5F9" },
  pressed: { backgroundColor: "#F8FAFC" },
  bar: { width: 4, borderRadius: 2 },
  eventBody: { flex: 1, minWidth: 0 },
  eventTop: { flexDirection: "row", justifyContent: "space-between", gap: 8 },
  eventTitle: { flex: 1, fontSize: 14, fontWeight: "700", color: colors.text },
  eventTime: { fontSize: 12.5, color: colors.textSoft },
  eventKind: { fontSize: 12, color: colors.textSoft, marginTop: 2 },
  eventDesc: { fontSize: 12.5, color: "#475569", marginTop: 3 },
  byLine: { flexDirection: "row", alignItems: "center", gap: 6, marginTop: 5 },
  by: { fontSize: 12, fontWeight: "600", color: colors.navy },
  dayPager: { paddingTop: 10, borderTopWidth: 1, borderTopColor: "#F1F5F9" },
  moreBtn: { height: 40, alignItems: "center", justifyContent: "center", borderTopWidth: 1, borderTopColor: "#F1F5F9" },
  moreBtnText: { fontSize: 13, fontWeight: "600", color: colors.link }
});
