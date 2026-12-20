// Run: npm test
// Who may reassign leads: Admins, sales managers and Marketing. Marketing stays
// view only for everything else, and HR for everything (src/middleware/auth.ts).
import { test } from "node:test";
import assert from "node:assert/strict";
import type { Request, RequestHandler, Response } from "express";
import { canReassignAnyLead } from "../src/config/viewOnlyAccess";
import { blockViewOnlyWrites, requireReassignAccess } from "../src/middleware/auth";

const people = {
  admin: { role: "ADMIN", department: "SALES", roleType: null },
  marketing: { role: "AGENT", department: "MARKETING", roleType: null },
  marketingManager: { role: "AGENT", department: "MARKETING", roleType: "MANAGER" },
  hr: { role: "AGENT", department: "HR", roleType: null },
  hrManager: { role: "AGENT", department: "HR", roleType: "MANAGER" },
  manager: { role: "AGENT", department: "SALES", roleType: "MANAGER" },
  member: { role: "AGENT", department: "SALES", roleType: "MEMBER" },
  finance: { role: "FINANCE", department: "FINANCE", roleType: null }
};
type Person = keyof typeof people;
const everyone = Object.keys(people) as Person[];

/** "ok", or the refusal's status and message. */
function answer(guard: RequestHandler, who: Person, method: string): string {
  let passed = false;
  try {
    guard({ user: { sub: "x", name: "x", ...people[who] }, method } as unknown as Request, {} as Response, () => { passed = true; });
  } catch (err) {
    const e = err as { statusCode: number; message: string };
    return `${e.statusCode} ${e.message}`;
  }
  return passed ? "ok" : "no answer";
}

test("may reassign: Admin, Marketing and sales managers only", () => {
  assert.deepEqual(everyone.filter(p => answer(requireReassignAccess, p, "PATCH") === "ok"), ["admin", "marketing", "marketingManager", "manager"]);
  assert.equal(answer(requireReassignAccess, "hr", "PATCH"), "403 Your access is view only.");
  assert.equal(answer(requireReassignAccess, "hrManager", "POST"), "403 Your access is view only.");
  assert.equal(answer(requireReassignAccess, "member", "PATCH"), "403 Only admins and managers can reassign leads.");
});

test("any lead, not just a team's: Admin and Marketing", () => {
  assert.deepEqual(everyone.filter(p => canReassignAnyLead(people[p])), ["admin", "marketing", "marketingManager"]);
});

test("Marketing and HR still can't make any other change", () => {
  for (const method of ["POST", "PATCH", "PUT", "DELETE"]) {
    assert.deepEqual(everyone.filter(p => answer(blockViewOnlyWrites, p, method) !== "ok"), ["marketing", "marketingManager", "hr", "hrManager"]);
  }
  assert.deepEqual(everyone.filter(p => answer(blockViewOnlyWrites, p, "GET") !== "ok"), []);
});
