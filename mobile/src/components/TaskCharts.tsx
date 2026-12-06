// Phone version of the website's TaskInsightsCharts.tsx (Admin / Manager):
//   "All Task"      — tasks by due day (7 days back … 7 ahead), stacked by task
//                      type, or by agent once 2+ agents are picked
//   "All Task Type" — donut of tasks by type with count and %
// Same counting rules as the website; both follow the All / Pending tab.
import React, { useEffect, useMemo, useRef, useState } from "react";
import { Pressable, ScrollView, ScrollViewInstance, StyleSheet, Text, View } from "react-native";
import Svg, { Circle, G, Path, Rect } from "react-native-svg";
import type { ApiPendingTaskRow } from "../api";
import { applyTaskBuckets, PendingTask, TAB_BUCKETS, TeamTaskTab } from "../helpers";
import MultiSelect from "./MultiSelect";
import { fullName, useDirectory } from "../directory";
import { colors } from "../theme";

const DAYS_BACK = 7;
const DAYS_AHEAD = 7;
const SERIES_COLORS = ["#4F46E5", "#8B5CF6", "#38BDF8", "#FBBF24", "#FB7185", "#34D399", "#F472B6", "#CBD5E1"];

interface TaskFilter { agents: string[]; statuses: string[] }
interface Series { key: string; name: string; color: string; total: number }
interface Row { label: string; total: number; values: Record<string, number> }

const filterTasks = (tasks: PendingTask[], { agents, statuses }: TaskFilter) => {
  const agentKeys = agents.map(a => a.trim().toLowerCase());
  return tasks.filter(t =>
    (agentKeys.length === 0 || agentKeys.includes(t.assignedTo.trim().toLowerCase())) &&
    (statuses.length === 0 || statuses.includes(t.taskType))
  );
};

function Filters({ filter, agents, taskTypes, onChange }: { filter: TaskFilter; agents: string[]; taskTypes: string[]; onChange: (f: TaskFilter) => void }) {
  return (
    <View style={styles.filters}>
      <MultiSelect label="Agents" options={agents} selected={filter.agents} onChange={next => onChange({ ...filter, agents: next })} />
      <MultiSelect label="Task Type" options={taskTypes} selected={filter.statuses} onChange={next => onChange({ ...filter, statuses: next })} />
    </View>
  );
}

export default function TaskCharts({ pendingTasks, tab }: { pendingTasks: ApiPendingTaskRow[]; tab: TeamTaskTab }) {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 30_000);
    return () => clearInterval(id);
  }, []);

  const [barFilter, setBarFilter] = useState<TaskFilter>({ agents: [], statuses: [] });
  const [pieFilter, setPieFilter] = useState<TaskFilter>({ agents: [], statuses: [] });

  const allTasks = useMemo(() => applyTaskBuckets(pendingTasks, now), [pendingTasks, now]);
  const tasks = useMemo(() => allTasks.filter(t => TAB_BUCKETS[tab].includes(t.bucket)), [allTasks, tab]);
  const taskTypeOptions = useMemo(() => Array.from(new Set(allTasks.map(t => t.taskType))).sort(), [allTasks]);
  // Website chartAgents: the active Sales roster plus anyone else still holding
  // work (e.g. a deactivated agent whose tasks haven't been reassigned yet).
  const { users } = useDirectory();
  const agentOptions = useMemo(() => {
    const roster = users.filter(u => u.department === "SALES" && u.status !== "INACTIVE").map(fullName);
    return Array.from(new Set([...roster, ...allTasks.map(t => t.assignedTo)].filter(Boolean))).sort();
  }, [users, allTasks]);

  const tabWord = tab === "all" ? "open" : "overdue";
  const title = tab === "all" ? "All Task" : "Pending Task";

  // ---------- Bar chart data (same buckets as the website) ----------
  const trend = useMemo(() => {
    const filtered = filterTasks(tasks, barFilter);
    const splitBy: "agent" | "type" = barFilter.agents.length >= 2 ? "agent" : "type";
    const seriesOf = (t: PendingTask) => (splitBy === "agent" ? t.assignedTo || "Unassigned" : t.taskType || "Other");
    const dayStart = (offset: number) => new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset);
    const windowStart = dayStart(-DAYS_BACK);
    const windowEnd = dayStart(DAYS_AHEAD + 1);
    const dayLabel = (d: Date) => d.toLocaleDateString("en-IN", { day: "2-digit", month: "short" });

    const totals = new Map<string, number>();
    filtered.forEach(t => { if (t.dueAt) totals.set(seriesOf(t), (totals.get(seriesOf(t)) || 0) + 1); });
    const ranked = Array.from(totals.entries()).sort((a, b) => b[1] - a[1]);
    const keep = ranked.length > SERIES_COLORS.length ? ranked.slice(0, SERIES_COLORS.length - 1) : ranked;
    const otherTotal = ranked.slice(keep.length).reduce((sum, [, v]) => sum + v, 0);
    const series: Series[] = keep.map(([name, total], i) => ({ key: `s${i}`, name, color: SERIES_COLORS[i], total }));
    if (otherTotal > 0) series.push({ key: `s${series.length}`, name: "Other", color: SERIES_COLORS[SERIES_COLORS.length - 1], total: otherTotal });
    const keyOf = new Map(keep.map(([name], i) => [name, `s${i}`]));
    const otherKey = otherTotal > 0 ? series[series.length - 1].key : null;

    const emptyRow = (label: string): Row => ({ label, total: 0, values: {} });
    const older = emptyRow("Older");
    const later = emptyRow("Later");
    const days = Array.from({ length: DAYS_BACK + DAYS_AHEAD + 1 }, (_, i) => {
      const offset = i - DAYS_BACK;
      return emptyRow(offset === 0 ? "Today" : dayLabel(dayStart(offset)));
    });
    let noDueDate = 0;
    for (const t of filtered) {
      if (!t.dueAt) { noDueDate += 1; continue; }
      const row = t.dueAt < windowStart ? older
        : t.dueAt >= windowEnd ? later
        : days[Math.floor((new Date(t.dueAt.getFullYear(), t.dueAt.getMonth(), t.dueAt.getDate()).getTime() - windowStart.getTime()) / 86_400_000)];
      if (!row) continue;
      const key = keyOf.get(seriesOf(t)) ?? otherKey;
      if (!key) continue;
      row.values[key] = (row.values[key] || 0) + 1;
      row.total += 1;
    }
    const data = [...(older.total > 0 ? [older] : []), ...days, ...(later.total > 0 ? [later] : [])];
    return { data, series, splitBy, total: filtered.length, noDueDate };
  }, [tasks, barFilter, now]);

  const [hidden, setHidden] = useState<Set<string>>(new Set());
  useEffect(() => { setHidden(new Set()); }, [trend.splitBy]);
  const toggleSeries = (name: string) => setHidden(prev => {
    const next = new Set(prev);
    if (next.has(name)) next.delete(name); else next.add(name);
    return next;
  });
  const [picked, setPicked] = useState<number | null>(null);
  useEffect(() => { setPicked(null); }, [trend]);

  // ---------- Donut data ----------
  const pie = useMemo(() => {
    const counts = new Map<string, number>();
    for (const t of filterTasks(tasks, pieFilter)) counts.set(t.taskType || "Other", (counts.get(t.taskType || "Other") || 0) + 1);
    const sorted = Array.from(counts.entries()).sort((a, b) => b[1] - a[1]);
    const groups: [string, number][] = sorted.length > SERIES_COLORS.length
      ? [...sorted.slice(0, SERIES_COLORS.length - 1), ["Other", sorted.slice(SERIES_COLORS.length - 1).reduce((sum, [, v]) => sum + v, 0)]]
      : sorted;
    const slices = groups.map(([name, value], i) => ({ name, value, color: SERIES_COLORS[i] }));
    return { slices, total: slices.reduce((sum, s) => sum + s.value, 0) };
  }, [tasks, pieFilter]);

  return (
    <>
      <View style={styles.card}>
        <Text style={styles.title}>{title}</Text>
        <Text style={styles.desc}>
          {trend.total} {tabWord} task{trend.total === 1 ? "" : "s"} by due date · colored by {trend.splitBy === "agent" ? "agent" : "task type"}
          {trend.noDueDate > 0 ? ` · ${trend.noDueDate} with no due date` : ""}
        </Text>
        <Filters filter={barFilter} agents={agentOptions} taskTypes={taskTypeOptions} onChange={setBarFilter} />
        {trend.total - trend.noDueDate === 0 ? (
          <Text style={styles.empty}>No tasks for this selection.</Text>
        ) : (
          <>
            <BarChart data={trend.data} series={trend.series.filter(s => !hidden.has(s.name))} picked={picked} onPick={setPicked} />
            {picked !== null && trend.data[picked] && (
              <View style={styles.pickBox}>
                <Text style={styles.pickTitle}>
                  {trend.data[picked].label === "Older" ? "Older (overdue)" : trend.data[picked].label} · {trend.data[picked].total} task{trend.data[picked].total === 1 ? "" : "s"}
                </Text>
                {trend.series.filter(s => (trend.data[picked].values[s.key] || 0) > 0).map(s => (
                  <View key={s.key} style={styles.pickRow}>
                    <View style={[styles.swatch, { backgroundColor: s.color }]} />
                    <Text style={styles.pickName} numberOfLines={1}>{s.name}</Text>
                    <Text style={styles.pickValue}>{trend.data[picked].values[s.key]}</Text>
                  </View>
                ))}
              </View>
            )}
            <View style={styles.chips}>
              {trend.series.map(s => {
                const off = hidden.has(s.name);
                return (
                  <Pressable key={s.key} onPress={() => toggleSeries(s.name)} style={[styles.chip, off && styles.chipOff]}>
                    <View style={[styles.swatch, { backgroundColor: off ? "#E2E8F0" : s.color }]} />
                    <Text style={[styles.chipText, off && styles.chipTextOff]} numberOfLines={1}>{s.name}</Text>
                    <Text style={[styles.chipCount, off && styles.chipTextOff]}>{s.total}</Text>
                  </Pressable>
                );
              })}
            </View>
          </>
        )}
      </View>

      <View style={styles.card}>
        <Text style={styles.title}>{title} Type</Text>
        <Text style={styles.desc}>{pie.total} {tabWord} task{pie.total === 1 ? "" : "s"} by type</Text>
        <Filters filter={pieFilter} agents={agentOptions} taskTypes={taskTypeOptions} onChange={setPieFilter} />
        {pie.total === 0 ? (
          <Text style={styles.empty}>No tasks for this selection.</Text>
        ) : (
          <>
            <Donut slices={pie.slices} total={pie.total} centerLabel={tab === "all" ? "Open tasks" : "Overdue tasks"} />
            <View style={styles.legendGrid}>
              {pie.slices.map(s => (
                <View key={s.name} style={styles.legendItem}>
                  <View style={[styles.swatch, { backgroundColor: s.color }]} />
                  <Text style={styles.legendName} numberOfLines={1}>{s.name}</Text>
                  <Text style={styles.legendValue}>
                    {s.value} <Text style={styles.legendPct}>({Math.round((s.value / pie.total) * 100)}%)</Text>
                  </Text>
                </View>
              ))}
            </View>
          </>
        )}
      </View>
    </>
  );
}

// ---------- Stacked bar chart, swipe sideways ----------

const BAR_W = 22;
const COL_W = 44;
const CHART_H = 170;
const AXIS_W = 28;

// Round the top of the scale up to a tidy number (4, 10, 20, 25, 50, 100 …).
function niceMax(n: number): number {
  if (n <= 4) return 4;
  const step = Math.pow(10, Math.floor(Math.log10(n)));
  return [1, 2, 2.5, 5, 10].map(m => m * step).find(c => c >= n) ?? n;
}

function BarChart({ data, series, picked, onPick }: { data: Row[]; series: Series[]; picked: number | null; onPick: (i: number | null) => void }) {
  const scrollRef = useRef<ScrollViewInstance>(null);
  const todayIndex = data.findIndex(r => r.label === "Today");
  const visibleMax = Math.max(1, ...data.map(r => series.reduce((sum, s) => sum + (r.values[s.key] || 0), 0)));
  const max = niceMax(visibleMax);
  const ticks = [0, max / 2, max];
  const width = data.length * COL_W;

  // Opens at the left (Older / overdue first, same reading order as the
  // website); swipe right for Today and the coming days.
  const scrollToStart = () => scrollRef.current?.scrollTo({ x: 0, animated: false });

  return (
    <View style={styles.barWrap}>
      <View style={[styles.axis, { height: CHART_H }]}>
        {ticks.slice().reverse().map(t => <Text key={t} style={styles.axisText}>{Math.round(t)}</Text>)}
      </View>
      <ScrollView ref={scrollRef} horizontal showsHorizontalScrollIndicator={false} onContentSizeChange={scrollToStart}>
        <View>
          <Svg width={width} height={CHART_H}>
            {ticks.map(t => {
              const y = CHART_H - (t / max) * (CHART_H - 8) - 1;
              return <Rect key={t} x={0} y={y} width={width} height={1} fill="#EEF2F7" />;
            })}
            {data.map((r, i) => {
              let y = CHART_H;
              const x = i * COL_W + (COL_W - BAR_W) / 2;
              return (
                <G key={r.label} opacity={picked === null || picked === i ? 1 : 0.35}>
                  {series.map(s => {
                    const v = r.values[s.key] || 0;
                    if (!v) return null;
                    const h = (v / max) * (CHART_H - 8);
                    y -= h;
                    return <Rect key={s.key} x={x} y={y} width={BAR_W} height={Math.max(h - 1.5, 1)} rx={3} fill={s.color} />;
                  })}
                </G>
              );
            })}
          </Svg>
          <View style={[styles.labels, { width }]}>
            {data.map((r, i) => {
              const isToday = r.label === "Today";
              const isPast = todayIndex >= 0 && i < todayIndex;
              return (
                <Pressable key={r.label} onPress={() => onPick(picked === i ? null : i)} style={styles.labelCell}>
                  <Text
                    style={[styles.labelText, isToday ? styles.labelToday : isPast ? styles.labelPast : null]}
                    numberOfLines={2}
                  >
                    {r.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>
          {/* Tap anywhere on a column (not just its label) to see the breakdown. */}
          <View style={[StyleSheet.absoluteFill, styles.tapRow]}>
            {data.map((r, i) => (
              <Pressable key={r.label} style={{ width: COL_W, height: CHART_H }} onPress={() => onPick(picked === i ? null : i)} />
            ))}
          </View>
        </View>
      </ScrollView>
    </View>
  );
}

// ---------- Donut ----------

const DONUT = 180;
const RING = 26;

function arcPath(cx: number, cy: number, r: number, start: number, end: number): string {
  const p = (a: number) => [cx + r * Math.cos(a), cy + r * Math.sin(a)];
  const [x1, y1] = p(start);
  const [x2, y2] = p(end);
  const large = end - start > Math.PI ? 1 : 0;
  return `M ${x1} ${y1} A ${r} ${r} 0 ${large} 1 ${x2} ${y2}`;
}

function Donut({ slices, total, centerLabel }: { slices: { name: string; value: number; color: string }[]; total: number; centerLabel: string }) {
  const c = DONUT / 2;
  const r = c - RING / 2;
  let angle = -Math.PI / 2;
  return (
    <View style={styles.donutWrap}>
      <Svg width={DONUT} height={DONUT}>
        {slices.length === 1 ? (
          <Circle cx={c} cy={c} r={r} stroke={slices[0].color} strokeWidth={RING} fill="none" />
        ) : (
          slices.map(s => {
            const sweep = (s.value / total) * Math.PI * 2;
            const d = arcPath(c, c, r, angle, angle + sweep - 0.02);
            angle += sweep;
            return <Path key={s.name} d={d} stroke={s.color} strokeWidth={RING} fill="none" />;
          })
        )}
      </Svg>
      <View style={styles.donutCenter} pointerEvents="none">
        <Text style={styles.donutTotal}>{total}</Text>
        <Text style={styles.donutLabel}>{centerLabel}</Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { backgroundColor: colors.white, borderRadius: 16, padding: 16, gap: 6, borderWidth: 1, borderColor: "#EEF0F3" },
  title: { fontSize: 16, fontWeight: "600", color: colors.text },
  desc: { fontSize: 12.5, color: colors.textSoft, lineHeight: 18 },
  filters: { flexDirection: "row", flexWrap: "wrap", gap: 8, marginTop: 4, marginBottom: 4 },
  empty: { textAlign: "center", color: colors.textFaint, fontStyle: "italic", paddingVertical: 40, fontSize: 12 },
  barWrap: { flexDirection: "row", marginTop: 8 },
  axis: { width: AXIS_W, justifyContent: "space-between", paddingBottom: 0 },
  axisText: { fontSize: 10, color: colors.textFaint },
  labels: { flexDirection: "row", marginTop: 6 },
  labelCell: { width: COL_W, alignItems: "center" },
  labelText: { fontSize: 10, color: colors.textFaint, textAlign: "center", fontWeight: "500" },
  labelToday: { color: "#1E1B4B", fontWeight: "800" },
  labelPast: { color: "#FB7185" },
  tapRow: { flexDirection: "row" },
  pickBox: { borderWidth: 1, borderColor: colors.border, borderRadius: 10, padding: 10, marginTop: 6, gap: 4 },
  pickTitle: { fontSize: 12, fontWeight: "700", color: colors.text },
  pickRow: { flexDirection: "row", alignItems: "center", gap: 6 },
  pickName: { flex: 1, fontSize: 12, color: "#475569" },
  pickValue: { fontSize: 12, fontWeight: "600", color: colors.text },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: 6, marginTop: 8 },
  chip: { flexDirection: "row", alignItems: "center", gap: 6, borderWidth: 1, borderColor: colors.border, backgroundColor: "#F8FAFC", borderRadius: 999, paddingHorizontal: 10, paddingVertical: 5, maxWidth: 200 },
  chipOff: { backgroundColor: colors.white },
  chipText: { fontSize: 11, color: "#475569", flexShrink: 1 },
  chipTextOff: { color: colors.textFaint, textDecorationLine: "line-through" },
  chipCount: { fontSize: 11, fontWeight: "700", color: colors.text },
  swatch: { width: 8, height: 8, borderRadius: 4 },
  donutWrap: { alignSelf: "center", width: DONUT, height: DONUT, marginVertical: 12 },
  donutCenter: { position: "absolute", top: 0, left: 0, right: 0, bottom: 0, alignItems: "center", justifyContent: "center" },
  donutTotal: { fontSize: 24, fontWeight: "800", color: colors.text },
  donutLabel: { fontSize: 11, color: colors.textSoft },
  legendGrid: { flexDirection: "row", flexWrap: "wrap", rowGap: 8 },
  legendItem: { width: "50%", flexDirection: "row", alignItems: "center", gap: 6, paddingRight: 12 },
  legendName: { flex: 1, fontSize: 11.5, color: "#475569" },
  legendValue: { fontSize: 11.5, fontWeight: "600", color: "#1E293B" },
  legendPct: { color: colors.textFaint, fontWeight: "400" }
});
