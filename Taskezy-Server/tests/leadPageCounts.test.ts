// Run: npm test
// RNR Analysis "Date" (GET /leads/page-counts?part=rnr) skips exactly the
// history entries the lead list hides from the same person.
import { test } from "node:test";
import assert from "node:assert/strict";
import type { AccessTokenPayload } from "../src/utils/tokens";
import { HANDOVER_NOTE_PREFIX, hiddenHistoryPrefix, leadForCaller } from "../src/modules/leads/leads.handover";

const caller = (role: string, roleType: string | null, department: string | null = "SALES"): AccessTokenPayload =>
  ({ sub: "u1", name: "Test", role, roleType, department });

test("hides the handover note from exactly the people the list hides it from", () => {
  const people = [
    caller("ADMIN", null, null),
    caller("AGENT", "MANAGER"),
    caller("AGENT", "MEMBER"),
    caller("AGENT", null, "MARKETING"),
    caller("AGENT", "MANAGER", "HR"),
    caller("FINANCE", null, "FINANCE")
  ];
  for (const person of people) {
    const listed = leadForCaller(person, { logs: [{ message: `${HANDOVER_NOTE_PREFIX}call after 5`, timestamp: "t" }] });
    const hidden = listed.logs.length === 0;
    assert.equal(hiddenHistoryPrefix(person), hidden ? HANDOVER_NOTE_PREFIX : null, `${person.role}/${person.roleType}/${person.department}`);
  }
});
