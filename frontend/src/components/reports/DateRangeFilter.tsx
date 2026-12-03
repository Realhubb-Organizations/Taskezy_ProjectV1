"use client";

import React from "react";
import { CalendarRange } from "lucide-react";
import DateRangePicker, { todayIso } from "@/components/ui/DateRangePicker";

/** Reports always send a range, so "All Time" is everything from 2000 up to today. */
export const REPORTS_ALL_TIME_START = "2000-01-01";
export const reportsAllTimeRange = () => ({ start: REPORTS_ALL_TIME_START, end: todayIso() });

export interface DateRange {
  from: string;
  to: string;
}

interface DateRangeFilterProps {
  value: DateRange;
  onChange: (range: DateRange) => void;
}

// Reports always have a range, so the shared calendar is used without the
// clear (×) control — the range can only be replaced, never removed.
export default function DateRangeFilter({ value, onChange }: DateRangeFilterProps) {
  return (
    // Inline (no card of its own) — sits on the right of the Reports tab row.
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
      <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-500 shrink-0">
        <CalendarRange className="h-4 w-4 text-slate-400" />
        Report Date Range
      </div>

      <DateRangePicker
        value={{ start: value.from, end: value.to }}
        onChange={(v) => { if (v) onChange({ from: v.start, to: v.end }); }}
        clearable={false}
        allTimeRange={reportsAllTimeRange()}
      />
    </div>
  );
}
