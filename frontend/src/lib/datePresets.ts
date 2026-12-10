// The ONE place a date-range choice (Today / Yesterday / This Week /
// This Month / All Time / Custom) is turned into dates. Every page with a
// Date Range filter uses these helpers — don't write another copy in a page:
// seven hand-written copies drifted apart before (All Time showing only
// today's leads on Campaigns/Leads, a Custom range dropping the first
// 5½ hours of its start day). tests/datePresets.test.mjs pins the rules.
//
// Rules (same as the Reports calendar and the server's dateFrom/dateTo):
//   Today      today → today
//   Yesterday  yesterday → yesterday
//   This Week  the last 7 days, today included
//   This Month the 1st of this month → its last day
//   All Time   no limit at all
//   Custom     the picked start → end, both days included
// Days are the user's local calendar days (IST for our users), never the
// UTC day of a timestamp.
//
// No "@/..." imports here, so the test can load this file directly.

export type DatePreset = "today" | "yesterday" | "week" | "month" | "all" | "custom";

export interface DayRange {
  start: string; // YYYY-MM-DD
  end: string;   // YYYY-MM-DD
}

export interface DateBounds {
  dateFrom?: string; // YYYY-MM-DD; both undefined = All Time
  dateTo?: string;
}

const pad = (n: number) => String(n).padStart(2, "0");
const ymd = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

/** Pages label their presets differently ("This Week" vs "week") — both map here. */
export function presetFromLabel(label: string): DatePreset {
  switch (label.trim().toLowerCase()) {
    case "today": return "today";
    case "yesterday": return "yesterday";
    case "this week": case "week": return "week";
    case "this month": case "month": return "month";
    case "custom": case "custom range": return "custom";
    default: return "all"; // "All Time" / "all"
  }
}

/**
 * What a page's preset should become when the shared calendar
 * (DateRangePicker) hands back a value. null comes from BOTH its "All Time"
 * quick range and its × — either way it means no date limit, so it is
 * "all". Never map null to "today"/"month": that is the bug where picking
 * All Time showed only today's data.
 */
export function presetForPickedRange(range: DayRange | null): "custom" | "all" {
  return range ? "custom" : "all";
}

/** The YYYY-MM-DD bounds to send to the server (dateFrom/dateTo). */
export function presetBounds(preset: DatePreset, custom: DayRange | null, now: Date = new Date()): DateBounds {
  const y = now.getFullYear();
  const m = now.getMonth();
  const d = now.getDate();
  switch (preset) {
    case "all":
      return {};
    case "custom":
      // Tolerate a full ISO timestamp, keep only its date part.
      return custom ? { dateFrom: custom.start.slice(0, 10), dateTo: custom.end.slice(0, 10) } : {};
    case "today":
      return { dateFrom: ymd(now), dateTo: ymd(now) };
    case "yesterday": {
      const yd = ymd(new Date(y, m, d - 1));
      return { dateFrom: yd, dateTo: yd };
    }
    case "week":
      return { dateFrom: ymd(new Date(y, m, d - 6)), dateTo: ymd(now) };
    case "month":
      return { dateFrom: ymd(new Date(y, m, 1)), dateTo: ymd(new Date(y, m + 1, 0)) };
  }
}

/**
 * Local calendar day (YYYY-MM-DD) of a value: a plain "YYYY-MM-DD" is taken
 * as that day as-is (new Date("2026-12-01") would be UTC midnight, i.e. the
 * wrong moment in IST); a timestamp is converted to the local day.
 * null when missing or unreadable.
 */
export function localDayOf(value: string | undefined | null): string | null {
  if (!value) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  const t = new Date(value);
  return isNaN(t.getTime()) ? null : ymd(t);
}

/**
 * Whether a lead/record date falls inside the chosen range — the in-browser
 * twin of presetBounds, so client-side counts agree with the server's.
 * All Time keeps everything, even a missing date.
 */
export function isInPreset(value: string | undefined | null, preset: DatePreset, custom: DayRange | null, now: Date = new Date()): boolean {
  const { dateFrom, dateTo } = presetBounds(preset, custom, now);
  if (!dateFrom && !dateTo) return true;
  const day = localDayOf(value);
  if (!day) return false;
  return (!dateFrom || day >= dateFrom) && (!dateTo || day <= dateTo);
}
