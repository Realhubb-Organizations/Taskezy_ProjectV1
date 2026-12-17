/**
 * Guard for the view-only departments (Marketing, HR — src/config/viewOnlyAccess.ts).
 * They see every lead, and several lead writes only check "can you see this
 * lead", so a router that loses blockViewOnlyWrites would let them edit.
 * Run via `npm run guard:access` (part of `npm run build`).
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { hasCampaignAccess } from "../src/config/campaignAccess";
import { hasSalesTrackerAccess } from "../src/config/salesTracker";
import { isViewOnly } from "../src/config/viewOnlyAccess";

const user = (role: string, department: string | null) => ({ email: "someone@example.com", role, department });

assert.equal(isViewOnly(user("AGENT", "MARKETING")), true);
assert.equal(isViewOnly(user("AGENT", "HR")), true);
for (const other of [user("AGENT", "SALES"), user("AGENT", null), user("AGENT", "TECH"), user("ADMIN", "MARKETING"), user("ADMIN", "HR"), user("FINANCE", "FINANCE")]) {
  assert.equal(isViewOnly(other), false, `${other.role}/${other.department} must not be view only`);
}

assert.equal(hasCampaignAccess(user("AGENT", "MARKETING")), true);
for (const other of [user("AGENT", "HR"), user("AGENT", "SALES"), user("ADMIN", "MARKETING"), null]) {
  assert.equal(hasCampaignAccess(other), false);
}

for (const name of ["leads", "followups", "call-attempts", "call-log", "calendar-events"]) {
  const source = readFileSync(join(__dirname, `../src/modules/${name}/${name}.routes.ts`), "utf8");
  assert.match(source, /Router\.use\(requireAuth, blockViewOnlyWrites\);/, `${name}.routes.ts lost blockViewOnlyWrites`);
}

// Sales PNL: the named accounts and HR, nobody else.
assert.equal(hasSalesTrackerAccess(user("AGENT", "HR")), true);
assert.equal(hasSalesTrackerAccess({ ...user("AGENT", "SALES"), email: "Bhavuk@realhubb.in" }), true);
for (const other of [user("AGENT", "MARKETING"), user("AGENT", "SALES"), user("ADMIN", "HR"), user("ADMIN", null), null]) {
  assert.equal(hasSalesTrackerAccess(other), false);
}

console.log("✅ View-only access guard passed");
