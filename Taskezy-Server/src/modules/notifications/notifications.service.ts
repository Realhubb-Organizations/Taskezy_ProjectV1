import { pool } from "../../db/pool";
import { logger } from "../../utils/logger";
import { publishToUser, publishToAll } from "../../utils/sseHub";
import { sendPushToUser, sendPushToAllUsers } from "./push.service";
import { BOOKING_APPROVAL_TITLE, SALES_PNL_TITLE } from "./notificationLifetime";

export interface CreateNotificationInput {
  system: "CRM" | "HRMS" | "FINANCE" | "ADMIN";
  category: "NEW_LEAD" | "REMINDER" | "REGULARIZATION" | "ATTENDANCE" | "LEAVE" | "INVOICE" | "CLAIM" | "KYC" | "GENERAL" | "REASSIGNMENT" | "MISSED_SLA";
  title: string;
  message: string;
  /** null = broadcast to every user (recipient_user_id IS NULL — see DATA_DICTIONARY.md), used by the Admin "Announce" feature. */
  recipientUserId: string | null;
  leadId?: string;
  link?: string;
  /** Only listed in the bell: no phone alert, pop-up or sound. */
  bellOnly?: boolean;
}

/** Inserts a notification row and pushes it live — to one recipient, or to everyone if recipientUserId is null. */
export async function createNotification(input: CreateNotificationInput): Promise<void> {
  const { rows } = await pool.query(
    `INSERT INTO notifications (system, category, title, message, recipient_user_id, lead_id, link)
     VALUES ($1, $2, $3, $4, $5, $6, $7)
     RETURNING id, system, category, title, message, read, lead_id, link, created_at`,
    [input.system, input.category, input.title, input.message, input.recipientUserId, input.leadId ?? null, input.link ?? null]
  );
  if (input.bellOnly) return;
  const pushPayload = {
    title: input.title,
    body: input.message,
    link: input.link ?? null,
    leadId: input.leadId ?? null,
    notificationId: rows[0].id,
    category: input.category,
    system: input.system
  };
  if (input.recipientUserId) {
    publishToUser(input.recipientUserId, "notification", rows[0]);
    sendPushToUser(input.recipientUserId, pushPayload).catch(() => {});
  } else {
    publishToAll("notification", rows[0]);
    sendPushToAllUsers(pushPayload).catch(() => {});
  }
}

// Lead-linked alerts that are finished once someone acts on the lead (a status
// update) — deleteLeadActivityNotifications below clears these. A call clears
// only NEW_LEAD (call-attempts.routes.ts). Until then,
// notificationLifetime.ts decides how long each kind stays visible.
export const LEAD_ACTIVITY_CATEGORIES = ["NEW_LEAD", "REMINDER", "MISSED_SLA", "GENERAL", "REASSIGNMENT", "KYC"] as const;

/**
 * Deletes a lead's activity alerts for every recipient (the agent and any
 * manager/admin escalation copies) once the lead has been acted on.
 * Best-effort and never throws: a failed cleanup (e.g. the DB role lacks
 * DELETE before migration 023's grant) must not fail the action that triggered it.
 */
export async function deleteLeadActivityNotifications(
  leadId: string,
  categories: readonly string[] = LEAD_ACTIVITY_CATEGORIES
): Promise<void> {
  try {
    await pool.query(`DELETE FROM notifications WHERE lead_id = $1 AND category::text = ANY($2::text[])`, [leadId, categories]);
  } catch (err) {
    logger.warn({ errCode: (err as { code?: string }).code, leadId }, "Could not delete a lead's activity notifications");
  }
}

/** A booking was approved or rejected: its Booking Approval alert is done for everyone. Never throws, like the above. */
export async function deleteBookingAlerts(leadId: string): Promise<void> {
  try {
    await pool.query(`DELETE FROM notifications WHERE lead_id = $1 AND title = ANY($2::text[])`, [leadId, [BOOKING_APPROVAL_TITLE, SALES_PNL_TITLE]]);
  } catch (err) {
    logger.warn({ errCode: (err as { code?: string }).code, leadId }, "Could not delete a booking's approval notifications");
  }
}
