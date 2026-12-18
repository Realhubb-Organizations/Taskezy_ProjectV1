// Run: npm test
// The Data Calling cards ask the server for the Date Range the page shows (src/lib/apiClient.ts apiGetDataCallingSummary).
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { registerHooks } from "node:module";
import { fileURLToPath } from "node:url";
import ts from "typescript";

// apiClient.ts is written for the bundler: add the missing ".ts" and compile it here.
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
const api = await import("../src/lib/apiClient.ts");
const { presetBounds } = await import("../src/lib/datePresets.ts");

const cards = { totalAssigned: 5, callsMade: 4, qualifiedLeads: 1, callBack: 0, rnr: 2, notReachable: 1, unqualified: 1, notQualified: 4 };
let asked;
globalThis.fetch = async url => {
  asked.push(new URL(url));
  if (new URL(url).pathname.endsWith("/auth/login")) return Response.json({ success: true, data: { accessToken: "t", user: {} } });
  return Response.json({ success: true, data: cards });
};

beforeEach(async () => {
  asked = [];
  api.clearApiSession();
  await api.apiLogin("a@example.com", "x");
  asked = [];
});

test("All Time asks for every day", async () => {
  assert.deepEqual(await api.apiGetDataCallingSummary(presetBounds("all", null)), cards);
  assert.equal(asked[0].pathname, "/api/v1/reports/data-calling/summary");
  assert.equal(asked[0].search, "");
});

test("a date range is sent as the same days the page counts", async () => {
  const now = new Date(2026, 11, 18, 9, 0);
  await api.apiGetDataCallingSummary(presetBounds("week", null, now));
  assert.equal(asked[0].searchParams.get("dateFrom"), "2026-12-12");
  assert.equal(asked[0].searchParams.get("dateTo"), "2026-12-18");
});

test("a custom range keeps its start and end day", async () => {
  await api.apiGetDataCallingSummary(presetBounds("custom", { start: "2026-11-01", end: "2026-11-30" }));
  assert.equal(asked[0].searchParams.get("dateFrom"), "2026-11-01");
  assert.equal(asked[0].searchParams.get("dateTo"), "2026-11-30");
});
