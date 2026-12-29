import { test } from "node:test";
import assert from "node:assert/strict";
import { HR_PAGES, isHr, seesAllLeads } from "../src/viewOnlyAccess.ts";

const hr = { role: "AGENT", department: "HR" };

test("HR reads what an Admin reads", () => {
  assert.equal(isHr(hr), true);
  assert.equal(seesAllLeads(hr), true);
  assert.equal(seesAllLeads({ role: "ADMIN", department: null }), true);
});

test("an Admin in the HR department stays an Admin, not view-only", () => {
  assert.equal(isHr({ role: "ADMIN", department: "HR" }), false);
});

test("Sales, Marketing and Finance get nothing new", () => {
  for (const u of [
    { role: "AGENT", department: "SALES" }, { role: "AGENT", department: "MARKETING" },
    { role: "AGENT", department: null }, { role: "FINANCE", department: "HR" }
  ]) {
    assert.equal(isHr(u), false);
    assert.equal(seesAllLeads(u), false);
  }
});

test("HR's pages leave out the ones only Admin or Sales open", () => {
  for (const p of ["Campaigns", "Call Log", "Settings"]) assert.equal(HR_PAGES.some(x => x === p), false);
});
