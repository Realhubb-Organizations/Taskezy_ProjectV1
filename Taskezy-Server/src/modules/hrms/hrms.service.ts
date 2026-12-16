import { randomUUID } from "crypto";
import jwt from "jsonwebtoken";
import { env } from "../../config/env";

// HRMS is Dastak, a separate app (hrms.taskezy.in). People in HRMS_EMAILS open
// it from the sidebar with a one-time pass instead of a second sign-in: signed
// here with the private key, checked by Dastak with the public key, valid 60
// seconds and accepted once (Dastak ADR 0039). Dastak still decides what each
// person may see there.
const PASS_LIFETIME_SECONDS = 60;

const HRMS_EMAILS = env.HRMS_EMAILS.split(",")
  .map(email => email.trim().toLowerCase())
  .filter(Boolean);

const PRIVATE_KEY = env.HRMS_PASS_PRIVATE_KEY
  ? Buffer.from(env.HRMS_PASS_PRIVATE_KEY, "base64").toString("utf8")
  : null;

export function hasHrmsAccess(email: string | null | undefined): email is string {
  return !!PRIVATE_KEY && !!email && HRMS_EMAILS.includes(email.trim().toLowerCase());
}

export function makeHrmsPass(email: string): string {
  if (!PRIVATE_KEY) throw new Error("HRMS_PASS_PRIVATE_KEY is not set");
  return jwt.sign({}, PRIVATE_KEY, {
    algorithm: "ES256",
    issuer: "taskezy",
    audience: "dastak",
    subject: email.trim().toLowerCase(),
    jwtid: randomUUID(),
    expiresIn: PASS_LIFETIME_SECONDS
  });
}
