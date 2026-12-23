// Run: npm test
// Meta/Google ad spend sync at fixed India times (Step 9B/9C): full 35 days at
// 2 AM, today only every hour 9 AM-9 PM, registered on the job queue.
import { test } from "node:test";
import assert from "node:assert/strict";
import { PgBoss } from "pg-boss";
import { AD_SPEND_SCHEDULES, AD_SPEND_SYNC_QUEUE, AD_SPEND_SYNC_TZ, startAdSpendSyncSchedule } from "../src/jobs/adSpendSyncSchedule";

const boss = new PgBoss({ connectionString: "postgres://unused@localhost/unused" }); // previewSchedule only, never started
const ist = (d: Date) => d.toLocaleString("en-GB", { timeZone: "Asia/Kolkata", hour12: false }).slice(0, 17);
const runsOn = (key: string, from: string, count: number) => {
  const s = AD_SPEND_SCHEDULES.find(x => x.key === key)!;
  return boss.previewSchedule(s.cron, { tz: AD_SPEND_SYNC_TZ, from: new Date(from), count }).map(ist);
};

test("full sync: every night at 2 AM India time", () => {
  assert.deepEqual(runsOn("nightly-full", "2026-12-24T00:00:00+05:30", 2), ["24/12/2026, 02:00", "25/12/2026, 02:00"]);
});

test("today sync: every hour 9 AM to 9 PM India time, 13 runs a day", () => {
  const day = runsOn("hourly-today", "2026-12-24T00:00:00+05:30", 14);
  assert.deepEqual(day.slice(0, 13), Array.from({ length: 13 }, (_, i) => `24/12/2026, ${String(9 + i).padStart(2, "0")}:00`));
  assert.equal(day[13], "25/12/2026, 09:00"); // nothing between 9 PM and 9 AM
});

test("modes and missed runs: the nightly run catches up once, a missed hour is skipped", () => {
  assert.deepEqual(AD_SPEND_SCHEDULES.map(s => [s.key, s.mode, s.missed]), [["nightly-full", "full", "once"], ["hourly-today", "today", "skip"]]);
});

test("registers one queue with retries, a worker, and both schedules with their own time limits", async () => {
  const calls: unknown[][] = [];
  const fake = {
    createQueue: async (...a: unknown[]) => { calls.push(["createQueue", ...a]); },
    work: async (...a: unknown[]) => { calls.push(["work", a[0]]); },
    schedule: async (...a: unknown[]) => { calls.push(["schedule", ...a]); }
  } as unknown as PgBoss;
  await startAdSpendSyncSchedule(fake);
  assert.deepEqual(calls, [
    ["createQueue", AD_SPEND_SYNC_QUEUE, { retryLimit: 2, retryDelay: 300 }],
    ["work", AD_SPEND_SYNC_QUEUE],
    ["schedule", AD_SPEND_SYNC_QUEUE, "0 2 * * *", { mode: "full" }, { tz: "Asia/Kolkata", key: "nightly-full", missed: "once", expireInSeconds: 43200 }],
    ["schedule", AD_SPEND_SYNC_QUEUE, "0 9-21 * * *", { mode: "today" }, { tz: "Asia/Kolkata", key: "hourly-today", missed: "skip", expireInSeconds: 3600 }]
  ]);
});
