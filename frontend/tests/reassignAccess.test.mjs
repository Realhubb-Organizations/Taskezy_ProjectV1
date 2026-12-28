// Run: npm test
// Who the website lets reassign leads, and to whom (src/lib/leadAssignment.ts).
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { registerHooks } from "node:module";
import { fileURLToPath } from "node:url";
import ts from "typescript";

registerHooks({
  resolve: (name, context, next) => next(/^\.\.?\/[^.]+$/.test(name) ? `${name}.ts` : name, context),
  load: (url, context, next) =>
    url.endsWith(".ts")
      ? {
          format: "module",
          shortCircuit: true,
          source: ts.transpileModule(fs.readFileSync(fileURLToPath(url), "utf8"), {
            compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 }
          }).outputText
        }
      : next(url, context)
});
const { canChangeLeadStatus, canReassignThisLead, canUploadLeads, eligibleAssignees } = await import("../src/lib/leadAssignment.ts");

const person = (id, role, department, role_type, managerId) => ({ id, name: id, role, department, role_type, managerId, status: "ACTIVE" });
const admin = person("admin", "ADMIN", "TECH");
const marketing = person("marketing", "AGENT", "MARKETING");
const hr = person("hr", "AGENT", "HR");
const managerA = person("managerA", "AGENT", "SALES", "Manager");
const managerB = person("managerB", "AGENT", "SALES", "Manager");
const agentA = person("agentA", "AGENT", "SALES", "Member", "managerA");
const agentB = person("agentB", "AGENT", "SALES", "Member", "managerB");
const left = { ...person("left", "AGENT", "SALES", "Member", "managerB"), status: "INACTIVE" };
const users = [admin, marketing, hr, managerA, managerB, agentA, agentB, left];
const lead = { assignedAgent: "agentB", assignedAgentId: "agentB" };
const canReassign = u => canReassignThisLead(lead, u, users);

const { canViewOnlyOpen } = await import("../src/lib/viewOnlyAccess.ts");

test("Marketing can reassign any lead, like an Admin; HR and agents can't", () => {
  assert.deepEqual(users.filter(canReassign).map(u => u.id), ["admin", "marketing", "managerB"]);
});

test("Marketing can pick every active sales person, never Marketing or HR", () => {
  const properties = [{ id: "p1", teamAssignmentMode: "ALL_MEMBERS" }, { id: "p2", teamAssignmentMode: "CUSTOM_MEMBERS", assignedTeam: [{ userId: "agentA" }] }];
  const pick = (caller, ids) => eligibleAssignees({ users, properties, selectedPropertyIds: new Set(ids), caller, targetLeads: [lead] }).map(u => u.id);
  assert.deepEqual(pick(marketing, ["p1"]), ["managerA", "managerB", "agentA"]); // agentB already has the lead
  assert.deepEqual(pick(marketing, ["p1"]), pick(admin, ["p1"]));
  assert.deepEqual(pick(marketing, ["p2"]), ["agentA"]);
  assert.deepEqual(pick(managerA, ["p1"]), ["agentA", "managerB"]); // unchanged
});

test("nothing else opens up for Marketing", () => {
  assert.equal(canUploadLeads(marketing), false);
  assert.equal(canChangeLeadStatus(lead, marketing, users), false);
});

test("Marketing can open the leads list behind a Property Not Linked alert; HR can't", () => {
  const link = "/crm/dashboard/alert-leads?detail=x";
  assert.equal(canViewOnlyOpen({ role: "AGENT", department: "MARKETING" }, link), true);
  assert.equal(canViewOnlyOpen({ role: "AGENT", department: "HR" }, link), false);
});
