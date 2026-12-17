// Run: npm test
// The Marketing Dashboard's charts must never lose a lead (src/lib/leadTrend.ts).
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildLeadTrend, groupCounts } from "../src/lib/leadTrend.ts";

const row = (day, status, count) => ({ day, status, count });
const byStatus = r => r.status;
const sum = trend => trend.series.reduce((s, g) => s + g.data.reduce((a, b) => a + b, 0), 0);
const today = "2026-12-16";

test("small groups fold into one without losing leads", () => {
  const rows = [row("2026-12-01", "A", 5), row("2026-12-01", "B", 3), row("2026-12-02", "C", 2), row("2026-12-02", "D", 1)];
  assert.deepEqual(groupCounts(rows, byStatus, 3), [{ name: "A", total: 5 }, { name: "B", total: 3 }, { name: "All others", total: 3 }]);
  assert.equal(sum(buildLeadTrend(rows, byStatus, { today, max: 3 })), 11);
});

test("a short range has a point for every day, empty ones too, and stops at today", () => {
  const trend = buildLeadTrend([row("2026-12-10", "A", 4)], byStatus, { from: "2026-12-01", to: "2026-12-31", today, max: 8 });
  assert.equal(trend.monthly, false);
  assert.equal(trend.labels.length, 16);
  assert.deepEqual(trend.series[0].data.filter(Boolean), [4]);
  assert.equal(trend.series[0].data[9], 4);
});

test("All Time over a long period is drawn per month", () => {
  const rows = [row("2025-07-31", "A", 1), row("2026-12-13", "A", 2)];
  const trend = buildLeadTrend(rows, byStatus, { today, max: 8 });
  assert.equal(trend.monthly, true);
  assert.equal(trend.labels.length, 18);
  assert.equal(sum(trend), 3);
});

test("one day gives one point, no leads gives none", () => {
  assert.equal(buildLeadTrend([row(today, "A", 1)], byStatus, { from: today, to: today, today, max: 8 }).labels.length, 1);
  assert.deepEqual(buildLeadTrend([], byStatus, { today, max: 8 }).series, []);
});
