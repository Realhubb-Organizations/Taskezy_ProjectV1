// Run: npm test
// Settings and Connected Apps numbers from the server's counts
// (src/lib/leadPageCounts.ts) must match what the pages used to count from
// the full lead list.
import { test } from "node:test";
import assert from "node:assert/strict";
import { leadSourceRows, metaLeadSummary } from "../src/lib/leadPageCounts.ts";

test("sources: blank ones are Direct / Manual Entry, merged with any real one of that name", () => {
  const rows = leadSourceRows([
    { label: "Meta Ads", count: 6, first: 2 },
    { label: null, count: 3, first: 1 },
    { label: "Direct / Manual Entry", count: 1, first: 5 },
    { label: "Google Ads", count: 2, first: 3 }
  ]);
  assert.deepEqual(rows.map(r => [r.name, r.count]), [["Meta Ads", 6], ["Direct / Manual Entry", 4], ["Google Ads", 2]]);
  assert.ok(Math.abs(rows.reduce((s, r) => s + r.percent, 0) - 100) < 1e-9);
  assert.equal(rows[0].percent, 50);
});

test("sources: equal counts keep the lead list's order", () => {
  const rows = leadSourceRows([{ label: "B", count: 2, first: 7 }, { label: "A", count: 2, first: 3 }]);
  assert.deepEqual(rows.map(r => r.name), ["A", "B"]);
});

test("sources: no leads, no rows", () => {
  assert.deepEqual(leadSourceRows([]), []);
});

test("meta: this month, last month, change and the 14-day trend by day", () => {
  const now = new Date(2026, 11, 21, 15, 0); // 21 Dec 2026, local (IST in tests)
  const days = [
    { day: "2026-12-21", count: 4 },
    { day: "2026-12-08", count: 3 },
    { day: "2026-12-07", count: 1 }, // 15 days back: this month, not in the trend
    { day: "2026-11-30", count: 5 },
    { day: "2026-11-01", count: 1 },
    { day: "2025-12-21", count: 9 } // same month a year ago
  ];
  const s = metaLeadSummary(days, now);
  assert.equal(s.total, 23);
  assert.equal(s.thisMonth, 8);
  assert.equal(s.lastMonth, 6);
  assert.equal(s.monthChangePct, 33);
  assert.equal(s.trend.length, 14);
  assert.equal(s.trend[13], 4);
  assert.equal(s.trend[0], 3); // 8 Dec
  assert.equal(s.trend.reduce((a, b) => a + b, 0), 7);
});

test("meta: no leads last month means no change figure; January looks back to December", () => {
  const s = metaLeadSummary([{ day: "2027-01-02", count: 2 }, { day: "2026-12-31", count: 0 }], new Date(2027, 0, 5));
  assert.equal(s.thisMonth, 2);
  assert.equal(s.lastMonth, 0);
  assert.equal(s.monthChangePct, null);
  assert.equal(s.trend[10], 2); // 2 Jan is 3 days before 5 Jan
});
