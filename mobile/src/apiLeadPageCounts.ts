// GET /leads/page-counts — the same call the website makes
// (frontend/src/lib/apiClient.ts apiGetLeadPageCounts). Below it, a copy of
// the website's frontend/src/lib/leadPageCounts.ts (keep the two the same),
// so the phone shows the same numbers without downloading every lead.
import { request } from "./api";

export function apiGetLeadPageCounts<P extends LeadPageCountsPart>(part: P, search?: string): Promise<LeadPageCounts[P]> {
  const params = [`part=${encodeURIComponent(part)}`];
  if (search) params.push(`search=${encodeURIComponent(search)}`);
  return request<LeadPageCounts[P]>(`/api/v1/leads/page-counts?${params.join("&")}`);
}

// ---------- frontend/src/lib/leadPageCounts.ts ----------

// Numbers a few pages used to count from the full lead list, now counted by
// the server (GET /leads/page-counts, Taskezy-Server leadPageCounts.ts) over
// the same leads. The server sends raw counts; what each page shows is
// worked out here, the same way the page used to.

export type LeadPageCountsPart = "sources" | "meta" | "properties" | "rnr" | "agents";

/** Leads per source (else campaign); `first` = where it first shows in the lead list. */
export interface LeadSourceCount { label: string | null; count: number; first: number }
export interface MetaPageCount { page: string; last30: number; lastLeadAt: string }
export interface LeadDayCount { day: string; count: number }

export interface LeadPageCounts {
  sources: LeadSourceCount[];
  /** Per connected Page, and Meta leads per day (business calendar). */
  meta: { pages: MetaPageCount[]; days: LeadDayCount[] };
  /** Each property's lead sources (else campaigns). */
  properties: { property: string; label: string }[];
  /** RNR leads and the latest activity among them. */
  rnr: { total: number; latestAt: string | null };
  /** Everyone holding leads. */
  agents: string[];
}

export const DIRECT_SOURCE = "Direct / Manual Entry";

/** Settings' Lead Source Breakdown: most leads first, equal counts in lead-list order. */
export function leadSourceRows(rows: LeadSourceCount[]): { name: string; count: number; percent: number }[] {
  const merged = new Map<string, { count: number; first: number }>();
  for (const r of rows) {
    const name = r.label || DIRECT_SOURCE;
    const prev = merged.get(name);
    merged.set(name, { count: (prev?.count ?? 0) + r.count, first: Math.min(prev?.first ?? Infinity, r.first) });
  }
  const total = rows.reduce((s, r) => s + r.count, 0) || 1;
  return Array.from(merged)
    .sort(([, a], [, b]) => b.count - a.count || a.first - b.first)
    .map(([name, { count }]) => ({ name, count, percent: (count / total) * 100 }));
}

const ymd = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

/** Connected Apps' Meta totals: this vs last month and the last 14 days, by local calendar day. */
export function metaLeadSummary(days: LeadDayCount[], now: Date = new Date()) {
  const monthOf = (d: Date) => ymd(d).slice(0, 7);
  const thisMonthKey = monthOf(now);
  const lastMonthKey = monthOf(new Date(now.getFullYear(), now.getMonth() - 1, 1));
  const sum = (keep: (day: string) => boolean) => days.reduce((s, d) => s + (keep(d.day) ? d.count : 0), 0);
  const thisMonth = sum(day => day.slice(0, 7) === thisMonthKey);
  const lastMonth = sum(day => day.slice(0, 7) === lastMonthKey);
  const byDay = new Map(days.map(d => [d.day, d.count]));
  const trend = Array.from({ length: 14 }, (_, k) =>
    byDay.get(ymd(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 13 + k))) ?? 0);
  return {
    total: sum(() => true),
    thisMonth,
    lastMonth,
    monthChangePct: lastMonth > 0 ? Math.round(((thisMonth - lastMonth) / lastMonth) * 100) : null,
    trend
  };
}
