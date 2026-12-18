// Run: npm test
// Data Calling page filters on GET /leads (Step 4b): search text is matched as
// typed, and Delete All's id list only ever covers Data Calling leads.
import { test } from "node:test";
import assert from "node:assert/strict";
import { ilikeContains } from "../src/modules/leads/dataCallingResult";
import { leadIdsQuerySchema, listLeadsQuerySchema } from "../src/modules/leads/leads.schema";

test("search text is matched as typed: % _ and \\ are not wildcards", () => {
  assert.equal(ilikeContains("ravi"), "%ravi%");
  assert.equal(ilikeContains("50%"), "%50\\%%");
  assert.equal(ilikeContains("a_b"), "%a\\_b%");
  assert.equal(ilikeContains("c:\\x"), "%c:\\\\x%");
});

test("Delete All's ids are refused without the Data Calling filter", () => {
  assert.equal(leadIdsQuerySchema.safeParse({}).success, false);
  assert.equal(leadIdsQuerySchema.safeParse({ dcCallResult: "RNR" }).success, false);
  const ok = leadIdsQuerySchema.safeParse({ dataCallingOnly: "true", dcCallResult: "RNR" });
  assert.equal(ok.success, true);
  assert.deepEqual(ok.success && ok.data.dcCallResult, ["RNR"]);
});

test("the page's filters arrive as lists, one value or many", () => {
  const q = listLeadsQuerySchema.parse({
    dataCallingOnly: "true", dcCallResult: ["RNR", "—"], dcQualification: "Qualified", dcResultLabel: "Not Reachable · Switch Off",
    dcProperty: "Not set", agentName: "Asha K", searchIn: "name", calledAny: "true"
  });
  assert.deepEqual(q.dcCallResult, ["RNR", "—"]);
  assert.deepEqual(q.dcQualification, ["Qualified"]);
  assert.deepEqual(q.dcResultLabel, ["Not Reachable · Switch Off"]);
  assert.deepEqual(q.dcProperty, ["Not set"]);
  assert.deepEqual(q.agentName, ["Asha K"]);
  assert.equal(q.searchIn, "name");
  assert.equal(q.calledAny, true);
  assert.equal(listLeadsQuerySchema.safeParse({ searchIn: "phone" }).success, false);
});
