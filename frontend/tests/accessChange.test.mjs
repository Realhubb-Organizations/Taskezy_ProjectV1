// Run: npm test
// Someone whose access was changed is signed out and told what changed (src/lib/accessChange.ts).
import { test } from "node:test";
import assert from "node:assert/strict";
import { accessChangeBetween } from "../src/lib/accessChange.ts";

const token = (claims, sub = "u1") =>
  `h.${Buffer.from(JSON.stringify({ sub, name: "अजित – ÿ?>", ...claims })).toString("base64url")}.s`;
const admin = { role: "ADMIN", department: "SALES", roleType: "MEMBER" };
const agent = { role: "AGENT", department: "SALES", roleType: "MEMBER" };
const change = (a, b) => accessChangeBetween(token(a), token(b));

test("names the old and new access", () => {
  assert.deepEqual(change(admin, { ...agent, department: "MARKETING" }), { from: "Admin", to: "Marketing" });
  assert.deepEqual(change(agent, admin), { from: "Sales Agent", to: "Admin" });
  assert.deepEqual(change(agent, { ...agent, roleType: "MANAGER" }), { from: "Sales Agent", to: "Sales Manager" });
  assert.deepEqual(change({ ...agent, department: "MARKETING" }, { ...agent, department: "HR" }), { from: "Marketing", to: "HR" });
});

test("an ordinary refresh, or a change that doesn't affect access, signs nobody out", () => {
  assert.equal(change(agent, agent), null);
  assert.equal(change(admin, { ...admin, department: "TECH", roleType: "MANAGER" }), null);
  assert.equal(change({ ...agent, roleType: null }, agent), null);
});

test("another person's token, or an unreadable one, is never reported as a change", () => {
  assert.equal(accessChangeBetween(token(admin, "u1"), token(agent, "u2")), null);
  for (const bad of [null, "", "abc", "a.%%%.c"]) assert.equal(accessChangeBetween(bad, token(agent)), null);
});
