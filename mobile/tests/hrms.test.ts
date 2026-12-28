// Run: node --test mobile/tests/*.test.ts (Node 22.18+ runs TypeScript directly).
import { test } from "node:test";
import assert from "node:assert/strict";
import { hrmsAddress } from "../src/hrmsAddress.ts";

test("HRMS opens signed in, with the pass after the # so no server ever logs it", () => {
  assert.equal(hrmsAddress("abc.def+/="), "https://hrms.taskezy.in/#taskezy-pass=abc.def%2B%2F%3D");
});

test("without a pass HRMS opens on its own sign-in page", () => {
  assert.equal(hrmsAddress(null), "https://hrms.taskezy.in/");
});
