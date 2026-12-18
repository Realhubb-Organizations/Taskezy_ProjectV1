// Run: npm test
// Saved copies of server answers (src/lib/readCache.ts): reused only while nothing they show has changed.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { registerHooks } from "node:module";
import { fileURLToPath } from "node:url";
import ts from "typescript";

// The app's files are written for the bundler: add the missing ".ts" and compile them here.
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
const cache = await import("../src/lib/readCache.ts");
const api = await import("../src/lib/apiClient.ts");

let asked; // how many times a test's loader went to the "server"
const answer = value => () => { asked += 1; return Promise.resolve(value); };
const later = () => {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject, load: () => { asked += 1; return promise; } };
};
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

let fetched; // [{ path, method }]
globalThis.fetch = async (url, init = {}) => {
  fetched.push({ path: new URL(url).pathname, method: init.method ?? "GET" });
  return new Response(JSON.stringify({ success: true, data: { totalLeads: 5 } }), { status: 200 });
};

beforeEach(() => {
  cache.setReadCacheLive(true);
  asked = 0;
  fetched = [];
});

test("a copy nothing has changed since is reused without asking again", async () => {
  const load = answer({ totalLeads: 5 });
  assert.deepEqual(await cache.cachedRead("stats", ["leads"], load), { totalLeads: 5 });
  assert.deepEqual(await cache.cachedRead("stats", ["leads"], load), { totalLeads: 5 });
  assert.equal(asked, 1);
});

test("a different question gets its own copy", async () => {
  await cache.cachedRead("stats?a", ["leads"], answer(1));
  await cache.cachedRead("stats?b", ["leads"], answer(2));
  assert.equal(asked, 2);
});

test("a change in an area the copy shows makes it old; other areas don't", async () => {
  const load = answer(1);
  await cache.cachedRead("stats", ["leads", "followups"], load);
  cache.markReadCacheOld(["properties"]);
  await cache.cachedRead("stats", ["leads", "followups"], load);
  assert.equal(asked, 1);
  cache.markReadCacheOld(["followups"]);
  await cache.cachedRead("stats", ["leads", "followups"], load);
  assert.equal(asked, 2);
});

test("a copy past its age limit is asked again", async () => {
  const load = answer(1);
  await cache.cachedRead("stats", ["leads"], load, 20);
  await wait(40);
  await cache.cachedRead("stats", ["leads"], load, 20);
  assert.equal(asked, 2);
});

test("two asks at the same moment share one call", async () => {
  const slow = later();
  const first = cache.cachedRead("stats", ["leads"], slow.load);
  const second = cache.cachedRead("stats", ["leads"], slow.load);
  slow.resolve(7);
  assert.deepEqual([await first, await second], [7, 7]);
  assert.equal(asked, 1);
});

test("an answer that was on its way when a change came is not kept as fresh", async () => {
  const slow = later();
  const first = cache.cachedRead("stats", ["leads"], slow.load);
  cache.markReadCacheOld(["leads"]);
  slow.resolve("before the change");
  await first;
  assert.equal(await cache.cachedRead("stats", ["leads"], answer("after the change")), "after the change");
});

test("a change makes the next ask start its own call, not join the old one", async () => {
  const slow = later();
  const first = cache.cachedRead("stats", ["leads"], slow.load);
  cache.markReadCacheOld(["leads"]);
  const second = cache.cachedRead("stats", ["leads"], answer("after the change"));
  slow.resolve("before the change");
  assert.deepEqual([await first, await second], ["before the change", "after the change"]);
});

test("an answer that was on its way when copies were cleared is not kept", async () => {
  const slow = later();
  const first = cache.cachedRead("stats", ["leads"], slow.load);
  cache.clearReadCache();
  slow.resolve("old session");
  await first;
  assert.equal(await cache.cachedRead("stats", ["leads"], answer("new session")), "new session");
});

test("a failed answer is not kept", async () => {
  await assert.rejects(cache.cachedRead("stats", ["leads"], () => { asked += 1; return Promise.reject(new Error("offline")); }));
  assert.equal(await cache.cachedRead("stats", ["leads"], answer(3)), 3);
  assert.equal(asked, 2);
});

test("nothing is reused while the live connection is down", async () => {
  const load = answer(1);
  cache.setReadCacheLive(false);
  await cache.cachedRead("stats", ["leads"], load);
  await cache.cachedRead("stats", ["leads"], load);
  assert.equal(asked, 2);
});

test("copies saved before the live connection opened are thrown away", async () => {
  const load = answer(1);
  await cache.cachedRead("stats", ["leads"], load);
  cache.setReadCacheLive(true);
  await cache.cachedRead("stats", ["leads"], load);
  assert.equal(asked, 2);
});

test("a finished bulk job throws every copy away", async () => {
  await api.apiGetLeadStats();
  await api.pollJob(async () => ({ state: "completed", result: { done: 3 } }));
  await api.apiGetLeadStats();
  assert.equal(fetched.filter(call => call.path.endsWith("/leads/stats")).length, 2);
});

test("lead numbers asked twice reach the server once", async () => {
  await api.apiGetLeadStats({ excludeBulkUpload: true });
  await api.apiGetLeadStats({ excludeBulkUpload: true });
  assert.equal(fetched.length, 1);
});

test("any save throws every copy away, so your own change shows at once", async () => {
  await api.apiGetLeadStats();
  await api.apiMarkNotificationRead("1");
  await api.apiGetLeadStats();
  assert.deepEqual(fetched.map(call => call.method), ["GET", "PATCH", "GET"]);
  assert.equal(fetched.filter(call => call.path.endsWith("/leads/stats")).length, 2);
});

test("the background heartbeat keeps the copies", async () => {
  await api.apiGetLeadStats();
  await api.apiSendPresenceHeartbeat(true, "test");
  await api.apiGetLeadStats();
  assert.equal(fetched.filter(call => call.path.endsWith("/leads/stats")).length, 1);
});

test("signing out throws every copy away", async () => {
  await api.apiGetLeadStats();
  api.clearApiSession();
  await api.apiGetLeadStats();
  assert.equal(fetched.filter(call => call.path.endsWith("/leads/stats")).length, 2);
});

test("the 10-row list is reused only where a screen asks for it", async () => {
  await api.apiListLeadsPage(1, 10, {}, true);
  await api.apiListLeadsPage(1, 10, {}, true);
  await api.apiListLeadsPage(1, 10, {});
  assert.equal(fetched.filter(call => call.path.endsWith("/leads")).length, 2);
});
