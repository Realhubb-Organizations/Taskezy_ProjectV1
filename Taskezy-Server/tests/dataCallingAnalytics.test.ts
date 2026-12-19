// Run: npm test
// Data Calling Analytics counted on the server (Step 5): the page's own rules —
// result days, deleted leads, each salesperson's own history (migration 070),
// a manager's rows, and the lists behind the numbers.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  analyticsList, chartDaysOf, computeAnalytics, filterAnalyticsList, normalizeCallResult,
  type AnalyticsData, type AnalyticsLead, type AnalyticsViewer
} from "../src/modules/reports/dataCallingAnalytics";
import { analyticsLeadsQuerySchema, analyticsQuerySchema, canSeeDataCallingAnalytics, scopeOf } from "../src/modules/reports/dataCallingAnalytics.schema";

const lead = (over: Partial<AnalyticsLead> & { id: string }): AnalyticsLead => ({
  name: `Lead ${over.id}`, phone: "9800000000", agentId: "asha", agentName: "Asha", sub: "Batch A", statusCode: "NEW_LEAD",
  callStatus: null, callSubStatus: null, callStatusAt: null, createdDay: "2026-12-01", resultDay: "2026-12-01", deleted: false,
  ...over
});

// Asha (current owner) and Ravi (had L2 before; his own result was Connected · Qualified).
const data: AnalyticsData = {
  leads: [
    lead({ id: "L1", callStatus: "Connected", callSubStatus: "Qualified", callStatusAt: "x", resultDay: "2026-12-05" }),
    lead({ id: "L2", callStatus: "RNR", callStatusAt: "x", resultDay: "2026-12-02", statusCode: "SITE_VISIT_DONE" }),
    lead({ id: "L3", sub: "Batch B", createdDay: "2026-11-20", resultDay: "2026-11-20" }),
    lead({ id: "D1", deleted: true, phone: "", callStatus: "Call Back", callStatusAt: "x", resultDay: "2026-12-03" })
  ],
  callDays: [["L1", "asha", "2026-12-05"], ["L1", "asha", "2026-12-06"], ["L2", "ravi", "2026-12-01"], ["D1", "asha", "2026-12-03"]],
  assignments: [
    { leadId: "L1", agentId: "asha", day: "2026-12-01" },
    { leadId: "L2", agentId: "ravi", day: "2026-12-01" },
    { leadId: "L2", agentId: "asha", day: "2026-12-02" },
    { leadId: "L3", agentId: "asha", day: "2026-11-20" },
    { leadId: "D1", agentId: "asha", day: "2026-12-01" },
    { leadId: "L1", agentId: "gone", day: "2026-12-01" } // not an active user: not counted
  ],
  results: [{ leadId: "L2", agentId: "ravi", callStatus: "Connected", callSubStatus: "Qualified", callStatusAt: "x", statusDay: "2026-12-01", statusCode: "NEW_LEAD" }],
  userNameById: new Map([["asha", "Asha"], ["ravi", "Ravi"], ["manju", "Manju"]])
};
const admin: AnalyticsViewer = { isAdmin: true, name: "Admin", teamNames: new Set() };
const december = { range: { start: "2026-12-01", end: "2026-12-31" }, subSources: [] };

test("old call results read as the new ones", () => {
  assert.deepEqual(normalizeCallResult("Called", null), { callStatus: "RNR", callSubStatus: null });
  assert.deepEqual(normalizeCallResult("Wrong Number", null), { callStatus: "Not Reachable", callSubStatus: "Invalid Number" });
  assert.deepEqual(normalizeCallResult("Connected", "Switch Off"), { callStatus: "Connected", callSubStatus: null });
  assert.deepEqual(normalizeCallResult("Something", "Qualified"), { callStatus: null, callSubStatus: null });
});

test("cards: uploads by upload day, results by result day, Calls Made by lead-days; deleted leads still count", () => {
  const { summary } = computeAnalytics(data, december, admin, []);
  assert.deepEqual(summary, { totalAssigned: 3, callsMade: 4, qualifiedLeads: 1, callBack: 1, rnr: 1, notReachable: 0, unqualified: 0, notQualified: 2 });
  const all = computeAnalytics(data, { subSources: [] }, admin, []).summary;
  assert.equal(all.totalAssigned, 4);
  const batchB = computeAnalytics(data, { subSources: ["Batch B"] }, admin, []).summary;
  assert.equal(batchB.totalAssigned, 1);
  assert.equal(batchB.callsMade, 0);
});

test("Salesperson Performance keeps an earlier owner's lead and own result", () => {
  const { salespersonRows } = computeAnalytics(data, december, admin, []);
  const ravi = salespersonRows.find(r => r.name === "Ravi");
  assert.deepEqual(ravi && { total: ravi.totalLeads, qualified: ravi.qualifiedLeads, calls: ravi.callsMade, rate: ravi.qualificationRate }, { total: 1, qualified: 1, calls: 1, rate: "100.0%" });
  const asha = salespersonRows.find(r => r.name === "Asha");
  assert.deepEqual(asha && { total: asha.totalLeads, siteVisits: asha.siteVisits, rnr: asha.rnr, calls: asha.callsMade, unique: asha.uniqueCallsMade }, { total: 3, siteVisits: 1, rnr: 1, calls: 3, unique: 2 });
  assert.deepEqual(salespersonRows.map(r => r.name), ["Asha", "Ravi"]);
});

test("a manager sees only their direct reports' rows (and themself under a sub-source)", () => {
  const manager: AnalyticsViewer = { isAdmin: false, name: "Asha", teamNames: new Set(["Ravi"]) };
  const r = computeAnalytics(data, december, manager, []);
  assert.deepEqual(r.salespersonRows.map(x => x.name), ["Ravi"]);
  assert.deepEqual(r.subSourceRows["Batch A"].map(x => x.name), ["Asha", "Ravi"]);
  const stranger: AnalyticsViewer = { isAdmin: false, name: "Manju", teamNames: new Set() };
  assert.deepEqual(computeAnalytics(data, december, stranger, []).subSourceRows["Batch A"], []);
});

test("Source Performance and the chart", () => {
  const r = computeAnalytics(data, december, admin, chartDaysOf("2026-12-01", "2026-12-03"));
  assert.deepEqual(r.sourceRows.map(x => [x.name, x.totalLeads, x.callsMade]), [["Batch A", 3, 4]]);
  assert.deepEqual(r.chart.map(c => c.values["Total Leads"]), [3, 0, 0]);
  assert.deepEqual(r.chart.map(c => c.values["Calls Made"]), [1, 0, 1]);
  assert.deepEqual(r.chart.map(c => c.values["RNR"]), [0, 1, 0]);
  assert.deepEqual(r.sources, ["Batch A", "Batch B"]);
});

test("the chart has at most 31 days", () => {
  assert.equal(chartDaysOf("2026-01-01", "2026-12-31").length, 31);
  assert.deepEqual(chartDaysOf("2026-02-27", "2026-03-01"), ["2026-02-27", "2026-02-28", "2026-03-01"]);
  assert.deepEqual(chartDaysOf(undefined, "2026-03-01"), []);
});

test("the lists behind the numbers match them", () => {
  assert.deepEqual(analyticsList(data, december, { card: "Calls Made" }).map(l => l.id), ["L1", "L2", "D1"]);
  const raviQualified = analyticsList(data, december, { by: "salesperson", name: "Ravi", metric: "qualified" });
  assert.deepEqual(raviQualified.map(l => [l.id, l.agentName, l.callStatus]), [["L2", "Ravi", "Connected"]]);
  const sub = analyticsList(data, december, { by: "source", name: "Batch A", metric: "calls", agent: "Asha" });
  assert.deepEqual(sub.map(l => l.id), ["L1", "D1"]);
});

test("a list's search, Call Result filter and pages", () => {
  const list = analyticsList(data, { subSources: [] }, { card: "Total Leads Assigned" });
  const p = filterAnalyticsList(list, "", [], 2, 3);
  assert.deepEqual([p.totalCount, p.page, p.rows.map(l => l.id)], [4, 2, ["D1"]]);
  assert.deepEqual(p.callResultOptions, ["Connected · Qualified", "Call Back", "RNR", "—"]);
  assert.equal(filterAnalyticsList(list, "lead l3", [], 1, 10).totalCount, 1);
  assert.equal(filterAnalyticsList(list, "ASHA", [], 1, 10).totalCount, 4);
  assert.deepEqual(filterAnalyticsList(list, "", ["RNR", "—"], 1, 10).rows.map(l => l.id), ["L2", "L3"]);
  assert.equal(filterAnalyticsList(list, "", [], 99, 10).page, 1);
});

test("only Admin, Marketing / HR and sales managers have the Analytics tab", () => {
  const who = (role: string, department: string | null, roleType: string | null) => canSeeDataCallingAnalytics({ role, department, roleType });
  assert.equal(who("ADMIN", null, null), true);
  assert.equal(who("AGENT", "HR", null), true);
  assert.equal(who("AGENT", "MARKETING", null), true);
  assert.equal(who("AGENT", "SALES", "MANAGER"), true);
  assert.equal(who("AGENT", "SALES", "MEMBER"), false);
  assert.equal(who("AGENT", null, null), false);
  assert.equal(who("FINANCE", null, null), false);
});

test("a list asks for a card, or a Performance row and number, never both", () => {
  assert.equal(analyticsLeadsQuerySchema.safeParse({ card: "RNR" }).success, true);
  assert.equal(analyticsLeadsQuerySchema.safeParse({ by: "source", name: "Batch A", metric: "calls", agent: "Asha" }).success, true);
  assert.equal(analyticsLeadsQuerySchema.safeParse({}).success, false);
  assert.equal(analyticsLeadsQuerySchema.safeParse({ card: "RNR", by: "source" }).success, false);
  assert.equal(analyticsLeadsQuerySchema.safeParse({ by: "source", name: "Batch A" }).success, false);
  assert.equal(analyticsLeadsQuerySchema.safeParse({ card: "Everything" }).success, false);
  assert.equal(analyticsLeadsQuerySchema.safeParse({ card: "RNR", pageSize: "500" }).success, false);
  assert.equal(analyticsQuerySchema.safeParse({ dateFrom: "18-12-2026" }).success, false);
  const q = analyticsQuerySchema.parse({ dateFrom: "2026-12-01", dateTo: "2026-12-18", subSource: "Batch A" });
  assert.deepEqual(scopeOf(q), { range: { start: "2026-12-01", end: "2026-12-18" }, subSources: ["Batch A"] });
  assert.deepEqual(scopeOf(analyticsQuerySchema.parse({})), { range: undefined, subSources: [] });
});
