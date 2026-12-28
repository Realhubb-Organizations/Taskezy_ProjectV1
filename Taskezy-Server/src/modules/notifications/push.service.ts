import { cert, getApps, initializeApp } from "firebase-admin/app";
import { getMessaging } from "firebase-admin/messaging";
import { env } from "../../config/env";
import { query } from "../../db/pool";
import { logger } from "../../utils/logger";

const DEAD_TOKEN_CODES = new Set(["messaging/registration-token-not-registered", "messaging/invalid-registration-token"]);
let warnedDisabled = false;

export interface PushPayload {
  title: string;
  body: string;
  link: string | null;
  /** CRM: the tap opens this lead, same as clicking it in the bell. */
  leadId: string | null;
  notificationId: string;
  category: string;
  system: string;
}

/** Mirrors frontend's notificationSound.ts resolveNotificationSoundKind mapping, for FCM channel routing. */
function resolvePushChannelId(category: string, system: string): string {
  if (category === "NEW_LEAD") return "leads";
  if (category === "REMINDER") return "reminder";
  if (system === "HRMS") return "hrms";
  if (system === "FINANCE") return "finance";
  return "activity";
}

async function sendPushToTokenRows(rows: { token: string }[], payload: PushPayload): Promise<void> {
  const b64 = env.FIREBASE_SERVICE_ACCOUNT_B64;
  if (!b64) {
    if (!warnedDisabled) {
      warnedDisabled = true;
      logger.warn("FIREBASE_SERVICE_ACCOUNT_B64 not set; push notifications are disabled");
    }
    return;
  }
  if (rows.length === 0) return;

  try {
    if (getApps().length === 0) {
      initializeApp({ credential: cert(JSON.parse(Buffer.from(b64, "base64").toString("utf8"))) });
    }

    const tokens = rows.map((r) => r.token);
    const res = await getMessaging().sendEachForMulticast({
      tokens,
      notification: { title: payload.title, body: payload.body },
      data: { link: payload.link ?? "", leadId: payload.leadId ?? "", system: payload.system, notificationId: payload.notificationId },
      android: { priority: "high", notification: { channelId: resolvePushChannelId(payload.category, payload.system) } }
    });

    const deadTokens = tokens.filter((_, i) => {
      const code = res.responses[i].error?.code;
      return code !== undefined && DEAD_TOKEN_CODES.has(code);
    });
    // A phone Firebase refuses for another reason (e.g. registered for another
    // Firebase project) used to fail silently. Log only the error codes and a
    // count, never the tokens.
    const otherFailures = res.responses
      .map(r => r.error?.code)
      .filter((code): code is string => code !== undefined && !DEAD_TOKEN_CODES.has(code));
    if (otherFailures.length > 0) {
      logger.warn({ codes: [...new Set(otherFailures)], failed: otherFailures.length, of: tokens.length, system: payload.system }, "Push refused for some phones");
    }
    if (deadTokens.length > 0) {
      await query(`DELETE FROM user_devices WHERE token = ANY($1)`, [deadTokens]);
    }
  } catch (err) {
    // Deliberately log only the error name/code: parse and SDK errors can echo key or token fragments.
    logger.error({ errName: (err as Error)?.name, code: (err as { code?: string })?.code }, "Push send failed");
  }
}

/** Sends a push to every registered device of a user. Never throws; failures are logged and swallowed. */
export async function sendPushToUser(userId: string, payload: PushPayload): Promise<void> {
  const { rows } = await query<{ token: string }>(`SELECT token FROM user_devices WHERE user_id = $1`, [userId]);
  await sendPushToTokenRows(rows, payload);
}

/** Sends a push to every registered device of every user (the Admin "Announce" feature). Never throws. */
export async function sendPushToAllUsers(payload: PushPayload): Promise<void> {
  const { rows } = await query<{ token: string }>(`SELECT token FROM user_devices`);
  await sendPushToTokenRows(rows, payload);
}
