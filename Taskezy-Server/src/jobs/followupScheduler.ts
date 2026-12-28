import { pool } from "../db/pool";
import { logger } from "../utils/logger";
import { createNotification } from "../modules/notifications/notifications.service";
import { REMINDER_HOURS } from "../modules/notifications/notificationLifetime";
import { listActiveAdminIds } from "../modules/users/users.repository";
import { broadcastDataChanged, type DataTopic } from "../utils/dataChanged";
import { broadcastLeadsChanged } from "../modules/leads/leads.realtime";

// Follow-ups on leads: only the people who see those leads are told; any
// follow-up without a lead: everyone, as before.
function announceFollowups(rows: { lead_id: string | null; assigned_to_id?: string | null }[], topics: DataTopic[]): void {
  const leadIds = rows.map(r => r.lead_id).filter((id): id is string => !!id);
  if (leadIds.length > 0) broadcastLeadsChanged(leadIds, { alsoTell: rows.map(r => r.assigned_to_id), topics, patchLeads: false });
  if (leadIds.length < rows.length) broadcastDataChanged(...topics);
}
import { INSERT_CALL_MISS_RECORDS_SQL } from "../modules/missed-records/missedRecords.sql";
import { missedRecordsLink } from "../modules/notifications/notificationLinks";

const POLL_INTERVAL_MS = 60_000;
const VIOLATION_WINDOW_MS = 10 * 60_000; // 10 minutes, per product decision

interface DueFollowup {
  id: string;
  lead_id: string | null;
  lead_name: string;
  call_type: string;
  assigned_to_id: string;
}

/** Fires a "reminder due" notification the moment a scheduled follow-up's time arrives. */
async function notifyDueFollowups(): Promise<void> {
  // Claim-before-send: the candidate SELECT and the due_notified_at marker are
  // merged into one atomic UPDATE ... RETURNING so a row is claimed (and thus
  // invisible to any overlapping run of this same query) before we ever send a
  // notification for it. If the process crashes after this claim but before
  // createNotification below actually sends, that one reminder is silently
  // missed — a low-cost outcome we accept in exchange for making duplicate
  // sends impossible, since duplicates erode trust and teach users to ignore
  // alerts, which is worse than rarely missing one.
  const { rows } = await pool.query<DueFollowup>(
    `UPDATE followup_calls
     SET due_notified_at = now()
     WHERE status = 'UPCOMING' AND scheduled_at <= now() AND due_notified_at IS NULL
     RETURNING id, lead_id, lead_name, call_type, assigned_to_id`
  );
  if (rows.length > 0) announceFollowups(rows, ["followups", "tasks"]);

  await sendReminders(rows, "is due");
}

async function sendReminders(rows: DueFollowup[], state: string): Promise<void> {
  for (const row of rows) {
    await createNotification({
      system: "CRM",
      category: "REMINDER",
      title: "Reminder Due Now",
      message: `${row.lead_name} — ${row.call_type.replace("_", " ").toLowerCase()} reminder ${state}.`,
      recipientUserId: row.assigned_to_id,
      leadId: row.lead_id ?? undefined,
      link: "/dashboard/crm"
    });
  }
}

/**
 * The follow-up is still open (Missed in Pending Tasks) when its reminder
 * expires: sends it again, every REMINDER_HOURS until someone acts on it.
 * Moving due_notified_at claims the row, as above; the SLA alert and the
 * missed count are not repeated (violation_notified_at is already set).
 * Only reminders that expired within the last day, so old follow-ups never
 * arrive all at once (after a deploy, or if the server was down longer).
 */
export async function remindPendingFollowups(): Promise<void> {
  const { rows } = await pool.query<DueFollowup>(
    `UPDATE followup_calls fc
     SET due_notified_at = now()
     FROM users u
     WHERE u.id = fc.assigned_to_id AND u.status = 'ACTIVE' AND fc.status = 'MISSED'
       AND fc.due_notified_at <= now() - interval '${REMINDER_HOURS} hours'
       AND fc.due_notified_at > now() - interval '${REMINDER_HOURS + 24} hours'
     RETURNING fc.id, fc.lead_id, fc.lead_name, fc.call_type, fc.assigned_to_id`
  );
  await sendReminders(rows, "is still pending");
}

interface OverdueFollowup {
  id: string;
  lead_id: string | null;
  lead_name: string;
  agent_name: string;
  assigned_to_id: string;
  /** Its frozen missed_lead_records row (migration 053), saved in the same statement. */
  record_id: string;
}

/**
 * Escalates to every active admin when a follow-up has been due for more
 * than VIOLATION_WINDOW_MS with no lead status change in the meantime — see
 * leads.service.ts::updateLeadStatus, which marks a due follow-up COMPLETED
 * the moment the assigned agent actually updates the lead, which is what
 * keeps a handled follow-up out of this query.
 */
async function notifySlaViolations(): Promise<void> {
  // Claim-before-send, same reasoning as notifyDueFollowups above: the candidate
  // query (including the agent_name join) and the violation marker + MISSED
  // status transition are merged into one atomic UPDATE ... FROM ... RETURNING
  // so a row is claimed before any admin notification is sent for it. Worst case
  // on a crash mid-send is a missed one-time escalation, not a duplicate one.
  // The same statement saves each call's frozen missed record
  // (missed-records/missedRecords.sql.ts), so a claimed miss always has one.
  const { rows } = await pool.query<OverdueFollowup>(
    // VIOLATION_WINDOW_MS above must match this literal — kept as a fixed
    // SQL interval rather than a bound parameter since it's a constant, not
    // user input.
    `WITH claimed AS (
     UPDATE followup_calls fc
     SET violation_notified_at = now(), status = 'MISSED'
     FROM users u
     WHERE u.id = fc.assigned_to_id
       -- An inactive user's calls aren't marked missed or escalated.
       AND u.status = 'ACTIVE'
       AND fc.status = 'UPCOMING'
       AND fc.due_notified_at IS NOT NULL
       AND fc.due_notified_at <= now() - interval '10 minutes'
       AND fc.violation_notified_at IS NULL
     RETURNING fc.id, fc.lead_id, fc.lead_name, fc.phone, fc.scheduled_at, fc.call_type, fc.assigned_to_id,
               u.first_name || COALESCE(' ' || u.last_name, '') AS agent_name, u.manager_id
     ), rec AS (${INSERT_CALL_MISS_RECORDS_SQL})
     SELECT c.id, c.lead_id, c.lead_name, c.agent_name, c.assigned_to_id, rec.id AS record_id FROM claimed c JOIN rec ON rec.followup_call_id = c.id`
  );
  if (rows.length === 0) return;
  announceFollowups(rows, ["followups", "tasks", "leads"]);

  // Permanent per-lead counter (migration 047) — survives this follow-up
  // row later being superseded/completed, unlike reading status='MISSED'
  // live. Manager/Admin-only field, shown nowhere to the agent themselves.
  const missedLeadIds = Array.from(new Set(rows.map(r => r.lead_id).filter((id): id is string => !!id)));
  if (missedLeadIds.length > 0) {
    await pool.query(`UPDATE leads SET missed_task_count = missed_task_count + 1 WHERE id = ANY($1::uuid[])`, [missedLeadIds]);
  }

  const adminIds = await listActiveAdminIds();
  if (adminIds.length === 0) return;

  // One alert per missed call, on purpose — do NOT group these. The bell
  // cuts a message after two lines, so a combined "3 Follow-up SLA
  // Violations" alert hides the names, and each alert must open its own lead.
  for (const row of rows) {
    for (const adminId of adminIds) {
      await createNotification({
        system: "CRM",
        category: "GENERAL",
        title: "Follow-up SLA Violation",
        message: `${row.agent_name} has not followed up on "${row.lead_name}" within 10 minutes of the reminder.`,
        recipientUserId: adminId,
        leadId: row.lead_id ?? undefined,
        // A click opens the frozen record — the lead as it was when the call was missed.
        link: missedRecordsLink("Follow-up SLA Violation", { recordIds: [row.record_id] })
      });
    }
  }
}

/**
 * Single-process, in-memory poller — matches the same tradeoff already
 * accepted for the SSE hub (utils/sseHub.ts): fine as long as the API runs
 * as one container. The candidate queries in notifyDueFollowups and
 * notifySlaViolations above are each a single atomic `UPDATE ... RETURNING`
 * (claim-then-read), so Postgres row-locks the claim itself — this is safe
 * even if this job ever runs as more than one process against the same
 * database, not just within one. The in-flight guard below closes the
 * separate, currently-exploitable gap: a single process whose cycle runs
 * long enough that the next `setInterval` tick would start overlapping it.
 */
export function startFollowupScheduler(): void {
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      await notifyDueFollowups().catch((err) => logger.error({ err }, "Follow-up due-notification poll failed"));
      await notifySlaViolations().catch((err) => logger.error({ err }, "Follow-up SLA-violation poll failed"));
      await remindPendingFollowups().catch((err) => logger.error({ err }, "Pending follow-up reminder poll failed"));
    } finally {
      running = false;
    }
  };
  setInterval(tick, POLL_INTERVAL_MS).unref();
  logger.info(`Follow-up SLA scheduler started (poll every ${POLL_INTERVAL_MS / 1000}s, violation window ${VIOLATION_WINDOW_MS / 60_000}min)`);
}
