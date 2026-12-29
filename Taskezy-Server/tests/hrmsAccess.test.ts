// Run: npm test
// Taskezy's HRMS link follows Dastak's People (src/modules/hrms/hrmsAccess.ts, Dastak ADR 0052).
import { test } from "node:test";
import assert from "node:assert/strict";
import { REMEMBER_NO_MS, REMEMBER_YES_MS, rememberingHrmsAccess } from "../src/modules/hrms/hrmsAccess";

function dastak(answers: Record<string, boolean>) {
  const asked: string[] = [];
  let down = false;
  return {
    asked,
    goDown: () => { down = true; },
    ask: async (email: string) => {
      asked.push(email);
      if (down) throw new Error("unreachable");
      return answers[email] ?? false;
    }
  };
}

test("asks Dastak with the email in lower case and passes its answer on", async () => {
  const fake = dastak({ "bhawesh@realhubb.in": true });
  const canOpen = rememberingHrmsAccess(fake.ask, () => 0);
  assert.equal(await canOpen(" Bhawesh@RealHubb.in "), true);
  assert.equal(await canOpen("nobody@realhubb.in"), false);
  assert.deepEqual(fake.asked, ["bhawesh@realhubb.in", "nobody@realhubb.in"]);
});

test("remembers a yes for 5 minutes and a no for 1 minute", async () => {
  let now = 0;
  const fake = dastak({ "yes@realhubb.in": true });
  const canOpen = rememberingHrmsAccess(fake.ask, () => now);
  await canOpen("yes@realhubb.in");
  await canOpen("no@realhubb.in");
  now = REMEMBER_NO_MS - 1;
  await canOpen("yes@realhubb.in");
  await canOpen("no@realhubb.in");
  assert.equal(fake.asked.length, 2, "nothing asked again inside a minute");
  now = REMEMBER_NO_MS + 1;
  await canOpen("yes@realhubb.in");
  await canOpen("no@realhubb.in");
  assert.deepEqual(fake.asked.slice(2), ["no@realhubb.in"], "a no is asked again after a minute");
  now = REMEMBER_YES_MS + 1;
  await canOpen("yes@realhubb.in");
  assert.equal(fake.asked.at(-1), "yes@realhubb.in", "a yes is asked again after 5 minutes");
});

test("keeps the last answer when Dastak can't be reached, and hides the link with none", async () => {
  let now = 0;
  const fake = dastak({ "yes@realhubb.in": true });
  const canOpen = rememberingHrmsAccess(fake.ask, () => now);
  await canOpen("yes@realhubb.in");
  fake.goDown();
  now = REMEMBER_YES_MS + 1;
  assert.equal(await canOpen("yes@realhubb.in"), true);
  assert.equal(await canOpen("new@realhubb.in"), false);
});
