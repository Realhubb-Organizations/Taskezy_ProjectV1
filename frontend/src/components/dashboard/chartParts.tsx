"use client";

import React from "react";
import dynamic from "next/dynamic";
import type { ApexOptions } from "apexcharts";

// The CRM Dashboard's chart design: stacked bars over time and a donut, each
// with its own legend. Shared by the Admin / Manager task charts
// (TaskInsightsCharts) and Marketing's lead charts (MarketingLeadCharts), so
// every role sees the same design.

// ApexCharts touches `window`, so it only loads in the browser.
export const ApexChart = dynamic(() => import("react-apexcharts"), {
  ssr: false,
  loading: () => <div className="h-[300px] rounded-xl bg-slate-50 animate-pulse" />
});

// Stack colors, one per group; anything past the eighth is folded together.
// Soft, evenly weighted tones so no single group shouts.
export const SERIES_COLORS = ["#4F46E5", "#8B5CF6", "#38BDF8", "#FBBF24", "#FB7185", "#34D399", "#F472B6", "#CBD5E1"];

export const CHART_CARD = "bg-white rounded-2xl shadow-md p-5";

const escapeHtml = (v: string) => v.replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));

type XAxisAnnotations = NonNullable<NonNullable<ApexOptions["annotations"]>["xaxis"]>;

/** The "Today" tag above today's bar. */
export const TODAY_TAG: XAxisAnnotations[number] = {
  x: "Today",
  borderColor: "transparent",
  label: {
    text: "Today",
    orientation: "horizontal",
    position: "top",
    offsetY: -6,
    borderWidth: 0,
    style: { background: "#EEF2FF", color: "#3730A3", fontSize: "10px", fontWeight: 700, padding: { left: 6, right: 6, top: 2, bottom: 2 } }
  }
};

export function stackedBarOptions({ labels, labelColors, colors, tags, unit, tooltipTitle = l => l }: {
  labels: string[];
  labelColors: string[];
  colors: string[];
  tags: XAxisAnnotations;
  /** What is counted, singular ("task", "lead"). */
  unit: string;
  tooltipTitle?: (label: string) => string;
}): ApexOptions {
  return {
    chart: {
      type: "bar",
      stacked: true,
      fontFamily: "inherit",
      toolbar: { show: false },
      zoom: { enabled: false },
      animations: { enabled: true, speed: 450, animateGradually: { enabled: true, delay: 25 }, dynamicAnimation: { enabled: true, speed: 350 } }
    },
    colors,
    plotOptions: {
      bar: { columnWidth: "48%", borderRadius: 6, borderRadiusApplication: "end", borderRadiusWhenStacked: "last" }
    },
    // A thin white edge between stacked parts keeps each one readable.
    stroke: { show: true, width: 1.5, colors: ["#ffffff"] },
    dataLabels: { enabled: false },
    grid: {
      borderColor: "#EEF2F7",
      strokeDashArray: 4,
      xaxis: { lines: { show: false } },
      padding: { left: 8, right: 8, top: 0 }
    },
    xaxis: {
      categories: labels,
      axisBorder: { show: false },
      axisTicks: { show: false },
      tooltip: { enabled: false },
      labels: {
        rotate: 0,
        hideOverlappingLabels: true,
        style: { colors: labelColors, fontSize: "11px", fontWeight: 500 }
      }
    },
    yaxis: {
      min: 0,
      forceNiceScale: true,
      labels: { style: { colors: ["#94A3B8"], fontSize: "11px" }, formatter: (v: number) => String(Math.round(v)) }
    },
    annotations: { xaxis: tags },
    // Our own legend below the chart (tap to hide/show a group).
    legend: { show: false },
    states: { hover: { filter: { type: "darken" } }, active: { filter: { type: "none" } } },
    tooltip: {
      shared: true,
      intersect: false,
      // One card per bar: the date, its total, and only the non-zero parts.
      custom: ({ series: values, dataPointIndex, w }: { series: number[][]; dataPointIndex: number; w: { globals: { seriesNames: string[]; colors: string[] } } }) => {
        const title = tooltipTitle(labels[dataPointIndex] ?? "");
        const rows = values
          .map((vals, i) => ({ name: w.globals.seriesNames[i], color: w.globals.colors[i], value: Number(vals[dataPointIndex]) || 0 }))
          .filter(r => r.value > 0);
        const total = rows.reduce((sum, r) => sum + r.value, 0);
        return `<div style="padding:10px 12px;min-width:170px;font-size:11px;font-family:inherit">
            <div style="display:flex;justify-content:space-between;gap:12px;font-weight:700;color:#0f172a;margin-bottom:${rows.length ? 6 : 0}px">
              <span>${escapeHtml(title)}</span><span>${total} ${unit}${total === 1 ? "" : "s"}</span>
            </div>
            ${rows.map(r => `<div style="display:flex;align-items:center;gap:6px;color:#475569;margin-top:3px">
              <span style="width:8px;height:8px;border-radius:9999px;background:${r.color};flex-shrink:0"></span>
              <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${escapeHtml(r.name)}</span>
              <span style="margin-left:auto;padding-left:12px;font-weight:600;color:#0f172a">${r.value}</span>
            </div>`).join("")}
          </div>`;
      }
    },
    responsive: [
      { breakpoint: 640, options: { plotOptions: { bar: { columnWidth: "62%", borderRadius: 4 } } } }
    ]
  };
}

export interface ChartGroup { name: string; color: string; total: number }

export function donutOptions({ slices, total, centerLabel, unit }: { slices: ChartGroup[]; total: number; centerLabel: string; unit: string }): ApexOptions {
  return {
    chart: { type: "donut", fontFamily: "inherit", animations: { enabled: true, speed: 450 } },
    labels: slices.map(sl => sl.name),
    colors: slices.map(sl => sl.color),
    legend: { show: false },
    dataLabels: { enabled: false },
    stroke: { width: 2, colors: ["#ffffff"] },
    states: { hover: { filter: { type: "darken" } }, active: { filter: { type: "none" } } },
    plotOptions: {
      pie: {
        expandOnClick: false,
        donut: {
          size: "68%",
          labels: {
            show: true,
            name: { show: true, fontSize: "11px", color: "#64748b", offsetY: 18 },
            value: { show: true, fontSize: "22px", fontWeight: 800, color: "#0f172a", offsetY: -14, formatter: (v: string) => v },
            total: { show: true, showAlways: true, label: centerLabel, fontSize: "11px", color: "#64748b", formatter: () => String(total) }
          }
        }
      }
    },
    tooltip: {
      y: { formatter: (v: number) => `${v} ${unit}${v === 1 ? "" : "s"} · ${total ? Math.round((v / total) * 100) : 0}%` }
    }
  };
}

/** Under the bars: one chip per group, tap to hide or show it. */
export function BarLegend({ groups, hidden, onToggle }: { groups: ChartGroup[]; hidden: Set<string>; onToggle: (name: string) => void }) {
  return (
    <ul className="mt-1 flex flex-wrap gap-1.5">
      {groups.map(g => {
        const off = hidden.has(g.name);
        return (
          <li key={g.name}>
            <button
              type="button"
              aria-pressed={!off}
              onClick={() => onToggle(g.name)}
              title={off ? `Show ${g.name}` : `Hide ${g.name}`}
              className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-medium transition-all duration-200 ${
                off ? "border-slate-200 bg-white text-slate-400" : "border-slate-200 bg-slate-50 text-slate-600 hover:bg-white hover:shadow-sm"
              }`}
            >
              <span className="h-2 w-2 rounded-full shrink-0 transition-opacity" style={{ background: g.color, opacity: off ? 0.3 : 1 }} />
              <span className={`truncate max-w-[150px] ${off ? "line-through" : ""}`}>{g.name}</span>
              <span className={`font-semibold tabular-nums ${off ? "text-slate-400" : "text-slate-900"}`}>{g.total}</span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}

/** Under the donut: each slice with its count and share. */
export function DonutLegend({ slices, total }: { slices: ChartGroup[]; total: number }) {
  return (
    <ul className="mt-2 grid grid-cols-2 gap-x-4 gap-y-1.5 text-[11px]">
      {slices.map(sl => (
        <li key={sl.name} className="flex items-center gap-1.5 min-w-0">
          <span className="h-2.5 w-2.5 rounded-full shrink-0" style={{ background: sl.color }} />
          <span className="text-slate-600 truncate" title={sl.name}>{sl.name}</span>
          <span className="ml-auto text-slate-800 font-semibold tabular-nums">
            {sl.total} <span className="text-slate-400 font-normal">({Math.round((sl.total / total) * 100)}%)</span>
          </span>
        </li>
      ))}
    </ul>
  );
}
