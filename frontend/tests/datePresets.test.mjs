// Run: npm test   (runs in Asia/Kolkata, like our users)
// Pins the Date Range rules every page shares (src/lib/datePresets.ts), so
// "All Time shows only today" and friends can't come back unnoticed.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  presetBounds, isInPreset, presetFromLabel, presetForPickedRange, localDayOf
} from "../src/lib/datePresets.ts";

// 10 Dec 2026, 00:30 IST — just after midnight, where UTC is still 9 Dec.
const NOW = new Date(2026, 11, 10, 0, 30);

test("runs in IST (otherwise these checks prove nothing)", () => {
  assert.equal(new Date().getTimezoneOffset(), -330);
});

test("each preset gives the right days", () => {
  assert.deepEqual(presetBounds("today", null, NOW), { dateFrom: "2026-12-10", dateTo: "2026-12-10" });
  assert.deepEqual(presetBounds("yesterday", null, NOW), { dateFrom: "2026-12-09", dateTo: "2026-12-09" });
  assert.deepEqual(presetBounds("week", null, NOW), { dateFrom: "2026-12-04", dateTo: "2026-12-10" });
  assert.deepEqual(presetBounds("month", null, NOW), { dateFrom: "2026-12-01", dateTo: "2026-12-31" });
  assert.deepEqual(presetBounds("all", null, NOW), {});
  assert.deepEqual(presetBounds("custom", { start: "2026-08-01", end: "2026-10-31" }, NOW), { dateFrom: "2026-08-01", dateTo: "2026-10-31" });
  assert.deepEqual(presetBounds("custom", null, NOW), {});
});

test("month/year edges", () => {
  const jan1 = new Date(2027, 0, 1, 9, 0);
  assert.deepEqual(presetBounds("yesterday", null, jan1), { dateFrom: "2026-12-31", dateTo: "2026-12-31" });
  assert.deepEqual(presetBounds("week", null, jan1), { dateFrom: "2026-12-26", dateTo: "2027-01-01" });
  assert.deepEqual(presetBounds("month", null, new Date(2028, 1, 10)), { dateFrom: "2028-02-01", dateTo: "2028-02-29" });
});

test("All Time keeps everything — never just today", () => {
  assert.equal(isInPreset("2019-03-05T10:00:00Z", "all", null, NOW), true);
  assert.equal(isInPreset("2026-12-10T10:00:00Z", "all", null, NOW), true);
  assert.equal(isInPreset(undefined, "all", null, NOW), true);
});

test("the calendar's All Time / × (null) means All Time, a picked range means Custom", () => {
  assert.equal(presetForPickedRange(null), "all");
  assert.equal(presetForPickedRange({ start: "2026-12-01", end: "2026-12-05" }), "custom");
});

test("a lead at 00:15 IST belongs to that IST day, not the UTC day before", () => {
  const at0015IST = "2026-12-09T18:45:00Z"; // = 10 Dec 00:15 IST
  assert.equal(localDayOf(at0015IST), "2026-12-10");
  assert.equal(isInPreset(at0015IST, "today", null, NOW), true);
  assert.equal(isInPreset(at0015IST, "yesterday", null, NOW), false);
});

test("Custom includes the whole start and end days (the old 05:30 gap)", () => {
  const range = { start: "2026-12-01", end: "2026-12-05" };
  assert.equal(isInPreset("2026-11-30T19:00:00Z", "custom", range, NOW), true);  // 1 Dec 00:30 IST
  assert.equal(isInPreset("2026-12-05T18:00:00Z", "custom", range, NOW), true);  // 5 Dec 23:30 IST
  assert.equal(isInPreset("2026-11-30T18:00:00Z", "custom", range, NOW), false); // 30 Nov 23:30 IST
  assert.equal(isInPreset("2026-12-05T19:00:00Z", "custom", range, NOW), false); // 6 Dec 00:30 IST
});

test("plain YYYY-MM-DD dates (ad spend, call days) are taken as that day", () => {
  assert.equal(isInPreset("2026-12-04", "week", null, NOW), true);
  assert.equal(isInPreset("2026-12-03", "week", null, NOW), false);
  assert.equal(isInPreset("2026-12-01", "custom", { start: "2026-12-01", end: "2026-12-01" }, NOW), true);
});

test("bad or missing dates are outside every real range", () => {
  for (const p of ["today", "yesterday", "week", "month"]) {
    assert.equal(isInPreset(undefined, p, null, NOW), false);
    assert.equal(isInPreset("not a date", p, null, NOW), false);
  }
});

test("page labels map to presets", () => {
  assert.equal(presetFromLabel("Today"), "today");
  assert.equal(presetFromLabel("This Week"), "week");
  assert.equal(presetFromLabel("This Month"), "month");
  assert.equal(presetFromLabel("All Time"), "all");
  assert.equal(presetFromLabel("Custom"), "custom");
  assert.equal(presetFromLabel("month"), "month");
});
