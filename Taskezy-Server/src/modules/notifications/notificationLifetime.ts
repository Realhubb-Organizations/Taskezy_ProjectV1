import { isViewOnly } from "../../config/viewOnlyAccess";

// Titles the time limits below look for. Always send these alerts with the
// constant, or they fall back to the 1-hour limit.
export const BOOKING_APPROVAL_TITLE = "Booking Approval";
/** The same alert, as HR sees it. */
export const SALES_PNL_TITLE = "Finance - Sales PNL";
export const EOD_SUMMARY_TITLE = "End of Day Summary";
export const TEAM_EOD_SUMMARY_TITLE = "Team End of Day Summary";

const KEPT_48H_TITLES = [BOOKING_APPROVAL_TITLE, SALES_PNL_TITLE, EOD_SUMMARY_TITLE, TEAM_EOD_SUMMARY_TITLE];

/**
 * Which notifications this person still sees (28 Dec 2026), counted from when
 * the alert arrived, read or not:
 *  - New Leads: 48 hours
 *  - Activity and SLA: 1 hour, except announcements (sent to everyone), the
 *    End of Day summaries and booking approvals: 48 hours
 *  - Reminder Alerts: no limit here, except Marketing, whose only reminders
 *    are the page/campaign connection alerts: 1 day
 * A read one also goes 48 hours after it was read. This only hides rows:
 * the cleanup jobs (notificationCleanupScheduler, dataRetentionJob) remove
 * them later, and unlinkedSourceAlert / waitingLeadsReminder still need them
 * to avoid sending the same alert twice in a day.
 */
export function visibleNotificationSql(user: { role: string; department: string | null }): string {
  const isMarketing = isViewOnly(user) && user.department === "MARKETING";
  const titles = KEPT_48H_TITLES.map(t => `'${t}'`).join(", ");
  return `(read = false OR read_at > now() - interval '48 hours') AND CASE
    WHEN system <> 'CRM' THEN true
    WHEN category = 'REMINDER' THEN ${isMarketing ? "created_at > now() - interval '1 day'" : "true"}
    WHEN category = 'NEW_LEAD' OR recipient_user_id IS NULL OR title IN (${titles}) THEN created_at > now() - interval '48 hours'
    ELSE created_at > now() - interval '1 hour'
  END`;
}
