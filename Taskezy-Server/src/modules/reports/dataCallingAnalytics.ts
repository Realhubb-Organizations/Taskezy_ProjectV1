// Data Calling Analytics (the website's Data Calling page, Analytics tab),
// counted here instead of in the browser. The rules are the page's own, moved
// as they were (frontend data-calling/page.tsx before Step 5, and
// lib/dataCallingResults.ts):
// - the leads: Data Calling leads, leads taken off Data Calling but kept in
//   Leads, and deleted ones as they were when deleted (migrations 065, 066);
// - uploads count on the upload day, call results on the day the result was
//   set (else the upload day), Calls Made on the call's day (business timezone);
// - Salesperson Performance gives each salesperson the leads they were given
//   and their own results, kept after a reassignment (migration 070);
// - a lead's group is its sub-source, else its source.

import { CALL_STATUSES, subStatusesFor, type CallStatus } from "../leads/callResults";

/** A lead as the Analytics tab counts it (a salesperson's own copy carries their result). */
export interface AnalyticsLead {
  id: string;
  name: string;
  phone: string;
  agentId: string | null;
  agentName: string | null;
  /** Sub-source, else source. */
  sub: string | null;
  statusCode: string;
  callStatus: CallStatus | null;
  callSubStatus: string | null;
  callStatusAt: string | null;
  /** Upload day, YYYY-MM-DD (business timezone). */
  createdDay: string | null;
  /** The day its call result counts: when the result was set, else the upload day. */
  resultDay: string | null;
  deleted: boolean;
}

/** [leadId, callerId, day] — one per lead, caller and day called with the Call button. */
export type CallDay = [string, string, string];

export interface AgentAssignment { leadId: string; agentId: string; day: string | null }
export interface AgentResult {
  leadId: string;
  agentId: string;
  callStatus: string | null;
  callSubStatus: string | null;
  callStatusAt: string | null;
  statusDay: string | null;
  statusCode: string | null;
}

export interface AnalyticsData {
  leads: AnalyticsLead[];
  callDays: CallDay[];
  assignments: AgentAssignment[];
  results: AgentResult[];
  /** Active users' names, as the website writes them. */
  userNameById: Map<string, string>;
}

export interface AnalyticsViewer {
  /** Admin, Marketing or HR: every row. Otherwise a manager: their direct reports' rows. */
  isAdmin: boolean;
  name: string;
  /** Names of the viewer's direct reports (active users). */
  teamNames: Set<string>;
}

export interface AnalyticsScope {
  /** Calendar range, both ends included; none = every day. */
  range?: { start: string; end: string };
  /** Sub-Source filter; [] = every sub-source. */
  subSources: string[];
}

export interface PerformanceRow {
  name: string;
  totalLeads: number;
  callsMade: number;
  uniqueCallsMade: number;
  connected: number;
  qualifiedLeads: number;
  unqualifiedLeads: number;
  rnr: number;
  siteVisits: number;
  qualificationRate: string;
}

export const ANALYTICS_CARDS = [
  "Total Leads Assigned", "Calls Made", "Qualified Leads", "Call Back", "RNR", "Not Reachable", "Unqualified", "Not Qualified"
] as const;
export type AnalyticsCard = (typeof ANALYTICS_CARDS)[number];
export const PERF_METRICS = ["total", "calls", "connected", "qualified", "rnr", "unqualified", "siteVisits"] as const;
export type PerfMetric = (typeof PERF_METRICS)[number];
export type AnalyticsListPick =
  | { card: AnalyticsCard }
  | { by: "salesperson" | "source"; name: string; metric: PerfMetric; agent?: string };

const SITE_VISIT_CODES = new Set(["SITE_VISIT_SCHEDULED", "SITE_VISIT_DONE"]);

/** Old results from before migration 068 read as the new ones; anything else is "not called". */
export function normalizeCallResult(status: string | null, sub: string | null): { callStatus: CallStatus | null; callSubStatus: string | null } {
  if (status === "Called") return { callStatus: "RNR", callSubStatus: null };
  if (status === "Wrong Number") return { callStatus: "Not Reachable", callSubStatus: "Invalid Number" };
  const callStatus = CALL_STATUSES.find(s => s === status) ?? null;
  if (!callStatus) return { callStatus: null, callSubStatus: null };
  return { callStatus, callSubStatus: subStatusesFor(callStatus).find(s => s === sub) ?? null };
}

const isQualified = (l: AnalyticsLead) => l.callStatus === "Connected" && l.callSubStatus === "Qualified";
const isUnqualified = (l: AnalyticsLead) => l.callStatus === "Connected" && l.callSubStatus === "Unqualified";
const isNotQualified = (l: AnalyticsLead) => !!l.callStatus && !isQualified(l);

/** "Connected · Qualified", "RNR", or "—" when not called (the lists' Call Result column). */
export function callResultLabel(l: Pick<AnalyticsLead, "callStatus" | "callSubStatus">): string {
  if (!l.callStatus) return "—";
  return l.callSubStatus ? `${l.callStatus} · ${l.callSubStatus}` : l.callStatus;
}
export const CALL_RESULT_ORDER = [
  "Connected · Qualified", "Connected · Unqualified", "Connected", "Call Back", "RNR",
  "Not Reachable · Switch Off", "Not Reachable · Invalid Number", "Not Reachable · Never Responded",
  "Not Reachable · Out of Service", "Not Reachable", "—"
];

const countLeadDays = (calls: CallDay[]) => new Set(calls.map(([leadId, , day]) => `${leadId}|${day}`)).size;
const countLeads = (calls: CallDay[]) => new Set(calls.map(([leadId]) => leadId)).size;
const qualificationRate = (qualified: number, unique: number) => (unique > 0 ? `${((qualified / unique) * 100).toFixed(1)}%` : "0.0%");
const byTotalThenName = (a: PerformanceRow, b: PerformanceRow) => b.totalLeads - a.totalLeads || a.name.localeCompare(b.name);

/** The lead lists every Analytics number is counted from. */
function analyticsSets(data: AnalyticsData, scope: AnalyticsScope) {
  const { range, subSources } = scope;
  const inRange = (day: string | null) => !range || (!!day && day >= range.start && day <= range.end);
  const picked = new Set(subSources);
  const inSub = (l: AnalyticsLead) => picked.size === 0 || picked.has(l.sub ?? "");
  const leadById = new Map(data.leads.map(l => [l.id, l]));

  const dateFiltered = data.leads.filter(l => inRange(l.createdDay));
  const resultLeads = data.leads.filter(l => inRange(l.resultDay));
  const subLeads = dateFiltered.filter(inSub);
  const subResultLeads = resultLeads.filter(inSub);
  const calls = data.callDays.filter(([leadId, , day]) => {
    const l = leadById.get(leadId);
    return !!l && inSub(l) && inRange(day);
  });

  // Each salesperson's own copy of a lead they were given: the current owner's
  // is the lead itself; an earlier owner's carries their own last result.
  const resultOf = new Map(data.results.map(r => [`${r.leadId}|${r.agentId}`, r]));
  const copyFor = (base: AnalyticsLead, agentId: string): AnalyticsLead | null => {
    if (base.agentId === agentId) return base;
    const agentName = data.userNameById.get(agentId);
    if (!agentName) return null;
    const r = resultOf.get(`${base.id}|${agentId}`);
    const callStatusAt = r?.callStatusAt ?? null;
    return {
      ...base,
      agentId,
      agentName,
      ...normalizeCallResult(r?.callStatus ?? null, r?.callSubStatus ?? null),
      callStatusAt,
      resultDay: callStatusAt ? r?.statusDay ?? null : base.createdDay,
      statusCode: r?.statusCode ?? "NEW_LEAD"
    };
  };
  const salespersonUploaded: AnalyticsLead[] = [];
  data.assignments.forEach(a => {
    const base = leadById.get(a.leadId);
    if (!base || !inSub(base) || !inRange(a.day)) return;
    const copy = copyFor(base, a.agentId);
    if (copy) salespersonUploaded.push(copy);
  });
  const salespersonCalled: AnalyticsLead[] = [...subResultLeads];
  data.results.forEach(r => {
    const base = leadById.get(r.leadId);
    if (!base || base.agentId === r.agentId || !inSub(base)) return;
    const copy = copyFor(base, r.agentId);
    if (copy?.callStatus && inRange(copy.resultDay)) salespersonCalled.push(copy);
  });

  return { leadById, inSub, dateFiltered, resultLeads, subLeads, subResultLeads, calls, salespersonUploaded, salespersonCalled };
}

/** One row per group: totals and site visits from `uploaded`, call results from `called`. */
function performanceRows(uploaded: AnalyticsLead[], called: AnalyticsLead[], groupBy: (l: AnalyticsLead) => string | null | undefined): PerformanceRow[] {
  const groups = new Map<string, { uploaded: AnalyticsLead[]; called: AnalyticsLead[] }>();
  const add = (list: AnalyticsLead[], kind: "uploaded" | "called") => list.forEach(l => {
    const key = groupBy(l);
    if (!key) return;
    const group = groups.get(key) ?? { uploaded: [], called: [] };
    group[kind].push(l);
    groups.set(key, group);
  });
  add(uploaded, "uploaded");
  add(called, "called");
  return Array.from(groups.entries()).map(([name, g]) => ({
    name,
    totalLeads: g.uploaded.length,
    callsMade: 0,
    uniqueCallsMade: 0,
    connected: g.called.filter(l => l.callStatus === "Connected").length,
    qualifiedLeads: g.called.filter(isQualified).length,
    unqualifiedLeads: g.called.filter(isNotQualified).length,
    rnr: g.called.filter(l => l.callStatus === "RNR").length,
    siteVisits: g.uploaded.filter(l => SITE_VISIT_CODES.has(l.statusCode)).length,
    qualificationRate: "0.0%"
  }));
}

/** Calls Made (lead-days) and Unique Calls Made per row from the Call button's records; rows with calls only are added. */
function withCallsMade(rows: PerformanceRow[], calls: CallDay[], keyOf: (call: CallDay) => string | null | undefined): PerformanceRow[] {
  const byKey = new Map<string, CallDay[]>();
  calls.forEach(c => {
    const key = keyOf(c);
    if (!key) return;
    const list = byKey.get(key);
    if (list) list.push(c); // this function's own lists
    else byKey.set(key, [c]);
  });
  const fill = (row: PerformanceRow, rowCalls: CallDay[]): PerformanceRow => {
    const uniqueCallsMade = countLeads(rowCalls);
    return { ...row, callsMade: countLeadDays(rowCalls), uniqueCallsMade, qualificationRate: qualificationRate(row.qualifiedLeads, uniqueCallsMade) };
  };
  const names = new Set(rows.map(r => r.name));
  const extra = [...byKey.keys()].filter(name => !names.has(name)).map(name => ({
    name, totalLeads: 0, callsMade: 0, uniqueCallsMade: 0, connected: 0, qualifiedLeads: 0, unqualifiedLeads: 0, rnr: 0, siteVisits: 0, qualificationRate: "0.0%"
  }));
  return [...rows, ...extra].map(r => fill(r, byKey.get(r.name) ?? [])).sort(byTotalThenName);
}

/** The chart's days, from..to, at most 31. */
export function chartDaysOf(from?: string, to?: string): string[] {
  if (!from || !to) return [];
  const days: string[] = [];
  const cursor = new Date(`${from}T00:00:00Z`);
  const last = new Date(`${to}T00:00:00Z`);
  while (cursor <= last && days.length < 31) {
    days.push(cursor.toISOString().slice(0, 10));
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return days;
}

export const ANALYTICS_CHART_METRICS = ["Qualified", "RNR", "Calls Made", "Total Leads", "Not Qualified"] as const;
export type ChartMetric = (typeof ANALYTICS_CHART_METRICS)[number];

/** Everything the Analytics tab shows, for one calendar range and Sub-Source pick. `chartDays`: the chart's days. */
export function computeAnalytics(data: AnalyticsData, scope: AnalyticsScope, viewer: AnalyticsViewer, chartDays: string[]) {
  const s = analyticsSets(data, scope);
  const nameOf = (agentId: string) => data.userNameById.get(agentId);

  const summary = {
    totalAssigned: s.subLeads.filter(l => !!l.agentName).length,
    callsMade: countLeadDays(s.calls),
    qualifiedLeads: s.subResultLeads.filter(isQualified).length,
    callBack: s.subResultLeads.filter(l => l.callStatus === "Call Back").length,
    rnr: s.subResultLeads.filter(l => l.callStatus === "RNR").length,
    notReachable: s.subResultLeads.filter(l => l.callStatus === "Not Reachable").length,
    unqualified: s.subResultLeads.filter(isUnqualified).length,
    notQualified: s.subResultLeads.filter(isNotQualified).length
  };

  const allSalespersonRows = withCallsMade(
    performanceRows(s.salespersonUploaded, s.salespersonCalled, l => l.agentName),
    s.calls,
    ([, agentId]) => nameOf(agentId)
  );
  const salespersonRows = viewer.isAdmin ? allSalespersonRows : allSalespersonRows.filter(r => viewer.teamNames.has(r.name));

  // Source Performance is across every source (no Sub-Source filter on its leads).
  const sourceRows = withCallsMade(
    performanceRows(s.dateFiltered, s.resultLeads, l => l.sub),
    s.calls,
    ([leadId]) => s.leadById.get(leadId)?.sub
  );
  const visible = (name: string) => viewer.isAdmin || viewer.teamNames.has(name) || name === viewer.name;
  const subSourceRows: Record<string, PerformanceRow[]> = {};
  sourceRows.forEach(({ name: sub }) => {
    subSourceRows[sub] = withCallsMade(
      performanceRows(s.dateFiltered.filter(l => l.sub === sub), s.resultLeads.filter(l => l.sub === sub), l => l.agentName),
      s.calls,
      ([leadId, agentId]) => (s.leadById.get(leadId)?.sub === sub ? nameOf(agentId) : undefined)
    ).filter(r => visible(r.name)).sort((a, b) => a.name.localeCompare(b.name));
  });

  const chart = chartDays.map(day => {
    const results = s.subResultLeads.filter(l => l.resultDay === day);
    const values: Record<ChartMetric, number> = {
      "Qualified": results.filter(isQualified).length,
      "RNR": results.filter(l => l.callStatus === "RNR").length,
      // Every call on that day (the chart's days are inside the calendar range).
      "Calls Made": countLeadDays(data.callDays.filter(([leadId, , d]) => {
        const l = s.leadById.get(leadId);
        return d === day && !!l && s.inSub(l);
      })),
      "Total Leads": s.subLeads.filter(l => l.createdDay === day).length,
      "Not Qualified": results.filter(isNotQualified).length
    };
    return { day, values };
  });

  const sources = Array.from(new Set(data.leads.map(l => l.sub).filter((v): v is string => !!v))).sort();
  return { summary, salespersonRows, sourceRows, subSourceRows, chart, sources };
}

/** Leads called (calls on the list), each once, in the leads' own order. */
function calledLeads(calls: CallDay[], from: AnalyticsLead[]): AnalyticsLead[] {
  const ids = new Set(calls.map(([leadId]) => leadId));
  return from.filter(l => ids.has(l.id));
}

/** The leads behind one Analytics number (a card, or a Performance-table number). */
export function analyticsList(data: AnalyticsData, scope: AnalyticsScope, pick: AnalyticsListPick): AnalyticsLead[] {
  const s = analyticsSets(data, scope);
  if ("card" in pick) {
    switch (pick.card) {
      case "Total Leads Assigned": return s.subLeads.filter(l => !!l.agentName);
      case "Calls Made": return calledLeads(s.calls, data.leads);
      case "Qualified Leads": return s.subResultLeads.filter(isQualified);
      case "Call Back": return s.subResultLeads.filter(l => l.callStatus === "Call Back");
      case "RNR": return s.subResultLeads.filter(l => l.callStatus === "RNR");
      case "Not Reachable": return s.subResultLeads.filter(l => l.callStatus === "Not Reachable");
      case "Unqualified": return s.subResultLeads.filter(isUnqualified);
      case "Not Qualified": return s.subResultLeads.filter(isNotQualified);
      default: { const never: never = pick.card; throw new Error(`Unknown card ${String(never)}`); }
    }
  }
  const { by, name, metric, agent } = pick;
  const bySalesperson = by === "salesperson";
  const inRow = (l: AnalyticsLead) => (bySalesperson ? l.agentName === name : l.sub === name && (agent === undefined || l.agentName === agent));
  const uploaded = (bySalesperson ? s.salespersonUploaded : s.dateFiltered).filter(inRow);
  const called = (bySalesperson ? s.salespersonCalled : s.resultLeads).filter(inRow);
  const nameOf = (agentId: string) => data.userNameById.get(agentId);
  switch (metric) {
    case "total": return uploaded;
    case "siteVisits": return uploaded.filter(l => SITE_VISIT_CODES.has(l.statusCode));
    case "connected": return called.filter(l => l.callStatus === "Connected");
    case "qualified": return called.filter(isQualified);
    case "rnr": return called.filter(l => l.callStatus === "RNR");
    case "unqualified": return called.filter(isNotQualified);
    case "calls": return calledLeads(s.calls.filter(([leadId, agentId]) =>
      (bySalesperson ? nameOf(agentId) : s.leadById.get(leadId)?.sub) === name &&
      (agent === undefined || nameOf(agentId) === agent)), data.leads);
    default: { const never: never = metric; throw new Error(`Unknown metric ${String(never)}`); }
  }
}

/** A list's page after the list's own search (name, phone, salesperson) and Call Result filter; `callResults`: the results in the whole list. */
export function filterAnalyticsList(list: AnalyticsLead[], search: string, callResults: string[], page: number, pageSize: number) {
  const q = search.trim().toLowerCase();
  const present = new Set(list.map(callResultLabel));
  const shown = list.filter(l =>
    (!q || l.name.toLowerCase().includes(q) || l.phone.includes(q) || (l.agentName || "").toLowerCase().includes(q)) &&
    (callResults.length === 0 || callResults.includes(callResultLabel(l)))
  );
  const totalPages = Math.max(1, Math.ceil(shown.length / pageSize));
  const current = Math.min(Math.max(1, page), totalPages);
  return {
    rows: shown.slice((current - 1) * pageSize, current * pageSize),
    totalCount: shown.length,
    page: current,
    callResultOptions: CALL_RESULT_ORDER.filter(r => present.has(r))
  };
}
