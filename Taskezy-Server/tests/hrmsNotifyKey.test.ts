// Run: npm test
// Dastak's server proves itself with HRMS_NOTIFY_KEY (src/modules/hrms/hrms.service.ts isBearerKey).
import { test } from "node:test";
import assert from "node:assert/strict";
import { isBearerKey } from "../src/modules/hrms/hrms.service";

const key = "k".repeat(44);

test("accepts the exact key as a bearer token", () => {
  assert.equal(isBearerKey(`Bearer ${key}`, key), true);
});

test("refuses a wrong, partial or missing key", () => {
  assert.equal(isBearerKey(`Bearer ${"x".repeat(44)}`, key), false);
  assert.equal(isBearerKey(`Bearer ${key.slice(1)}`, key), false);
  assert.equal(isBearerKey(key, key), false);
  assert.equal(isBearerKey(undefined, key), false);
});

test("refuses everyone while the key is not set", () => {
  assert.equal(isBearerKey("Bearer ", undefined), false);
  assert.equal(isBearerKey("Bearer anything", undefined), false);
});
