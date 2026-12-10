"use client";

import React, { useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Calendar, ChevronLeft, ChevronRight, X } from "lucide-react";
import { useCloseOnScroll } from "@/lib/useCloseOnScroll";

// The one calendar used across CRM (every role). Clicking the trigger opens
// the month calendar straight away:
//   [ dd-mm-yyyy  To  dd-mm-yyyy ]      ← typeable, underline = end being picked
//   ‹        September 2026        ›
//   Su Mo Tu We Th Fr Sa                ← ends solid blue, days between light blue
//   [Close]                  [Apply]
// Both pickers show the same quick ranges beside it (Today … All Time).
//   DateRangePicker — a from/to range (filters). `value` null = no range.
//   DatePicker      — a single date (form fields).
// All values are local-date strings, YYYY-MM-DD.

export interface DateRangeValue {
  start: string; // YYYY-MM-DD
  end: string;   // YYYY-MM-DD
}

const WEEKDAYS = ["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"];
const PANEL_WIDTH = 308;
const PRESETS_WIDTH = 132;

const pad = (n: number) => String(n).padStart(2, "0");
export const toIsoDate = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const todayIso = () => toIsoDate(new Date());
const fromIso = (s: string) => {
  const [y, m, d] = s.split("-").map(Number);
  return new Date(y, m - 1, d);
};
/** YYYY-MM-DD → dd-mm-yyyy (the format shown to users). */
export const formatDisplayDate = (iso: string) => {
  if (!iso) return "";
  const [y, m, d] = iso.split("-");
  return `${d}-${m}-${y}`;
};
/** dd-mm-yyyy (also dd/mm/yyyy, dd.mm.yyyy) → YYYY-MM-DD, or null if not a real date. */
const parseDisplayDate = (text: string): string | null => {
  const m = text.trim().match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/);
  if (!m) return null;
  const d = new Date(Number(m[3]), Number(m[2]) - 1, Number(m[1]));
  if (d.getDate() !== Number(m[1]) || d.getMonth() !== Number(m[2]) - 1) return null;
  return toIsoDate(d);
};

// Positions a fixed panel under its trigger (flipping above when there's no
// room below) and closes it on outside scroll — shared by both pickers.
function usePanel() {
  // placed: the final spot has been worked out (see the layout effect).
  // maxHeight: set only when the calendar is taller than the screen — it
  // then scrolls inside itself.
  // compact: tighter spacing, used when the full-size calendar can't fit.
  const [pos, setPos] = useState<{ top: number; left: number; placed?: boolean; maxHeight?: number; compact?: boolean } | null>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const close = () => setPos(null);
  useCloseOnScroll(!!pos, close, panelRef);

  const open = () => {
    const rect = triggerRef.current?.getBoundingClientRect();
    if (!rect) return;
    const left = Math.max(8, Math.min(rect.left, window.innerWidth - PANEL_WIDTH - 8));
    setPos({ top: rect.bottom + 6, left });
  };

  // Below the field if the calendar fits; else above it; else in the middle
  // of the screen; on a short screen it first goes compact, and only if even
  // that doesn't fit does it scroll inside itself — so no part of it (dates,
  // Apply) is ever cut off.
  useLayoutEffect(() => {
    if (!pos || pos.placed || !panelRef.current || !triggerRef.current) return;
    const h = panelRef.current.offsetHeight;
    const rect = triggerRef.current.getBoundingClientRect();
    const screenH = window.innerHeight;
    let top = rect.bottom + 6;
    let maxHeight: number | undefined;
    if (top + h > screenH - 8) {
      if (rect.top - 6 - h >= 8) top = rect.top - 6 - h;
      else if (h <= screenH - 16) top = Math.round((screenH - h) / 2);
      else if (!pos.compact) { setPos(p => (p ? { ...p, compact: true } : p)); return; } // measure again, compact
      else { top = 8; maxHeight = screenH - 16; }
    }
    setPos(p => (p ? { ...p, top, maxHeight, placed: true } : p));
  }, [pos]);

  return { pos, open, close, triggerRef, panelRef };
}

function MonthGrid({
  month,
  onMonthChange,
  isStart,
  isEnd,
  isBetween,
  isDisabled,
  onPick,
  onHover,
  compact = false
}: {
  month: Date; // first day of the shown month
  onMonthChange: (m: Date) => void;
  isStart: (iso: string) => boolean;
  isEnd: (iso: string) => boolean;
  isBetween: (iso: string) => boolean;
  isDisabled: (iso: string) => boolean;
  onPick: (iso: string) => void;
  onHover?: (iso: string | null) => void;
  /** Tighter rows for short screens. */
  compact?: boolean;
}) {
  const year = month.getFullYear();
  const m = month.getMonth();
  const lead = new Date(year, m, 1).getDay();
  const days = new Date(year, m + 1, 0).getDate();
  const cells: (string | null)[] = [
    ...Array.from({ length: lead }, () => null),
    ...Array.from({ length: days }, (_, i) => toIsoDate(new Date(year, m, i + 1)))
  ];

  return (
    <div className="px-4" onMouseLeave={() => onHover?.(null)}>
      <div className={`flex items-center justify-between ${compact ? "py-1" : "py-3"}`}>
        <button type="button" onClick={() => onMonthChange(new Date(year, m - 1, 1))} className="p-1 rounded-md text-slate-600 hover:bg-slate-100" aria-label="Previous month">
          <ChevronLeft className="h-4 w-4" />
        </button>
        <span className="text-sm font-medium text-slate-700">
          {month.toLocaleDateString("en-IN", { month: "long", year: "numeric" })}
        </span>
        <button type="button" onClick={() => onMonthChange(new Date(year, m + 1, 1))} className="p-1 rounded-md text-slate-600 hover:bg-slate-100" aria-label="Next month">
          <ChevronRight className="h-4 w-4" />
        </button>
      </div>
      <div className="grid grid-cols-7 text-center">
        {WEEKDAYS.map(d => (
          <span key={d} className={`${compact ? "py-0.5" : "py-1.5"} text-[11px] font-medium text-slate-500`}>{d}</span>
        ))}
        {cells.map((iso, i) => {
          if (!iso) return <span key={`blank-${i}`} />;
          const disabled = isDisabled(iso);
          const end = isStart(iso) || isEnd(iso);
          const between = !end && isBetween(iso);
          return (
            <button
              key={iso}
              type="button"
              disabled={disabled}
              onClick={() => onPick(iso)}
              onMouseEnter={() => onHover?.(iso)}
              className={`${compact ? "h-8" : "h-11 sm:h-9"} text-[13px] tabular-nums transition-colors ${
                end
                  ? "bg-[#0B1E6E] text-white font-semibold"
                  : between
                    ? "bg-[#0B1E6E]/10 text-[#0B1E6E]"
                    : disabled
                      ? "text-slate-300 cursor-not-allowed"
                      : "text-slate-700 hover:bg-slate-100"
              }`}
            >
              {Number(iso.slice(8))}
            </button>
          );
        })}
      </div>
    </div>
  );
}

function PanelFooter({ onClose, onApply, canApply, compact = false }: { onClose: () => void; onApply: () => void; canApply: boolean; compact?: boolean }) {
  return (
    <div className={`flex items-center justify-between px-4 ${compact ? "pt-2 pb-2" : "pt-4 pb-4"}`}>
      <button
        type="button"
        onClick={onClose}
        className="px-4 py-1.5 rounded-lg border border-[#0B1E6E] text-[#0B1E6E] text-xs font-semibold hover:bg-[#0B1E6E]/5 transition-colors"
      >
        Close
      </button>
      <button
        type="button"
        onClick={onApply}
        disabled={!canApply}
        className="px-4 py-1.5 rounded-lg bg-[#0B1E6E] text-white text-xs font-semibold hover:bg-[#081650] transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
      >
        Apply
      </button>
    </div>
  );
}

// Typeable date in the header pill; commits on blur / Enter when valid.
function HeaderDateInput({
  value,
  active,
  onFocus,
  onCommit,
  placeholder = "dd-mm-yyyy"
}: {
  value: string;
  active: boolean;
  onFocus: () => void;
  onCommit: (iso: string) => void;
  placeholder?: string;
}) {
  const [text, setText] = useState(formatDisplayDate(value));
  const [lastValue, setLastValue] = useState(value);
  if (value !== lastValue) {
    setLastValue(value);
    setText(formatDisplayDate(value));
  }
  const commit = () => {
    const iso = parseDisplayDate(text);
    if (iso) onCommit(iso);
    else setText(formatDisplayDate(value));
  };
  return (
    <input
      inputMode="numeric"
      value={text}
      onFocus={onFocus}
      onChange={(e) => setText(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); commit(); } }}
      placeholder={placeholder}
      className={`w-[92px] bg-transparent text-center text-[13px] tabular-nums text-slate-700 placeholder:text-slate-400 outline-none border-b-2 pb-0.5 transition-colors ${
        active ? "border-[#0B1E6E]" : "border-transparent"
      }`}
    />
  );
}

export const triggerClass =
  "inline-flex items-center justify-center gap-2 h-[35px] min-w-[105px] bg-white border-[0.5px] border-black rounded-[6.5px] px-3.5 text-[12.5px] text-slate-900 font-normal hover:bg-slate-50 transition-colors";

const ALL_TIME = "All Time";

// The quick ranges beside every range calendar, worked out the way the CRM
// pages filter: "This Week" is the last 7 days, "This Month" is the 1st to
// today. All Time is no range where the range can be cleared, or the
// caller's allTimeRange where a range is always needed (Reports).
function quickRanges(clearable: boolean, allTimeRange?: DateRangeValue): { label: string; range: DateRangeValue | null }[] {
  const today = new Date();
  const daysAgo = (n: number) => toIsoDate(new Date(today.getFullYear(), today.getMonth(), today.getDate() - n));
  const ranges: { label: string; range: DateRangeValue | null }[] = [
    { label: "Today", range: { start: daysAgo(0), end: daysAgo(0) } },
    { label: "Yesterday", range: { start: daysAgo(1), end: daysAgo(1) } },
    { label: "This Week", range: { start: daysAgo(6), end: daysAgo(0) } },
    { label: "This Month", range: { start: toIsoDate(new Date(today.getFullYear(), today.getMonth(), 1)), end: daysAgo(0) } }
  ];
  if (clearable) return [...ranges, { label: ALL_TIME, range: null }];
  return allTimeRange ? [...ranges, { label: ALL_TIME, range: allTimeRange }] : ranges;
}

const sameRange = (a: DateRangeValue | null, b: DateRangeValue | null) =>
  a === b || (!!a && !!b && a.start === b.start && a.end === b.end);

export default function DateRangePicker({
  value,
  onChange,
  emptyLabel = "All Dates",
  maxDate = todayIso(),
  minDate,
  clearable = true,
  className,
  label,
  triggerClassName,
  allTimeRange
}: {
  value: DateRangeValue | null;
  onChange: (v: DateRangeValue | null) => void;
  emptyLabel?: string;
  /** Latest pickable day (YYYY-MM-DD). Defaults to today — filters can't look into the future. Pass "" for no limit. */
  maxDate?: string;
  minDate?: string;
  /** Shows an × on the trigger to remove an applied range. */
  clearable?: boolean;
  /** Fixed trigger text (e.g. "Date Range") instead of the dates; the dates then show on hover. */
  label?: string;
  /** Extra classes for the trigger button itself. */
  triggerClassName?: string;
  /** With clearable={false}: adds "All Time", applied as this range (e.g. 2000-01-01 → today). */
  allTimeRange?: DateRangeValue;
  /** @deprecated kept for existing callers; the calendar has no heading. */
  heading?: string;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const anchorRef = useRef<HTMLButtonElement>(null);
  const quick = quickRanges(clearable, allTimeRange);
  const matched = quick.find(q => sameRange(q.range, value));
  const shown = label ?? (value ? matched?.label ?? `${formatDisplayDate(value.start)} To ${formatDisplayDate(value.end)}` : emptyLabel);

  return (
    <>
      <span className={`inline-flex items-center ${className ?? ""}`}>
        <button
          ref={anchorRef}
          type="button"
          onClick={() => setOpen(o => !o)}
          className={`${triggerClass} ${triggerClassName ?? ""}`}
          title={label && value ? `${formatDisplayDate(value.start)} To ${formatDisplayDate(value.end)}` : undefined}
        >
          <Calendar className="h-[12.5px] w-[12.5px] shrink-0 text-blue-600" />
          <span className="tabular-nums whitespace-nowrap">{shown}</span>
          {clearable && value && (
            <span
              role="button"
              tabIndex={0}
              aria-label="Clear date range"
              onClick={(e) => { e.stopPropagation(); onChange(null); setOpen(false); }}
              onKeyDown={(e) => { if (e.key === "Enter") { e.stopPropagation(); onChange(null); } }}
              className="-mr-1 p-0.5 rounded text-slate-400 hover:text-slate-700 hover:bg-slate-100"
            >
              <X className="h-3 w-3" />
            </span>
          )}
        </button>
      </span>
      {open && (
        <RangeCalendarPanel
          anchorRef={anchorRef}
          initial={value}
          maxDate={maxDate}
          minDate={minDate}
          presets={quick.map(q => ({ value: q.label, label: q.label }))}
          activePreset={matched?.label}
          onPreset={(picked) => { onChange(quick.find(q => q.label === picked)?.range ?? null); setOpen(false); }}
          onApply={(v) => { onChange(v); setOpen(false); }}
          onClose={() => setOpen(false)}
        />
      )}
    </>
  );
}

/**
 * The range calendar on its own, opened under any element (`anchorRef`) —
 * used by DateRangePicker's button and by DateRangeSelect's "Custom" option.
 * Mount it to open; it calls onApply with the picked range or onClose.
 */
export function RangeCalendarPanel({
  anchorRef,
  initial,
  maxDate = todayIso(),
  minDate,
  onApply,
  onClose,
  presets,
  activePreset,
  onPreset
}: {
  anchorRef: React.RefObject<HTMLElement>;
  initial: DateRangeValue | null;
  maxDate?: string;
  minDate?: string;
  onApply: (v: DateRangeValue) => void;
  onClose: () => void;
  /** Optional quick ranges shown beside the calendar; picking one calls onPreset. */
  presets?: { value: string; label: string }[];
  activePreset?: string;
  onPreset?: (value: string) => void;
}) {
  const hasPresets = !!presets && presets.length > 0;
  const panelWidth = hasPresets ? PANEL_WIDTH + PRESETS_WIDTH : PANEL_WIDTH;
  // maxHeight: set only when the calendar is taller than the screen — it then
  // scrolls inside itself (the page can't be scrolled to reach it: that closes it).
  const [pos, setPos] = useState<{ top: number; left: number; maxHeight?: number } | null>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  useCloseOnScroll(!!pos, onClose, panelRef);

  const [start, setStart] = useState(initial?.start || "");
  const [end, setEnd] = useState(initial?.end || "");
  const [picking, setPicking] = useState<"start" | "end">("start");
  const [hover, setHover] = useState<string | null>(null);
  const [month, setMonth] = useState(() => {
    const anchor = initial?.end ? fromIso(initial.end) : new Date();
    return new Date(anchor.getFullYear(), anchor.getMonth(), 1);
  });

  // Below the anchor if the calendar fits; else above it; else in the middle
  // of the screen; and if even that doesn't fit (short laptop screens), at
  // the top with the panel scrolling inside itself — so the dates and Apply
  // are never cut off.
  useLayoutEffect(() => {
    const rect = anchorRef.current?.getBoundingClientRect();
    const panel = panelRef.current;
    if (!rect || !panel) {
      if (rect && !pos) setPos({ top: -9999, left: 0 }); // first pass: render hidden so it can be measured
      return;
    }
    const left = Math.max(8, Math.min(rect.left, window.innerWidth - panelWidth - 8));
    const h = panel.scrollHeight; // full height, even while it's scrolling inside itself
    const screenH = window.innerHeight;
    let top = rect.bottom + 6;
    let maxHeight: number | undefined;
    if (top + h > screenH - 8) {
      if (rect.top - 6 - h >= 8) top = rect.top - 6 - h;
      else if (h <= screenH - 16) top = Math.round((screenH - h) / 2);
      else { top = 8; maxHeight = screenH - 16; }
    }
    if (!pos || pos.top !== top || pos.left !== left || pos.maxHeight !== maxHeight) setPos({ top, left, maxHeight });
  }, [anchorRef, panelWidth, pos, month]); // month: a 6-week month is taller

  const isDisabled = (iso: string) => (!!maxDate && iso > maxDate) || (!!minDate && iso < minDate);

  const pick = (iso: string) => {
    if (picking === "start" || !start || (start && end)) {
      setStart(iso);
      setEnd("");
      setPicking("end");
    } else if (iso < start) {
      setStart(iso);
    } else {
      setEnd(iso);
      setPicking("start");
    }
  };

  // While choosing the end, preview the range up to the hovered day.
  const previewEnd = picking === "end" && start && !end && hover && hover >= start ? hover : end;
  const canApply = !!start && !!end && end >= start;
  const apply = () => { if (canApply) onApply({ start, end }); };

  return createPortal(
        <>
          <div className="fixed inset-0 z-[200]" onClick={onClose} />
          <div
            ref={panelRef}
            onKeyDown={(e) => { if (e.key === "Escape") onClose(); }}
            className="fixed z-[210] max-w-[calc(100vw-1rem)] bg-white rounded-2xl shadow-2xl border border-slate-100"
            style={{
              top: pos?.top ?? -9999,
              left: pos?.left ?? 0,
              width: panelWidth,
              maxHeight: pos?.maxHeight,
              overflowY: pos?.maxHeight ? "auto" : undefined,
              // Hidden until its spot is worked out, so it never flashes cut off.
              visibility: pos && pos.top !== -9999 ? undefined : "hidden"
            }}
          >
            <div className={hasPresets ? "flex flex-col sm:flex-row" : undefined}>
            {hasPresets && (
              <div className="flex flex-wrap sm:flex-col gap-1 p-3 sm:w-[132px] shrink-0 border-b sm:border-b-0 sm:border-r border-slate-100">
                {presets!.map(p => (
                  <button
                    key={p.value}
                    type="button"
                    onClick={() => onPreset?.(p.value)}
                    className={`text-left px-3 py-2 rounded-lg text-xs font-semibold transition-colors ${
                      activePreset === p.value ? "bg-[#0B1E6E] text-white" : "text-slate-700 hover:bg-slate-50"
                    }`}
                  >
                    {p.label}
                  </button>
                ))}
              </div>
            )}
            <div className={hasPresets ? "flex-1 min-w-0" : undefined}>
            <div className="flex justify-center pt-4">
              <div className="flex items-center gap-2 rounded-full bg-white shadow-md border border-slate-100 px-4 py-1.5">
                <HeaderDateInput
                  value={start}
                  active={picking === "start"}
                  onFocus={() => setPicking("start")}
                  onCommit={(iso) => {
                    if (isDisabled(iso)) return;
                    setStart(iso);
                    if (end && end < iso) setEnd("");
                    setMonth(new Date(fromIso(iso).getFullYear(), fromIso(iso).getMonth(), 1));
                    setPicking("end");
                  }}
                />
                <span className="text-xs text-slate-500">To</span>
                <HeaderDateInput
                  value={end}
                  active={picking === "end"}
                  onFocus={() => setPicking("end")}
                  onCommit={(iso) => {
                    if (isDisabled(iso) || (start && iso < start)) return;
                    setEnd(iso);
                    setMonth(new Date(fromIso(iso).getFullYear(), fromIso(iso).getMonth(), 1));
                    setPicking("start");
                  }}
                />
              </div>
            </div>
            <MonthGrid
              month={month}
              onMonthChange={setMonth}
              isStart={(iso) => iso === start}
              isEnd={(iso) => iso === (previewEnd || "")}
              isBetween={(iso) => !!start && !!previewEnd && iso > start && iso < previewEnd}
              isDisabled={isDisabled}
              onPick={pick}
              onHover={setHover}
            />
            <PanelFooter onClose={onClose} onApply={apply} canApply={canApply} />
            </div>
            </div>
          </div>
        </>,
        document.body
  );
}

/**
 * Single-date field with the same calendar — drop-in for `<input type="date">`
 * in forms. `value` / `onChange` use YYYY-MM-DD ("" = empty).
 */
export function DatePicker({
  value,
  onChange,
  placeholder = "dd-mm-yyyy",
  minDate,
  maxDate,
  disabled,
  className,
  iconLeft = false
}: {
  value: string;
  onChange: (iso: string) => void;
  placeholder?: string;
  minDate?: string;
  maxDate?: string;
  disabled?: boolean;
  /** Classes for the trigger; defaults to the app's form-field look. */
  className?: string;
  /** Blue calendar icon before the text instead of after it (button look). */
  iconLeft?: boolean;
}) {
  const panel = usePanel();
  const [draft, setDraft] = useState("");
  const [month, setMonth] = useState(() => new Date());

  const openPanel = () => {
    if (panel.pos) return panel.close();
    setDraft(value);
    const anchor = value ? fromIso(value) : new Date();
    setMonth(new Date(anchor.getFullYear(), anchor.getMonth(), 1));
    panel.open();
  };

  const isDisabled = (iso: string) => (!!maxDate && iso > maxDate) || (!!minDate && iso < minDate);
  const apply = () => { if (!draft) return; onChange(draft); panel.close(); };

  return (
    <>
      <button
        ref={panel.triggerRef}
        type="button"
        onClick={openPanel}
        disabled={disabled}
        // The layout classes (flex row, icon trailing on the same line as
        // the text) are always applied — a caller's className only adds/
        // overrides appearance on top (colors, borders, sizing). Letting a
        // passed className fully replace the defaults (as this used to)
        // silently drops `flex`, stacking the text and calendar icon onto
        // separate lines — a real bug this shape already caused once
        // (LeadScheduleModal.tsx passing a plain <input>-style className).
        className={`${iconLeft ? "inline-flex justify-start" : "w-full flex justify-between"} items-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed ${
          className ?? "bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-xs text-slate-700 focus:outline-none focus:border-brand-500"
        }`}
      >
        {iconLeft && <Calendar className="h-4 w-4 shrink-0 text-blue-600" />}
        <span className={`tabular-nums ${value ? "" : iconLeft ? "text-slate-800" : "text-slate-400"}`}>{value ? formatDisplayDate(value) : placeholder}</span>
        {!iconLeft && <Calendar className="h-3.5 w-3.5 shrink-0 text-slate-500" />}
      </button>
      {panel.pos && createPortal(
        <>
          <div className="fixed inset-0 z-[200]" onClick={panel.close} />
          <div
            ref={panel.panelRef}
            onKeyDown={(e) => { if (e.key === "Escape") panel.close(); }}
            className="fixed z-[210] max-w-[calc(100vw-1rem)] bg-white rounded-2xl shadow-2xl border border-slate-100"
            style={{
              top: panel.pos.top,
              left: panel.pos.left,
              width: PANEL_WIDTH,
              maxHeight: panel.pos.maxHeight,
              overflowY: panel.pos.maxHeight ? "auto" : undefined,
              // Hidden for the one frame before its final spot is worked out, so it never flashes cut off.
              visibility: panel.pos.placed ? undefined : "hidden"
            }}
          >
            <div className={`flex justify-center ${panel.pos.compact ? "pt-2" : "pt-4"}`}>
              <div className="flex items-center rounded-full bg-white shadow-md border border-slate-100 px-4 py-1.5">
                <HeaderDateInput
                  value={draft}
                  active
                  onFocus={() => undefined}
                  onCommit={(iso) => {
                    if (isDisabled(iso)) return;
                    setDraft(iso);
                    setMonth(new Date(fromIso(iso).getFullYear(), fromIso(iso).getMonth(), 1));
                  }}
                />
              </div>
            </div>
            <MonthGrid
              month={month}
              onMonthChange={setMonth}
              isStart={(iso) => iso === draft}
              isEnd={() => false}
              isBetween={() => false}
              isDisabled={isDisabled}
              onPick={setDraft}
              compact={panel.pos.compact}
            />
            <PanelFooter onClose={panel.close} onApply={apply} canApply={!!draft} compact={panel.pos.compact} />
          </div>
        </>,
        document.body
      )}
    </>
  );
}
