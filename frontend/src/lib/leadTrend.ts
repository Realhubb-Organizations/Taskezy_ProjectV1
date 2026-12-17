// Turns the Marketing Dashboard's lead counts (GET /leads/breakdown) into
// chart series. Days are plain YYYY-MM-DD strings from the server, handled
// in UTC here so the browser's own timezone can never shift one.
//
// No "@/..." imports, so tests/leadTrend.test.mjs can load this file directly.

export interface CountGroup { name: string; total: number }

export const OTHER_GROUP = "All others";
/** Longer ranges than this are drawn per month, so the bars stay readable. */
const MAX_DAILY_POINTS = 62;

/** Totals per name, biggest first; past `max` names the smallest fold into "All others". */
export function groupCounts<T extends { count: number }>(rows: T[], nameOf: (row: T) => string, max: number): CountGroup[] {
  const totals = new Map<string, number>();
  for (const r of rows) totals.set(nameOf(r), (totals.get(nameOf(r)) ?? 0) + r.count);
  const ranked = Array.from(totals, ([name, total]) => ({ name, total })).sort((a, b) => b.total - a.total || a.name.localeCompare(b.name));
  if (ranked.length <= max) return ranked;
  const rest = ranked.slice(max - 1).reduce((sum, g) => sum + g.total, 0);
  return [...ranked.slice(0, max - 1), { name: OTHER_GROUP, total: rest }];
}

const utc = (day: string) => new Date(`${day}T00:00:00Z`);
const DAY_MS = 86_400_000;

/**
 * Leads per group over time, with a bar for every day (or month) in
 * the range, including those with no leads. `from`/`to` missing = All Time,
 * which starts at the first lead. Never runs past `today`.
 */
export function buildLeadTrend<T extends { day: string; count: number }>(
  rows: T[],
  nameOf: (row: T) => string,
  { from, to, today, max }: { from?: string; to?: string; today: string; max: number }
): { labels: string[]; monthly: boolean; series: (CountGroup & { data: number[] })[] } {
  const groups = groupCounts(rows, nameOf, max);
  if (groups.length === 0) return { labels: [], monthly: false, series: [] };

  const days = rows.map(r => r.day).sort();
  const start = from ?? days[0];
  const end = to && to < today ? to : today;
  const lastDay = end > days[days.length - 1] ? end : days[days.length - 1];
  const dayCount = Math.round((utc(lastDay).getTime() - utc(start).getTime()) / DAY_MS) + 1;
  const monthly = dayCount > MAX_DAILY_POINTS;

  const points: string[] = [];
  if (monthly) {
    const d = utc(`${start.slice(0, 7)}-01`);
    while (d.toISOString().slice(0, 7) <= lastDay.slice(0, 7)) {
      points.push(d.toISOString().slice(0, 7));
      d.setUTCMonth(d.getUTCMonth() + 1);
    }
  } else {
    for (let i = 0; i < dayCount; i++) points.push(new Date(utc(start).getTime() + i * DAY_MS).toISOString().slice(0, 10));
  }

  const pointIndex = new Map(points.map((p, i) => [p, i]));
  const named = new Set(groups.map(g => g.name));
  const data = new Map(groups.map(g => [g.name, points.map(() => 0)]));
  for (const r of rows) {
    const i = pointIndex.get(monthly ? r.day.slice(0, 7) : r.day);
    const line = data.get(named.has(nameOf(r)) ? nameOf(r) : OTHER_GROUP);
    if (i !== undefined && line) line[i] += r.count;
  }

  const labels = points.map(p => p === today ? "Today" : utc(monthly ? `${p}-01` : p).toLocaleDateString("en-IN", {
    timeZone: "UTC", month: "short", ...(monthly ? { year: "numeric" } : { day: "2-digit" })
  }));
  return { labels, monthly, series: groups.map(g => ({ ...g, data: data.get(g.name) ?? [] })) };
}
