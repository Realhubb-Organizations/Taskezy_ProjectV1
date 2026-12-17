"use client";

import React, { useEffect, useMemo, useState } from "react";
import { ApiPendingTaskRow } from "@/lib/apiClient";
import { applyTaskBuckets, PendingTask } from "@/lib/salesPendingTasks";
import { SearchableMultiSelect } from "@/components/ui/SearchableDropdown";
import { TAB_BUCKETS, TeamTaskTab } from "@/components/dashboard/TeamTasksTable";
import { ApexChart, BarLegend, CHART_CARD, DonutLegend, SERIES_COLORS, TODAY_TAG, donutOptions, stackedBarOptions } from "@/components/dashboard/chartParts";

// Due-date chart window: one bar per day from a week ago to a week ahead,
// plus "Older" / "Later" bars so no task is ever left off the chart.
const DAYS_BACK = 7;
const DAYS_AHEAD = 7;

interface TrendSeries { key: string; name: string; color: string; total: number }
interface TrendRow { label: string; total: number; [seriesKey: string]: string | number }

interface TaskFilter {
  agents: string[]; // empty means every agent
  statuses: string[]; // task types, the same values the table's Task Type filter lists
}

// Selected agents and task types are each OR'd; empty means all.
const filterTasks = (tasks: PendingTask[], { agents, statuses }: TaskFilter) => {
  const agentKeys = agents.map(a => a.trim().toLowerCase());
  return tasks.filter(t =>
    (agentKeys.length === 0 || agentKeys.includes(t.assignedTo.trim().toLowerCase())) &&
    (statuses.length === 0 || statuses.includes(t.taskType))
  );
};

// Agent + Status filters shown in each card's header.
function CardFilters({ filter, agents, taskTypes, onChange }: {
  filter: TaskFilter;
  agents: string[];
  taskTypes: string[];
  onChange: (f: TaskFilter) => void;
}) {
  return (
    <div className="flex items-center gap-2">
      <SearchableMultiSelect
        options={agents}
        selected={filter.agents}
        onChange={(next) => onChange({ ...filter, agents: next })}
        placeholder="All Agents"
        searchPlaceholder="Search agent..."
        align="right"
        panelWidth={200}
      />
      <SearchableMultiSelect
        label="Status"
        options={taskTypes}
        selected={filter.statuses}
        onChange={(next) => onChange({ ...filter, statuses: next })}
        searchPlaceholder="Search status..."
        align="right"
        panelWidth={220}
      />
    </div>
  );
}

// Admin / Manager dashboard only — the same task queue as the table above
// (built by salesPendingTasks.ts), limited to that table's active tab and
// charted: tasks by due date, and the split by task type. Each card has its
// own agent + status filter.
export default function TaskInsightsCharts({
  pendingTasks,
  agents,
  tab
}: {
  pendingTasks: ApiPendingTaskRow[];
  agents: string[];
  tab: TeamTaskTab;
}) {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 30_000);
    return () => clearInterval(id);
  }, []);

  const [lineFilter, setLineFilter] = useState<TaskFilter>({ agents: [], statuses: [] });
  const [pieFilter, setPieFilter] = useState<TaskFilter>({ agents: [], statuses: [] });

  const allTasks = useMemo(() => applyTaskBuckets(pendingTasks, now), [pendingTasks, now]);
  const tasks = useMemo(() => allTasks.filter(t => TAB_BUCKETS[tab].includes(t.bucket)), [allTasks, tab]);
  // Built exactly like TeamTasksTable's Task Type options, so both list the same values.
  const taskTypeOptions = useMemo(() => Array.from(new Set(allTasks.map(t => t.taskType))).sort(), [allTasks]);

  // Tasks by due date, stacked by agent when two or more agents are picked
  // (to compare them), otherwise by task type.
  const trend = useMemo(() => {
    const filtered = filterTasks(tasks, lineFilter);
    const splitBy: "agent" | "type" = lineFilter.agents.length >= 2 ? "agent" : "type";
    const seriesOf = (t: PendingTask) => (splitBy === "agent" ? t.assignedTo || "Unassigned" : t.taskType || "Other");

    const dayStart = (offset: number) => new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset);
    const windowStart = dayStart(-DAYS_BACK);
    const windowEnd = dayStart(DAYS_AHEAD + 1);
    const dayLabel = (d: Date) => d.toLocaleDateString("en-IN", { day: "2-digit", month: "short" });

    // Biggest groups first; past the palette, the rest fold into "Other".
    const totals = new Map<string, number>();
    filtered.forEach(t => { if (t.dueAt) totals.set(seriesOf(t), (totals.get(seriesOf(t)) || 0) + 1); });
    const ranked = Array.from(totals.entries()).sort((a, b) => b[1] - a[1]);
    const keep = ranked.length > SERIES_COLORS.length ? ranked.slice(0, SERIES_COLORS.length - 1) : ranked;
    const otherTotal = ranked.slice(keep.length).reduce((sum, [, v]) => sum + v, 0);
    const series: TrendSeries[] = keep.map(([name, total], i) => ({ key: `s${i}`, name, color: SERIES_COLORS[i], total }));
    if (otherTotal > 0) series.push({ key: `s${series.length}`, name: "Other", color: SERIES_COLORS[SERIES_COLORS.length - 1], total: otherTotal });
    const keyOf = new Map(keep.map(([name], i) => [name, `s${i}`]));
    const otherKey = otherTotal > 0 ? series[series.length - 1].key : null;

    const emptyRow = (label: string): TrendRow => {
      const row: TrendRow = { label, total: 0 };
      series.forEach(sr => { row[sr.key] = 0; });
      return row;
    };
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
      row[key] = Number(row[key]) + 1;
      row.total += 1;
    }

    const data = [...(older.total > 0 ? [older] : []), ...days, ...(later.total > 0 ? [later] : [])];
    const firstOverdueLabel = data[0].label;
    return { data, series, splitBy, total: filtered.length, noDueDate, firstOverdueLabel };
  }, [tasks, lineFilter, now]);

  // Legend items the user has tapped off (by series name).
  const [hiddenSeries, setHiddenSeries] = useState<Set<string>>(new Set());
  useEffect(() => { setHiddenSeries(new Set()); }, [trend.splitBy]);
  const toggleSeries = (name: string) => setHiddenSeries(prev => {
    const next = new Set(prev);
    if (next.has(name)) next.delete(name); else next.add(name);
    return next;
  });

  const trendChart = useMemo(() => {
    const labels = trend.data.map(r => r.label);
    const todayIndex = labels.indexOf("Today");
    const visible = trend.series.filter(sr => !hiddenSeries.has(sr.name));
    // Zero → null so only the real top part of each stack gets rounded.
    const series = visible.map(sr => ({ name: sr.name, data: trend.data.map(r => Number(r[sr.key]) || null) }));
    const options = stackedBarOptions({
      labels,
      labelColors: labels.map((l, i) => (l === "Today" ? "#1E1B4B" : i < todayIndex ? "#FB7185" : "#94A3B8")),
      colors: visible.map(sr => sr.color),
      // Overdue days are marked by rose date labels plus an "Overdue" tag
      // (a shaded band would sit on top of the bars and wash them out).
      tags: [
        {
          x: trend.firstOverdueLabel,
          borderColor: "transparent",
          label: {
            text: "Overdue",
            orientation: "horizontal",
            position: "top",
            textAnchor: "start",
            offsetY: -6,
            borderWidth: 0,
            style: { background: "transparent", color: "#E11D48", fontSize: "11px", fontWeight: 600 }
          }
        },
        TODAY_TAG
      ],
      unit: "task",
      tooltipTitle: l => (l === "Older" ? "Older (overdue)" : l)
    });
    return { series, options };
  }, [trend, hiddenSeries]);

  // Task Type donut: the same tab's tasks (All / Pending) as the chart
  // beside it, grouped by task type, biggest first; past the palette the
  // smallest types fold into "Other". Slices are drawn from the real counts.
  const pie = useMemo(() => {
    const counts = new Map<string, number>();
    for (const t of filterTasks(tasks, pieFilter)) counts.set(t.taskType || "Other", (counts.get(t.taskType || "Other") || 0) + 1);
    const sorted = Array.from(counts.entries()).sort((a, b) => b[1] - a[1]);
    const groups: [string, number][] = sorted.length > SERIES_COLORS.length
      ? [...sorted.slice(0, SERIES_COLORS.length - 1), ["Other", sorted.slice(SERIES_COLORS.length - 1).reduce((sum, [, v]) => sum + v, 0)]]
      : sorted;
    const slices = groups.map(([name, total], i) => ({ name, total, color: SERIES_COLORS[i] }));
    const total = slices.reduce((sum, sl) => sum + sl.total, 0);
    const options = donutOptions({ slices, total, centerLabel: tab === "all" ? "Open tasks" : "Overdue tasks", unit: "task" });
    return { slices, total, series: slices.map(sl => sl.total), options };
  }, [tasks, pieFilter, tab]);

  return (
    <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1.9fr)_minmax(0,1fr)] gap-4">
      {/* All Task / Pending Task — the active tab's tasks by due date */}
      <div className={CHART_CARD}>
        <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
          <div>
            <h3 className="ui-section-title">{tab === "all" ? "All Task" : "Pending Task"}</h3>
            <p className="ui-desc">
              {trend.total} {tab === "all" ? "open" : "overdue"} task{trend.total === 1 ? "" : "s"} by due date · colored by {trend.splitBy === "agent" ? "agent" : "task type"}
              {trend.noDueDate > 0 && ` · ${trend.noDueDate} with no due date`}
            </p>
          </div>
          <CardFilters filter={lineFilter} agents={agents} taskTypes={taskTypeOptions} onChange={setLineFilter} />
        </div>
        {trend.total - trend.noDueDate === 0 ? (
          <div className="h-[300px] flex items-center justify-center text-xs text-slate-400 italic">
            No tasks for this selection.
          </div>
        ) : (
          <>
            <div className="-mx-2">
              <ApexChart type="bar" height={290} series={trendChart.series} options={trendChart.options} />
            </div>
            <BarLegend groups={trend.series} hidden={hiddenSeries} onToggle={toggleSeries} />
          </>
        )}
      </div>

      {/* Task Type — the active tab's tasks (All / Pending) split by type */}
      <div className={CHART_CARD}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="ui-section-title">{tab === "all" ? "All Task" : "Pending Task"} Type</h3>
            <p className="ui-desc">
              {pie.total} {tab === "all" ? "open" : "overdue"} task{pie.total === 1 ? "" : "s"} by type
            </p>
          </div>
          <CardFilters filter={pieFilter} agents={agents} taskTypes={taskTypeOptions} onChange={setPieFilter} />
        </div>
        {pie.total === 0 ? (
          <div className="h-[300px] flex items-center justify-center text-xs text-slate-400 italic">
            No tasks for this selection.
          </div>
        ) : (
          <>
            <div className="mx-auto mt-4 max-w-[280px]">
              <ApexChart type="donut" height={250} series={pie.series} options={pie.options} />
            </div>
            <DonutLegend slices={pie.slices} total={pie.total} />
          </>
        )}
      </div>
    </div>
  );
}
