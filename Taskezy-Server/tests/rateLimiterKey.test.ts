// Run: npm test
// Which budget the API limiter counts a request against
// (src/middleware/rateLimiter.ts apiLimitKey): one per device sign-in.
import { test } from "node:test";
import assert from "node:assert/strict";
import jwt from "jsonwebtoken";
import { apiLimitKey } from "../src/middleware/rateLimiter";
import { signAccessToken, type AccessTokenPayload } from "../src/utils/tokens";

const base: AccessTokenPayload = { sub: "user-1", name: "Super Admin", role: "ADMIN", department: null, roleType: null };
const bearer = (payload: AccessTokenPayload) => `Bearer ${signAccessToken(payload)}`;

test("same account on two devices gets two budgets", () => {
  const phone = apiLimitKey(bearer({ ...base, sid: "sign-in-A" }), "1.1.1.1");
  const laptop = apiLimitKey(bearer({ ...base, sid: "sign-in-B" }), "1.1.1.1");
  assert.equal(phone, "user:user-1:sign-in-A");
  assert.equal(laptop, "user:user-1:sign-in-B");
  assert.notEqual(phone, laptop);
});

test("a refreshed token on the same device keeps the same budget", () => {
  const first = apiLimitKey(bearer({ ...base, sid: "sign-in-A" }), "1.1.1.1");
  const renewed = apiLimitKey(bearer({ ...base, sid: "sign-in-A", name: "Renamed" }), "2.2.2.2");
  assert.equal(first, renewed);
});

test("a token issued before sid existed counts per account, as before", () => {
  assert.equal(apiLimitKey(bearer(base), "1.1.1.1"), "user:user-1");
});

test("no token, a bad token or an expired token counts per IP", () => {
  assert.equal(apiLimitKey(undefined, "1.1.1.1"), "1.1.1.1");
  assert.equal(apiLimitKey("Bearer not-a-token", "1.1.1.1"), "1.1.1.1");
  const expired = jwt.sign({ ...base, sid: "sign-in-A", exp: Math.floor(Date.now() / 1000) - 60 }, process.env.JWT_ACCESS_SECRET as string);
  assert.equal(apiLimitKey(`Bearer ${expired}`, "1.1.1.1"), "1.1.1.1");
  assert.equal(apiLimitKey(undefined, undefined), "unknown");
});

test("a token with an edited sid is not trusted", () => {
  const [head, , sig] = signAccessToken({ ...base, sid: "sign-in-A" }).split(".");
  const forgedBody = Buffer.from(JSON.stringify({ ...base, sid: "sign-in-FAKE" })).toString("base64url");
  assert.equal(apiLimitKey(`Bearer ${head}.${forgedBody}.${sig}`, "1.1.1.1"), "1.1.1.1");
});
