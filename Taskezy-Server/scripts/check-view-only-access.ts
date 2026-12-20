/**
 * Guard for the view-only departments (Marketing, HR — src/config/viewOnlyAccess.ts).
 * They see every lead, and several lead writes only check "can you see this
 * lead", so a router that loses blockViewOnlyWrites would let them edit.
 * Run via `npm run guard:access` (part of `npm run build`).
 */
import { isOutdatedAccess, noteAccessChange } from "../src/utils/currentAccess";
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

  // Only the two reassign actions (Marketing may do those) sit ahead of the block, each with its own check.
  const aheadOfBlock = source.split("Router.use(requireAuth, blockViewOnlyWrites);")[0];
  assert.deepEqual(
    [...aheadOfBlock.matchAll(/Router\.\w+\(\s*"([^"]+)",\s*([\w, \n]*?),\s*validate/g)].map(m => `${m[1]} ${m[2].replace(/\s+/g, " ")}`),
    name === "leads" ? ["/:id/reassign requireAuth, requireReassignAccess", "/bulk-reassign requireAuth, requireReassignAccess"] : [],
    `${name}.routes.ts: a route was added ahead of blockViewOnlyWrites`
  );
  assert.equal([...aheadOfBlock.matchAll(/Router\.\w+\(/g)].length, name === "leads" ? 2 : 0, `${name}.routes.ts: a route was added ahead of blockViewOnlyWrites`);
}

// Sales PNL: the named accounts and HR, nobody else.
assert.equal(hasSalesTrackerAccess(user("AGENT", "HR")), true);
assert.equal(hasSalesTrackerAccess({ ...user("AGENT", "SALES"), email: "Bhavuk@realhubb.in" }), true);
for (const other of [user("AGENT", "MARKETING"), user("AGENT", "SALES"), user("ADMIN", "HR"), user("ADMIN", null), null]) {
  assert.equal(hasSalesTrackerAccess(other), false);
}

// Add User and Edit User can both give Admin access, so each must stay behind the Super Admin check.
const usersRoutes = readFileSync(join(__dirname, "../src/modules/users/users.routes.ts"), "utf8");
assert.match(
  usersRoutes,
  /req\.body\.role !== existing\.role\) \{\s+if \(!\(await repo\.isSuperAdmin\(req\.user!\.sub\)\)\)/,
  "users.routes.ts lost the Super Admin check on changing a user's role"
);
assert.match(
  usersRoutes,
  /req\.body\.role === "ADMIN" && !\(await repo\.isSuperAdmin\(req\.user!\.sub\)\)/,
  "users.routes.ts lost the Super Admin check on creating an admin"
);

// After an access change, only tokens issued up to then are refused: a token
// issued later is always trusted, so nobody can be locked out.
const held = { sub: "u1", name: "A", role: "ADMIN", department: "SALES", roleType: "MEMBER" };
const nowSeconds = Math.floor(Date.now() / 1000);
noteAccessChange("u1", { role: "AGENT", department: "MARKETING", roleType: "MEMBER" });
assert.equal(isOutdatedAccess({ ...held, iat: nowSeconds - 60 }), true);
assert.equal(isOutdatedAccess({ ...held, role: "AGENT", department: "MARKETING", iat: nowSeconds }), false);
assert.equal(isOutdatedAccess({ ...held, iat: nowSeconds + 60 }), false);
assert.equal(isOutdatedAccess({ ...held, sub: "u2", iat: nowSeconds - 60 }), false);

console.log("✅ View-only access guard passed");
