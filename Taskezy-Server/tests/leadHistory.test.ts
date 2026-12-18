// Run: npm test
// Lists with only the newest history entries (GET /leads?history=latest,
// src/modules/leads/leadHistory.ts): what each person sees there must match
// what they see when they open the lead.
import { test } from "node:test";
import assert from "node:assert/strict";
import type { AccessTokenPayload } from "../src/utils/tokens";
import { HANDOVER_NOTE_PREFIX, leadForCaller } from "../src/modules/leads/leads.handover";
import { withLatestHistoryOnly } from "../src/modules/leads/leadHistory";

const entry = (message: string, timestamp: string) => ({ message, timestamp, user: "A" });
const caller = (role: string, roleType: string | null, department: string | null = "SALES"): AccessTokenPayload =>
  ({ sub: "u1", name: "Test", role, roleType, department });

test("keeps the newest entry and counts them all", () => {
  const lead = { id: "1", logs: [entry("Lead added", "2026-12-01T10:00:00+00:00"), entry("Note: call back", "2026-12-02T10:00:00+00:00")] };
  const out = withLatestHistoryOnly(lead);
  assert.deepEqual(out.logs, [lead.logs[1]]);
  assert.equal(out.log_count, 2);
  assert.equal(lead.logs.length, 2, "the original lead is not changed");
});

test("entries written together keep every one of them, in the same order", () => {
  const same = "2026-12-02T10:00:00.123+00:00";
  const lead = {
    logs: [entry("Lead added", "2026-12-01T10:00:00+00:00"), entry('Call status changed to "Connected"', same), entry('Sub-status changed to "Qualified"', same), entry("Note: budget 1cr", same)]
  };
  const out = withLatestHistoryOnly(lead);
  assert.deepEqual(out.logs, lead.logs.slice(1));
  assert.equal(out.log_count, 4);
});

test("a lead with no history stays empty", () => {
  assert.deepEqual(withLatestHistoryOnly({ logs: [] }), { logs: [], log_count: 0 });
});

test("an agent's latest entry and count leave out the handover note they never see", () => {
  const same = "2026-12-03T10:00:00+00:00";
  const lead = {
    logs: [entry("Lead added", "2026-12-01T10:00:00+00:00"), entry(`${HANDOVER_NOTE_PREFIX}split between Neha and Richa`, same), entry("Reassigned from Rohan to Neha", same)]
  };
  const forAdmin = withLatestHistoryOnly(leadForCaller(caller("ADMIN", null, null), lead));
  assert.equal(forAdmin.log_count, 3);
  assert.equal(forAdmin.logs.length, 2);
  for (const who of [caller("AGENT", "MEMBER"), caller("AGENT", "MEMBER", "MARKETING")]) {
    const out = withLatestHistoryOnly(leadForCaller(who, lead));
    assert.equal(out.log_count, 2);
    assert.deepEqual(out.logs.map(l => l.message), ["Reassigned from Rohan to Neha"]);
  }
});
