import { isViewOnly } from "../../config/viewOnlyAccess";

// Titles the time limits below look for. Always send these alerts with the
// constant, or they fall back to the 1-hour limit.
export const BOOKING_APPROVAL_TITLE = "Booking Approval";
/** The same alert, as HR sees it. */
export const SALES_PNL_TITLE = "Finance - Sales PNL";
export const EOD_SUMMARY_TITLE = "End of Day Summary";
export const TEAM_EOD_SUMMARY_TITLE = "Team End of Day Summary";

/**
 * How the Meta lead-loss warnings start (metaHealthAlerts.ts). A lasting
 * problem is reported again only after 7 days, so these are kept that long.
 */
export const META_WARNING = {
  pageNotConnected: "Facebook Page not connected: ",
  pageStopped: "Facebook Page connection stopped working: ",
  campaignPage: "Campaign on an unconnected Page: ",
  leadsMissing: "Meta leads missing: "
} as const;

/** A reminder still pending when its alert reaches the limit is sent again (followupScheduler, stuckCallScheduler). */
export const REMINDER_HOURS = 48;

const KEPT_48H_TITLES = [BOOKING_APPROVAL_TITLE, SALES_PNL_TITLE, EOD_SUMMARY_TITLE, TEAM_EOD_SUMMARY_TITLE];

/**
 * How long each alert is kept (28 Dec 2026), counted from when it arrived:
 *  - New Leads: 48 hours
 *  - Activity and SLA: 1 hour, except announcements (sent to everyone), the
 *    End of Day summaries and booking approvals: 48 hours
 *  - Reminder Alerts: 48 hours, except the Meta lead-loss warnings (7 days,
 *    by dataRetentionJob) and Marketing's, 1 day
 *  - HRMS and Finance: 72 hours, so a weekend away doesn't hide them
 */
function withinLimitSql(reminders: string): string {
  const titles = KEPT_48H_TITLES.map(t => `'${t}'`).join(", ");
  return `CASE
    WHEN system <> 'CRM' THEN created_at > now() - interval '72 hours'
    WHEN category = 'REMINDER' THEN ${reminders}
    WHEN category = 'NEW_LEAD' OR recipient_user_id IS NULL OR title IN (${titles}) THEN created_at > now() - interval '48 hours'
    ELSE created_at > now() - interval '1 hour'
  END`;
}

// Marketing's only reminders are the page/campaign connection alerts: 1 day.
const MARKETING_REMINDER_SQL = "created_at > now() - interval '1 day'";

const REMINDER_SQL = `(created_at > now() - interval '${REMINDER_HOURS} hours' OR ${Object.values(META_WARNING)
  .map(start => `title LIKE '${start}%'`).join(" OR ")})`;

/**
 * An opened alert is finished and gets deleted, with two exceptions:
 *  - an announcement is one row shared by everyone, so it stays for the others;
 *  - a reminder stays, hidden, for its first 24 hours: alertUnlinkedSource and
 *    waitingLeadsReminder look for today's, and would send it again without it.
 */
export const DELETE_ONCE_OPENED_SQL =
  "(recipient_user_id IS NOT NULL AND (category <> 'REMINDER' OR created_at < now() - interval '24 hours'))";

/** Which notifications this person still sees: not opened yet, and within its time limit. */
export function visibleNotificationSql(user: { role: string; department: string | null }): string {
  const isMarketing = isViewOnly(user) && user.department === "MARKETING";
  return `(read = false OR (recipient_user_id IS NULL AND read_at > now() - interval '48 hours'))
    AND ${withinLimitSql(isMarketing ? MARKETING_REMINDER_SQL : REMINDER_SQL)}`;
}

/** Finished alerts, for notificationCleanupScheduler to delete: past the time limit, or opened. */
export const FINISHED_NOTIFICATION_SQL = `NOT (${withinLimitSql(
  `${MARKETING_REMINDER_SQL} OR (${REMINDER_SQL} AND NOT EXISTS (
      SELECT 1 FROM users u WHERE u.id = recipient_user_id AND u.role = 'AGENT' AND u.department = 'MARKETING'))`
)}) OR (read AND ${DELETE_ONCE_OPENED_SQL}) OR (read AND read_at < now() - interval '48 hours')`;
