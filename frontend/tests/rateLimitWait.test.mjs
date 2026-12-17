// Run: npm test
// A long download must wait out the API's per-minute limit, not give up (src/lib/rateLimitWait.ts).
import { test } from "node:test";
import assert from "node:assert/strict";
import { waitOutRateLimit } from "../src/lib/rateLimitWait.ts";

const refusal = status => Object.assign(new Error("refused"), { status });
/** Fails with each status in turn, then answers "ok". */
const server = (...statuses) => { const s = { calls: 0, run: async () => { const st = statuses[s.calls++]; if (st) throw refusal(st); return "ok"; } }; return s; };
const clock = () => { const c = { waited: [], sleep: async ms => { c.waited.push(ms); } }; return c; };

test("waits and asks again after a refusal", async () => {
  const s = server(429, 429), c = clock();
  assert.equal(await waitOutRateLimit(s.run, c.sleep), "ok");
  assert.equal(s.calls, 3);
  assert.equal(c.waited.length, 2);
});

test("keeps trying for longer than the limit's one minute, then gives up", async () => {
  const s = server(...Array(50).fill(429)), c = clock();
  await assert.rejects(waitOutRateLimit(s.run, c.sleep), { status: 429 });
  const total = c.waited.reduce((a, b) => a + b, 0);
  assert.ok(total > 60_000 && total <= 90_000, `waited ${total}`);
});

test("any other error fails at once", async () => {
  for (const status of [401, 403, 500]) {
    const s = server(status), c = clock();
    await assert.rejects(waitOutRateLimit(s.run, c.sleep), { status });
    assert.deepEqual([s.calls, c.waited.length], [1, 0]);
  }
});
