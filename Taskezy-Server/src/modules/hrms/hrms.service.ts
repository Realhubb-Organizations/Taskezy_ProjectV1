import { randomUUID, timingSafeEqual } from "crypto";
import jwt from "jsonwebtoken";
import { env } from "../../config/env";
import { query } from "../../db/pool";
import { createNotification } from "../notifications/notifications.service";
import { askDastakAt, rememberingHrmsAccess } from "./hrmsAccess";

// HRMS is Dastak, a separate app (hrms.taskezy.in). People Dastak says may
// open it (or, without HRMS_API_URL, the people in HRMS_EMAILS) open it from
// the sidebar with a one-time pass instead of a second sign-in: signed here
// with the private key, checked by Dastak with the public key, valid 60
// seconds and accepted once (Dastak ADR 0039, ADR 0052). Dastak still decides
// what each person may see there.
const PASS_LIFETIME_SECONDS = 60;

const HRMS_EMAILS = env.HRMS_EMAILS.split(",")
  .map(email => email.trim().toLowerCase())
  .filter(Boolean);

const PRIVATE_KEY = env.HRMS_PASS_PRIVATE_KEY
  ? Buffer.from(env.HRMS_PASS_PRIVATE_KEY, "base64").toString("utf8")
  : null;

const askDastak =
  env.HRMS_API_URL && env.HRMS_NOTIFY_KEY
    ? rememberingHrmsAccess(askDastakAt(env.HRMS_API_URL, env.HRMS_NOTIFY_KEY))
    : null;

export async function hasHrmsAccess(email: string | null | undefined): Promise<boolean> {
  if (!PRIVATE_KEY || !email) return false;
  if (askDastak) return askDastak(email);
  return HRMS_EMAILS.includes(email.trim().toLowerCase());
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

// Dastak's alerts, shown here as HRMS notifications: the bell's HRMS tab and a
// push to the person's phones, like any other notification. Dastak calls with
// HRMS_NOTIFY_KEY; a tap opens the HRMS page (Dastak ADR 0050).
export const HRMS_NOTIFY_CATEGORIES = ["LEAVE", "ATTENDANCE", "REGULARIZATION", "CLAIM", "GENERAL"] as const;

export interface HrmsNotification {
  email: string;
  category: (typeof HRMS_NOTIFY_CATEGORIES)[number];
  title: string;
  message: string;
  link?: string;
}

/** Whether an Authorization header carries `key` (compared in constant time). */
export function isBearerKey(header: string | undefined, key: string | undefined): boolean {
  if (!key) return false;
  const provided = Buffer.from(header ?? "");
  const expected = Buffer.from(`Bearer ${key}`);
  return provided.length === expected.length && timingSafeEqual(provided, expected);
}

/** Notifies the active user with this email; false when there is none. */
export async function notifyFromHrms(input: HrmsNotification): Promise<boolean> {
  const { rows } = await query<{ id: string }>(
    `SELECT id FROM users WHERE lower(email) = lower($1) AND status = 'ACTIVE' LIMIT 1`,
    [input.email.trim()]
  );
  const userId = rows[0]?.id;
  if (!userId) return false;
  await createNotification({
    system: "HRMS",
    category: input.category,
    title: input.title,
    message: input.message,
    recipientUserId: userId,
    link: input.link ?? "/hrms"
  });
  return true;
}
