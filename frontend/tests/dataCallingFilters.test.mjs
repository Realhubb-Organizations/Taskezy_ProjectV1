// Run: npm test
// Data Calling's table and card lists ask the server for exactly the leads the
// page used to filter itself (src/lib/dataCallingFilters.ts, src/lib/apiClient.ts).
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { registerHooks } from "node:module";
import { fileURLToPath } from "node:url";
import ts from "typescript";

registerHooks({
  resolve: (name, context, next) => next(/^\.\.?\/[^.]+$/.test(name) ? `${name}.ts` : name, context),
  load: (url, context, next) =>
    url.endsWith(".ts")
      ? {
          format: "module",
          shortCircuit: true,
          source: ts.transpileModule(fs.readFileSync(fileURLToPath(url), "utf8"), {
            compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 }
          }).outputText
        }
      : next(url, context)
});
const { dataCallingTableFilters, dataCallingCardFilters, DATA_CALLING_CARDS } = await import("../src/lib/dataCallingFilters.ts");
const api = await import("../src/lib/apiClient.ts");

const noFilters = { search: "", callResults: [], qualifications: [], agents: [], subSources: [], properties: [] };

test("table: the Date Range card and the calendar both apply (the days in both)", () => {
  const f = dataCallingTableFilters({ ...noFilters, cardRange: { dateFrom: "2026-12-01", dateTo: "2026-12-31" }, calendar: { start: "2026-11-20", end: "2026-12-10" } });
  assert.equal(f.dateFrom, "2026-12-01");
  assert.equal(f.dateTo, "2026-12-10");
  assert.equal(f.dataCallingOnly, true);
  assert.equal(f.searchIn, "name");
});

test("table: no range on either side means every day", () => {
  const f = dataCallingTableFilters({ ...noFilters, cardRange: {}, calendar: null });
  assert.equal(f.dateFrom, undefined);
  assert.equal(f.dateTo, undefined);
  const g = dataCallingTableFilters({ ...noFilters, cardRange: {}, calendar: { start: "2026-12-05", end: "2026-12-05" } });
  assert.deepEqual([g.dateFrom, g.dateTo], ["2026-12-05", "2026-12-05"]);
});

test("table: ranges that don't meet give no leads, not every lead", () => {
  const f = dataCallingTableFilters({ ...noFilters, cardRange: { dateFrom: "2026-12-18", dateTo: "2026-12-18" }, calendar: { start: "2026-11-01", end: "2026-11-30" } });
  assert.ok(f.dateFrom > f.dateTo);
});

test("table: each column filter goes to its own server filter", () => {
  const f = dataCallingTableFilters({
    search: "  Ravi ", callResults: ["RNR", "—"], qualifications: ["Qualified"], agents: ["Asha K"], subSources: ["Batch 1"], properties: ["Not set"], cardRange: {}, calendar: null
  });
  assert.equal(f.search, "Ravi");
  assert.deepEqual(f.dcCallResult, ["RNR", "—"]);
  assert.deepEqual(f.dcQualification, ["Qualified"]);
  assert.deepEqual(f.agentName, ["Asha K"]);
  assert.deepEqual(f.subSource, ["Batch 1"]);
  assert.deepEqual(f.dcProperty, ["Not set"]);
});

test("cards: each card list uses its card's rule and day", () => {
  const b = { dateFrom: "2026-12-01", dateTo: "2026-12-31" };
  const c = name => dataCallingCardFilters(name, b);
  assert.deepEqual(DATA_CALLING_CARDS.length, 8);
  assert.equal(c("Total Leads Assigned").assignedOnly, true);
  assert.deepEqual([c("Total Leads Assigned").dateFrom, c("Total Leads Assigned").resultFrom], ["2026-12-01", undefined]);
  assert.deepEqual(c("Qualified Leads").dcQualification, ["Qualified"]);
  assert.deepEqual(c("Unqualified").dcQualification, ["Unqualified"]);
  assert.deepEqual(c("RNR").dcCallResult, ["RNR"]);
  assert.deepEqual(c("Call Back").dcCallResult, ["Call Back"]);
  assert.deepEqual(c("Not Reachable").dcCallResult, ["Not Reachable"]);
  assert.equal(c("Not Qualified").callNotQualified, true);
  assert.deepEqual(c("Not Qualified").dcCallResult, ["Connected", "Call Back", "RNR", "Not Reachable"]);
  assert.deepEqual([c("RNR").resultFrom, c("RNR").resultTo, c("RNR").dateFrom], ["2026-12-01", "2026-12-31", undefined]);
  assert.equal(c("Calls Made").calledAny, true);
  assert.deepEqual([c("Calls Made").calledFrom, c("Calls Made").calledTo], ["2026-12-01", "2026-12-31"]);
  for (const name of DATA_CALLING_CARDS) assert.equal(c(name).dataCallingOnly, true, name);
});

let asked;
globalThis.fetch = async url => {
  asked.push(new URL(url));
  const path = new URL(url).pathname;
  const data = path.endsWith("/ids") ? { ids: ["a"], totalCount: 1 } : path.endsWith("/options") ? { callResults: [] } : [];
  return new Response(JSON.stringify({ success: true, data, meta: { page: 1, pageSize: 10, totalCount: 0, totalPages: 1 } }), { status: 200, headers: { "Content-Type": "application/json" } });
};
beforeEach(() => { asked = []; });

test("the new filters are sent to the server", async () => {
  await api.apiListLeadsPage(2, 10, {
    dataCallingOnly: true, search: "ra", searchIn: "name", dcCallResult: ["RNR", "—"], dcQualification: ["Qualified"], dcResultLabel: ["Not Reachable · Switch Off"],
    dcProperty: ["Not set"], agentName: ["Asha K"], calledAny: true, calledFrom: "2026-12-01"
  });
  const q = asked[0].searchParams;
  assert.equal(asked[0].pathname, "/api/v1/leads");
  assert.deepEqual(q.getAll("dcCallResult"), ["RNR", "—"]);
  assert.deepEqual(q.getAll("dcQualification"), ["Qualified"]);
  assert.deepEqual(q.getAll("dcResultLabel"), ["Not Reachable · Switch Off"]);
  assert.deepEqual(q.getAll("dcProperty"), ["Not set"]);
  assert.deepEqual(q.getAll("agentName"), ["Asha K"]);
  assert.equal(q.get("searchIn"), "name");
  assert.equal(q.get("calledAny"), "true");
  assert.equal(q.get("page"), "2");
});

test("Delete All asks for every matching id with the same filters, never a saved copy", async () => {
  const r1 = await api.apiListLeadIds({ dataCallingOnly: true, dcCallResult: ["RNR"] });
  await api.apiListLeadIds({ dataCallingOnly: true, dcCallResult: ["RNR"] });
  assert.deepEqual(r1, { ids: ["a"], totalCount: 1 });
  assert.equal(asked.length, 2);
  assert.equal(asked[0].pathname, "/api/v1/leads/ids");
  assert.deepEqual(asked[0].searchParams.getAll("dcCallResult"), ["RNR"]);
  assert.equal(asked[0].searchParams.get("page"), null);
});

test("filter choices come from the server for the same leads", async () => {
  await api.apiGetDataCallingFilterOptions({ dataCallingOnly: true, assignedOnly: true });
  assert.equal(asked[0].pathname, "/api/v1/leads/data-calling/options");
  assert.equal(asked[0].searchParams.get("assignedOnly"), "true");
});
