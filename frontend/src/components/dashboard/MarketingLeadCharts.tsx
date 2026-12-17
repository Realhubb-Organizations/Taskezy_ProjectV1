"use client";

import React, { useEffect, useMemo, useState } from "react";
import type { LeadBreakdownRow } from "@/lib/apiClient";
import { SearchableMultiSelect } from "@/components/ui/SearchableDropdown";
import { todayIso } from "@/components/ui/DateRangePicker";
import { ApexChart, BarLegend, CHART_CARD, DonutLegend, SERIES_COLORS, TODAY_TAG, donutOptions, stackedBarOptions } from "@/components/dashboard/chartParts";
import { renderReportSourceLabel, PROPERTY_NOT_SET } from "@/components/reports/reportFilters";
import { DB_CODE_TO_FRONTEND_STATUS, STATUS_OPTIONS } from "@/lib/leadStatusMapping";
import { buildLeadTrend, groupCounts } from "@/lib/leadTrend";
import type { DateBounds } from "@/lib/datePresets";

// Marketing Dashboard's two charts, in the Admin dashboard's own design
// (chartParts.tsx): leads by date as stacked bars, and the same leads split
// by status. Each card has its own filters.

const SOURCE_LABEL: Record<string, string> = { META: "Meta Ads", GOOGLE: "Google Ads" };
const statusOf = (r: LeadBreakdownRow): string => DB_CODE_TO_FRONTEND_STATUS[r.status] ?? r.status;
const propertyOf = (r: LeadBreakdownRow): string => r.propertyName ?? PROPERTY_NOT_SET;
const sourceOf = (r: LeadBreakdownRow): string => SOURCE_LABEL[r.source] ?? r.source;
// Empty = all.
const matches = (picked: string[], value: string) => picked.length === 0 || picked.includes(value);
const leadsText = (n: number) => `${n} lead${n === 1 ? "" : "s"}`;

function ChartMessage({ children }: { children: React.ReactNode }) {
  return <div className="h-[300px] flex items-center justify-center text-xs text-slate-400 italic">{children}</div>;
}

export default function MarketingLeadCharts({ rows, loading, failed, bounds }: {
  rows: LeadBreakdownRow[];
  loading: boolean;
  failed: boolean;
  bounds: DateBounds;
}) {
  const [barProperties, setBarProperties] = useState<string[]>([]);
  const [barStatuses, setBarStatuses] = useState<string[]>([]);
  const [pieSources, setPieSources] = useState<string[]>([]);
  const [pieStatuses, setPieStatuses] = useState<string[]>([]);

  // What the current leads contain, plus anything already picked: a pick with
  // no leads in a new date range stays listed, so it can be unticked.
  const statusOptions = useMemo(() => {
    const present = new Set([...rows.map(statusOf), ...barStatuses, ...pieStatuses]);
    return STATUS_OPTIONS.filter(s => present.has(s)) as string[];
  }, [rows, barStatuses, pieStatuses]);
  const propertyOptions = useMemo(
    () => Array.from(new Set([...rows.map(propertyOf), ...barProperties])).sort((a, b) =>
      Number(a === PROPERTY_NOT_SET) - Number(b === PROPERTY_NOT_SET) || a.localeCompare(b)),
    [rows, barProperties]
  );
  const sourceOptions = useMemo(() => Array.from(new Set([...rows.map(sourceOf), ...pieSources])).sort(), [rows, pieSources]);

  // Leads by date, stacked by property when two or more are picked (to
  // compare them), otherwise by status.
  const byProperty = barProperties.length >= 2;
  const trend = useMemo(() => {
    const picked = rows.filter(r => matches(barProperties, propertyOf(r)) && matches(barStatuses, statusOf(r)));
    const built = buildLeadTrend(picked, byProperty ? propertyOf : statusOf, {
      from: bounds.dateFrom, to: bounds.dateTo, today: todayIso(), max: SERIES_COLORS.length
    });
    return { ...built, series: built.series.map((s, i) => ({ ...s, color: SERIES_COLORS[i] })), total: picked.reduce((sum, r) => sum + r.count, 0) };
  }, [rows, barProperties, barStatuses, byProperty, bounds.dateFrom, bounds.dateTo]);

  // Legend items the user has tapped off (by name).
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  useEffect(() => { setHidden(new Set()); }, [byProperty]);
  const toggleGroup = (name: string) => setHidden(prev => {
    const next = new Set(prev);
    if (next.has(name)) next.delete(name); else next.add(name);
    return next;
  });

  const barChart = useMemo(() => {
    const visible = trend.series.filter(s => !hidden.has(s.name));
    const hasToday = trend.labels.includes("Today");
    return {
      // Zero → null so only the real top part of each stack gets rounded.
      series: visible.map(s => ({ name: s.name, data: s.data.map(v => v || null) })),
      options: stackedBarOptions({
        labels: trend.labels,
        labelColors: trend.labels.map(l => (l === "Today" ? "#1E1B4B" : "#94A3B8")),
        colors: visible.map(s => s.color),
        tags: hasToday ? [TODAY_TAG] : [],
        unit: "lead"
      })
    };
  }, [trend, hidden]);

  // ---- Pie chart: the same leads split by status ----
  const pie = useMemo(() => {
    const picked = rows.filter(r => matches(pieSources, sourceOf(r)) && matches(pieStatuses, statusOf(r)));
    const slices = groupCounts(picked, statusOf, SERIES_COLORS.length).map((g, i) => ({ ...g, color: SERIES_COLORS[i] }));
    const total = slices.reduce((sum, s) => sum + s.total, 0);
    const options = donutOptions({ slices, total, centerLabel: "Leads", unit: "lead" });
    return { slices, total, series: slices.map(s => s.total), options };
  }, [rows, pieSources, pieStatuses]);

  const placeholder = (total: number) =>
    loading ? <div className="h-[300px] rounded-xl bg-slate-50 animate-pulse" />
    : failed ? <ChartMessage>Could not load the leads. Please refresh the page.</ChartMessage>
    : total === 0 ? <ChartMessage>No leads for this selection.</ChartMessage>
    : null;

  return (
    <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1.9fr)_minmax(0,1fr)] gap-4">
      <div className={CHART_CARD}>
        <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
          <div>
            <h3 className="ui-section-title">Leads</h3>
            <p className="ui-desc">
              {leadsText(trend.total)} by {trend.monthly ? "month" : "date"} · colored by {byProperty ? "property" : "status"}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <SearchableMultiSelect placeholder="All Properties" options={propertyOptions} selected={barProperties} onChange={setBarProperties} searchPlaceholder="Search property..." align="right" panelWidth={240} />
            <SearchableMultiSelect label="Status" options={statusOptions} selected={barStatuses} onChange={setBarStatuses} searchPlaceholder="Search status..." align="right" panelWidth={220} />
          </div>
        </div>
        {placeholder(trend.total) ?? (
          <>
            <div className="-mx-2">
              <ApexChart type="bar" height={290} series={barChart.series} options={barChart.options} />
            </div>
            <BarLegend groups={trend.series} hidden={hidden} onToggle={toggleGroup} />
          </>
        )}
      </div>

      <div className={CHART_CARD}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="ui-section-title">Lead Status</h3>
            <p className="ui-desc">{leadsText(pie.total)} by status</p>
          </div>
          <div className="flex items-center gap-2">
            <SearchableMultiSelect placeholder="All Sources" options={sourceOptions} selected={pieSources} onChange={setPieSources} renderLabel={renderReportSourceLabel} searchPlaceholder="Search source..." align="right" panelWidth={200} />
            <SearchableMultiSelect label="Status" options={statusOptions} selected={pieStatuses} onChange={setPieStatuses} searchPlaceholder="Search status..." align="right" panelWidth={220} />
          </div>
        </div>
        {placeholder(pie.total) ?? (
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
