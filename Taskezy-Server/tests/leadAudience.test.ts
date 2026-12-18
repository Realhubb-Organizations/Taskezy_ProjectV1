// Run: npm test
// Who is told that a lead changed (src/modules/leads/leadScope.ts) and how
// change messages are grouped per person (src/utils/dataChanged.ts).
import { test } from "node:test";
import assert from "node:assert/strict";
import type { Response } from "express";
import { pickLeadAudience, seesAllLeads, type LeadAudiencePerson } from "../src/modules/leads/leadScope";
import { subscribe } from "../src/utils/sseHub";
import { broadcastDataChanged, sendDataChangedTo } from "../src/utils/dataChanged";

const person = (id: string, role: string, roleType: string | null, department: string | null = null, managerId: string | null = null): LeadAudiencePerson =>
  ({ id, role, role_type: roleType, department, manager_id: managerId });
const everyone = [
  person("admin", "ADMIN", null),
  person("finance", "FINANCE", null),
  person("marketing", "AGENT", "MEMBER", "MARKETING"),
  person("hr", "AGENT", "MEMBER", "HR"),
  person("managerA", "AGENT", "MANAGER", "SALES"),
  person("managerB", "AGENT", "MANAGER", "SALES"),
  person("agentA", "AGENT", "MEMBER", "SALES", "managerA"),
  person("agentA2", "AGENT", "MEMBER", "SALES", "managerA"),
  person("agentB", "AGENT", "MEMBER", "SALES", "managerB")
];
const people = new Map(everyone.map(p => [p.id, p]));
const allOnline = everyone.map(p => p.id);
const told = (audience: Map<string, string[]> | null, leadId: string) =>
  audience === null ? "everyone" : [...audience].filter(([, leads]) => leads.includes(leadId)).map(([id]) => id).sort();

test("sees every lead: Admin, Finance, Marketing, HR; not Sales members or managers", () => {
  assert.deepEqual(everyone.filter(p => seesAllLeads(p)).map(p => p.id), ["admin", "finance", "marketing", "hr"]);
  assert.equal(seesAllLeads(person("x", "AGENT", null, "SALES")), true, "an agent with no member/manager type has no team limit");
});

test("an agent's lead reaches that agent, their manager and everyone who sees all leads", () => {
  const audience = pickLeadAudience(["lead1"], new Map([["lead1", "agentA"]]), [], people, allOnline);
  assert.deepEqual(told(audience, "lead1"), ["admin", "agentA", "finance", "hr", "managerA", "marketing"]);
});

test("a manager's own lead reaches the manager and everyone who sees all leads", () => {
  const audience = pickLeadAudience(["lead1"], new Map([["lead1", "managerB"]]), [], people, allOnline);
  assert.deepEqual(told(audience, "lead1"), ["admin", "finance", "hr", "managerB", "marketing"]);
});

test("a reassigned lead also reaches the agent it was taken from, and their manager", () => {
  const audience = pickLeadAudience(["lead1"], new Map([["lead1", "agentB"]]), ["agentA"], people, allOnline);
  assert.deepEqual(told(audience, "lead1"), ["admin", "agentA", "agentB", "finance", "hr", "managerA", "managerB", "marketing"]);
});

test("a lead with no agent reaches only those who see all leads", () => {
  const audience = pickLeadAudience(["lead1"], new Map([["lead1", null]]), [], people, allOnline);
  assert.deepEqual(told(audience, "lead1"), ["admin", "finance", "hr", "marketing"]);
});

test("a lead that can't be found any more (deleted) reaches everyone", () => {
  assert.equal(pickLeadAudience(["gone"], new Map(), [], people, allOnline), null);
  assert.equal(pickLeadAudience(["lead1", "gone"], new Map([["lead1", "agentA"]]), [], people, allOnline), null);
});

test("someone online the server knows nothing about is told, to be safe", () => {
  const audience = pickLeadAudience(["lead1"], new Map([["lead1", "agentA"]]), [], people, ["stranger", "agentB"]);
  assert.deepEqual(told(audience, "lead1"), ["stranger"]);
});

test("only people who are online are told; each lead reaches only its own audience", () => {
  const audience = pickLeadAudience(
    ["leadA", "leadB"],
    new Map([["leadA", "agentA"], ["leadB", "agentB"]]),
    [],
    people,
    ["agentA", "agentB", "managerB"]
  );
  assert.deepEqual(told(audience, "leadA"), ["agentA"]);
  assert.deepEqual(told(audience, "leadB"), ["agentB", "managerB"]);
});

// A pretend open connection: records the events written to it.
const connection = () => {
  const events: { event: string; data: { topics: string[] } }[] = [];
  const res = {
    write: (chunk: string) => {
      const [, event, data] = /^event: (.+)\ndata: (.+)\n\n$/.exec(chunk) ?? [];
      if (event) events.push({ event, data: JSON.parse(data) });
      return true;
    }
  } as unknown as Response;
  return { res, events };
};
const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

test("a message for one person reaches only them; changes close together go out as one", async () => {
  const one = connection();
  const other = connection();
  const stopOne = subscribe("one", one.res);
  const stopOther = subscribe("other", other.res);
  sendDataChangedTo(["one"], "leads", "tasks");
  sendDataChangedTo(["one"], "followups");
  await wait(450);
  assert.deepEqual(one.events, [{ event: "data-changed", data: { topics: ["leads", "tasks", "followups"] } }]);
  assert.deepEqual(other.events, []);
  stopOne();
  stopOther();
});

test("a message for everyone reaches everyone, without repeating it to someone also told directly", async () => {
  const one = connection();
  const other = connection();
  const stopOne = subscribe("one", one.res);
  const stopOther = subscribe("other", other.res);
  broadcastDataChanged("users");
  sendDataChangedTo(["one"], "users", "leads");
  await wait(450);
  assert.deepEqual(one.events.map(e => e.data.topics).flat().sort(), ["leads", "users"]);
  assert.deepEqual(other.events.map(e => e.data.topics), [["users"]]);
  stopOne();
  stopOther();
});
