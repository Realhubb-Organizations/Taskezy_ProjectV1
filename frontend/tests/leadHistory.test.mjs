// Run: npm test
// Lead lists ask for only the latest history entry; opening one lead still gets all of it (src/lib/apiClient.ts).
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { registerHooks } from "node:module";
import { fileURLToPath } from "node:url";
import ts from "typescript";

// apiClient.ts is written for the bundler: add the missing ".ts" and compile it here.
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
const api = await import("../src/lib/apiClient.ts");

let asked; // every URL the app asked the server for
globalThis.fetch = async url => {
  asked.push(new URL(url));
  const { pathname } = new URL(url);
  if (pathname.endsWith("/auth/login")) return Response.json({ success: true, data: { accessToken: "t", user: {} } });
  if (pathname === "/api/v1/leads") return Response.json({ success: true, data: [], meta: { page: 1, totalPages: 1, total: 0 } });
  return Response.json({ success: true, data: { id: "lead-1", logs: [] } });
};

beforeEach(async () => {
  asked = [];
  api.clearApiSession();
  await api.apiLogin("a@example.com", "x");
  asked = [];
});

test("the full lead download asks for the latest history entry only", async () => {
  await api.apiListAllLeads();
  assert.equal(asked.length, 1);
  assert.equal(asked[0].searchParams.get("history"), "latest");
});

test("a page of the Leads table asks for the latest history entry only", async () => {
  await api.apiListLeadsPage(1, 10, { status: ["NEW_LEAD"] });
  assert.equal(asked[0].searchParams.get("history"), "latest");
  assert.equal(asked[0].searchParams.get("pageSize"), "10");
});

test("opening one lead asks for its whole history", async () => {
  await api.apiGetLead("lead-1");
  assert.equal(asked[0].pathname, "/api/v1/leads/lead-1");
  assert.equal(asked[0].searchParams.get("history"), null);
});
