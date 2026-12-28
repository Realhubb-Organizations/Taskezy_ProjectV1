// Run: node --test mobile/tests/*.test.ts (Node 22.18+ runs TypeScript directly).
import { test } from "node:test";
import assert from "node:assert/strict";
import { notificationTarget } from "../src/notificationTarget.ts";

const row = (over: Record<string, unknown>) =>
  ({ id: "n1", system: "CRM", category: "GENERAL", title: "t", message: "m", read: false, lead_id: null, link: null, created_at: "", ...over }) as Parameters<typeof notificationTarget>[0];

test("an HRMS alert from Dastak opens HRMS", () => {
  assert.deepEqual(notificationTarget(row({ system: "HRMS", category: "LEAVE", link: "/hrms" })), { kind: "hrms" });
});

test("an HRMS alert opens only HRMS, whatever its link says", () => {
  assert.deepEqual(notificationTarget(row({ system: "HRMS" })), { kind: "hrms" });
  assert.deepEqual(notificationTarget(row({ system: "HRMS", link: "https://evil.example" })), { kind: "hrms" });
});

test("CRM alerts open as before", () => {
  assert.deepEqual(notificationTarget(row({ lead_id: "lead-1" })), { kind: "lead", leadId: "lead-1" });
  assert.deepEqual(notificationTarget(row({})), { kind: "none" });
});
