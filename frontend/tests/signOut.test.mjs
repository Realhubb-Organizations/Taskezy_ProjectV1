// Run: npm test
// What one person loaded must never reach the next person on the same tab (src/lib/apiClient.ts).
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

const reply = (status, data) => new Response(JSON.stringify({ success: status < 400, data, error: { message: "no" } }), { status });
const tick = () => new Promise(resolve => setTimeout(resolve, 5));
let waiting; // calls to the API not answered yet: [{ path, token, answer }]
globalThis.fetch = (url, init = {}) =>
  new Promise((answer, fail) =>
    waiting.push({ path: new URL(url).pathname, token: init.headers?.Authorization, answer: (status, data) => answer(reply(status, data)), fail })
  );
const take = path => {
  const i = waiting.findIndex(call => call.path.endsWith(path));
  assert.notEqual(i, -1, `${path} was not asked for; waiting: ${waiting.map(call => call.path)}`);
  return waiting.splice(i, 1)[0];
};
const signIn = async token => {
  const done = api.apiLogin("a@example.com", "x");
  await tick();
  take("/auth/login").answer(200, { accessToken: token, user: {} });
  await done;
};

beforeEach(async () => {
  waiting = [];
  api.clearApiSession();
  await signIn("admin");
});

test("a list that arrives after sign-out is refused, a save is not", { timeout: 5000 }, async () => {
  const list = api.apiListUsers();
  const save = api.apiMarkNotificationRead("1");
  const out = api.apiLogout();
  take("/users").answer(200, ["admin's list"]);
  await assert.rejects(list, { status: 401 });
  waiting.find(call => call.path.includes("/notifications/")).answer(200, {});
  await save;
  take("/auth/logout").answer(200, {});
  await out;
});

test("a list repeated after a session renewal is refused too", { timeout: 5000 }, async () => {
  const list = api.apiListUsers();
  list.catch(() => {});
  take("/users").answer(401);
  await tick();
  const out = api.apiLogout();
  take("/auth/refresh").answer(200, { accessToken: "admin-2" });
  await tick();
  take("/users").answer(200, ["admin's list"]);
  await assert.rejects(list, { status: 401 });
  take("/auth/logout").answer(200, {});
  await out;
});

test("a renewal that fails on a bad connection does not count as a sign-out", { timeout: 5000 }, async () => {
  const list = api.apiListUsers();
  const other = api.apiListProperties();
  take("/properties").answer(401);
  await tick();
  take("/auth/refresh").fail(new TypeError("network"));
  await assert.rejects(other);
  take("/users").answer(200, ["list"]);
  assert.deepEqual(await list, ["list"]);
});

test("the next sign-in waits for a slow sign-out, and keeps its session", { timeout: 5000 }, async () => {
  const out = api.apiLogout();
  const next = api.apiLogin("b@example.com", "x");
  await tick();
  assert.ok(!waiting.some(call => call.path.endsWith("/auth/login")), "signed in before the sign-out finished");
  take("/auth/logout").answer(200, {});
  await out;
  await tick();
  take("/auth/login").answer(200, { accessToken: "agent", user: {} });
  await next;
  assert.equal(api.getAccessToken(), "agent");
});

test("a renewal answered after sign-out does not bring the old session back", { timeout: 5000 }, async () => {
  const list = api.apiListUsers();
  list.catch(() => {});
  take("/users").answer(401);
  await tick();
  api.clearApiSession();
  await signIn("agent");
  take("/auth/refresh").answer(200, { accessToken: "admin-2" });
  await assert.rejects(list);
  assert.equal(api.getAccessToken(), "agent");
});
