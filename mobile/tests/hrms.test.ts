// Run: node --test mobile/tests/*.test.ts (Node 22.18+ runs TypeScript directly).
import { test } from "node:test";
import assert from "node:assert/strict";
import { hrmsAddress, staysInHrms } from "../src/hrmsAddress.ts";

test("HRMS opens signed in, with the pass after the # so no server ever logs it", () => {
  assert.equal(hrmsAddress("abc.def+/="), "https://hrms.taskezy.in/?in=taskezy#taskezy-pass=abc.def%2B%2F%3D");
});

test("without a pass HRMS opens on its own sign-in page", () => {
  assert.equal(hrmsAddress(null), "https://hrms.taskezy.in/?in=taskezy");
});

test("HRMS's own pages stay in the HRMS screen; other links open their own app", () => {
  assert.equal(staysInHrms("https://hrms.taskezy.in/?in=taskezy"), true);
  assert.equal(staysInHrms("blob:https://hrms.taskezy.in/1f2e"), true);
  assert.equal(staysInHrms("https://hrms.taskezy.in.evil.example/"), false);
  assert.equal(staysInHrms("https://maps.google.com/?q=12.9,77.6"), false);
  assert.equal(staysInHrms("tel:+919999999999"), false);
});
