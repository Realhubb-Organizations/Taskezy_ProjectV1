// Run: npm test
// The Campaigns table must never look empty without saying why (src/lib/campaignTable.ts).
import { test } from "node:test";
import assert from "node:assert/strict";
import { NO_LOAD_YET, bothLoads, isLoading, loadFailed, loadFinished, loadRetrying, matchesDefaultStatus, emptyCampaignsText } from "../src/lib/campaignTable.ts";

test("a failed first load is not 'loading' and not 'ready'", () => {
  assert.equal(isLoading(NO_LOAD_YET), true);
  const failed = loadFailed(NO_LOAD_YET);
  assert.deepEqual([isLoading(failed), failed.ready, failed.failed], [false, false, true]);
  assert.equal(isLoading(loadRetrying(failed)), true);
});

test("a failed refresh keeps the numbers already loaded", () => {
  const failed = loadFailed(loadFinished());
  assert.deepEqual(failed, { ready: true, failed: true });
  assert.equal(isLoading(loadRetrying(failed)), false);
});

test("a campaign list without its lead counts is not ready", () => {
  assert.deepEqual(bothLoads(loadFinished(), loadFailed(NO_LOAD_YET)), { ready: false, failed: true });
  assert.deepEqual(bothLoads(loadFinished(), loadFinished()), loadFinished());
});

test("only Active campaigns by default, all of them when none is Active", () => {
  assert.equal(matchesDefaultStatus("Active", ["Active", "Stopped"]), true);
  assert.equal(matchesDefaultStatus("Stopped", ["Active", "Stopped"]), false);
  assert.equal(matchesDefaultStatus("Stopped", ["Stopped", "Stopped"]), true);
});

const base = { load: loadFinished(), preset: "today", today: "2026-12-17", latestDay: "2026-12-16", campaignsInRange: 0 };

test("today without data says so, with the last day that has data", () => {
  assert.equal(emptyCampaignsText(base), "Today's campaign data hasn't arrived from Meta/Google yet. Latest data is for 16 Dec.");
  assert.equal(emptyCampaignsText({ ...base, latestDay: null }), "Today's campaign data hasn't arrived from Meta/Google yet.");
});

test("a failed load is never described as 'no campaigns'", () => {
  assert.equal(emptyCampaignsText({ ...base, load: loadFailed(NO_LOAD_YET) }), "Couldn't load campaign data.");
});

test("otherwise the filter is the reason", () => {
  const usual = "No campaigns found matching filter.";
  assert.equal(emptyCampaignsText({ ...base, campaignsInRange: 4 }), usual);
  assert.equal(emptyCampaignsText({ ...base, preset: "yesterday" }), usual);
  assert.equal(emptyCampaignsText({ ...base, latestDay: "2026-12-17" }), usual);
});
