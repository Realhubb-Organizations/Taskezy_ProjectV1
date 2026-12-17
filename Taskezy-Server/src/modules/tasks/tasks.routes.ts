import { Router } from "express";
import { requireAuth } from "../../middleware/auth";
import { asyncHandler } from "../../utils/asyncHandler";
import { sendOk } from "../../utils/apiResponse";
import { query } from "../../db/pool";
import { findDirectReportIds } from "../users/users.repository";
import { AccessTokenPayload } from "../../utils/tokens";
import { isViewOnly } from "../../config/viewOnlyAccess";
import { canSeeMissedTaskCount } from "../leads/leads.handover";
import { REACHED_FOLLOWUP_OR_SITE_VISIT_SQL } from "../leads/leadStatusTransitions";
import { FEEDBACK_PENDING_LOG_PREFIX } from "../call-attempts/feedbackLock";
import { OPEN_CALL_ORDER_SQL } from "./taskDue";
import { slaStartSql } from "../../config/workingHours";

export const tasksRouter = Router();

tasksRouter.use(requireAuth);

// Same three-way split as leads.service.ts's scopeForCaller/
// followups.routes.ts's scopedAssigneeIdsForCaller — duplicated rather
// than imported, same precedent as those two (not exported from either
// module). undefined = unrestricted (Admin/Finance).
async function scopedUserIdsForCaller(caller: AccessTokenPayload): Promise<string[] | undefined> {
  if (caller.role !== "AGENT" || isViewOnly(caller)) return undefined;
  if (caller.roleType === "MEMBER") return [caller.sub];
  if (caller.roleType === "MANAGER") {
    const reportIds = await findDirectReportIds(caller.sub);
    return [caller.sub, ...reportIds];
  }
  return undefined;
}

// The only status that is a task without a scheduled call: a New Lead still
// waiting for its first call. Every other task is a scheduled (or
// rescheduled) call — a lead with no scheduled activity is never a task.
// A Revived Lead (migration 054) waits for a fresh first call exactly like a
// New Lead; its revival resets assigned_at, so the same due time applies.
const ACTIONABLE_LEAD_CODES = ["NEW_LEAD", "REVIVED"];

// A lead's scheduled call is a task only while its current status can have
// a call scheduled (frontend leadScheduler.ts SCHEDULER_REQUIRED_STATUSES +
// SCHEDULER_OPTIONAL_STATUSES + CALL_SCHEDULE_STATUSES, plus a New Lead).
// Not Interested, Dead Lead, Broker, Cancelled, Booked… are never a task,
// even if an old call is still open on them.
const SCHEDULED_TASK_STATUS_CODES = [
  "NEW_LEAD", "REVIVED", "RNR", "CALL_BACK", "FOLLOWUP", "EOI", "SITE_VISIT_SCHEDULED", "LOW_BUDGET", "OTHER_REQUIREMENT",
  "SITE_VISIT_DONE", "DIFFERENT_LOCATION"
];

interface OpenFollowupRow {
  id: string;
  lead_id: string | null;
  scheduled_at: string;
  status: "MISSED" | "UPCOMING" | "COMPLETED";
  lead_name: string;
  call_phone: string | null;
  call_type: string;
  assigned_to_name: string;
  lead_full_name: string | null;
  lead_phone: string | null;
  lead_email: string | null;
  lead_status_label: string | null;
  latest_log_message: string | null;
  latest_log_at: string | null;
  is_data_calling: boolean | null;
  call_status: string | null;
  call_sub_status: string | null;
  missed_task_count: number | null;
  reached_stage: boolean | null;
}

interface ActionableLeadRow {
  id: string;
  name: string;
  phone: string;
  email: string | null;
  status_code: string;
  status_label: string;
  assigned_at: string | null;
  created_at: string;
  /** When its first call is due: assigned (or created), or the next 9:00 AM outside working hours. */
  first_call_due_at: string;
  assigned_to_name: string;
  latest_log_message: string | null;
  latest_log_at: string | null;
  is_data_calling: boolean | null;
  call_status: string | null;
  call_sub_status: string | null;
  missed_task_count: number | null;
  reached_stage: boolean | null;
}

export interface PendingTaskRow {
  id: string;
  leadId?: string;
  dueAt: string | null;
  // True only for a follow-up call the scheduler has already flipped to
  // MISSED — the frontend's bucketing must honor this regardless of what
  // bucketFor(dueAt, now) would otherwise compute, same as
  // buildSalesPendingTasks did before this moved server-side.
  forceMissed: boolean;
  name: string;
  phone: string;
  email: string;
  status: string;
  feedback: string;
  taskType: string;
  assignedTo: string;
  /** How many times this lead's scheduled calls were missed — Admins/Managers only (canSeeMissedTaskCount). */
  missedCount?: number;
  /** The lead is a Data Calling lead (source "Bulk Upload") — lets the per-member task page split Leads / Data Calling. */
  isDataCalling: boolean;
  /** Data Calling leads: their own call status (Connected / Call Back / RNR / Not Reachable) and its sub-status. */
  callStatus?: string | null;
  callSubStatus?: string | null;
  /** The lead reached Followup / Site Visit — RNR, Dead Lead and Call Back are off. */
  reachedStage: boolean;
}

/**
 * Backend counterpart to frontend/src/lib/salesPendingTasks.ts's
 * buildSalesPendingTasks — same two-source merge (open follow-ups, plus
 * actionable-status leads with no open follow-up), ported here nearly
 * verbatim rather than re-derived, so it can't silently drift from the
 * already-proven client logic. The one piece deliberately left client-side
 * is bucketing (missed/pending/upcoming): that's recomputed live every 30s
 * against the current time so the UI reflects an SLA transition instantly,
 * and redoing that server-side would mean a 30s poll loop for no benefit —
 * dueAt (and forceMissed, for an already-scheduler-flagged MISSED call) is
 * everything the client needs to keep doing that itself.
 */
tasksRouter.get(
  "/pending",
  asyncHandler(async (req, res) => {
    const scopedUserIds = await scopedUserIdsForCaller(req.user!);

    const followupParams: unknown[] = [SCHEDULED_TASK_STATUS_CODES];
    let followupScopeClause = "";
    if (scopedUserIds) {
      followupParams.push(scopedUserIds);
      followupScopeClause = `AND fc.assigned_to_id = ANY($${followupParams.length}::uuid[])`;
    }
    const { rows: followupRows } = await query<OpenFollowupRow>(
      `SELECT fc.id, fc.lead_id, fc.scheduled_at, fc.status, fc.lead_name, fc.phone AS call_phone, fc.call_type,
              u.first_name || COALESCE(' ' || u.last_name, '') AS assigned_to_name,
              l.name AS lead_full_name, l.phone AS lead_phone, l.email AS lead_email, ls.label AS lead_status_label,
              ll.message AS latest_log_message, ll.created_at AS latest_log_at,
              l.source = 'Bulk Upload' AS is_data_calling, l.call_status, l.call_sub_status, l.missed_task_count,
              ${REACHED_FOLLOWUP_OR_SITE_VISIT_SQL("l")} AS reached_stage
       FROM followup_calls fc
       JOIN users u ON u.id = fc.assigned_to_id
       LEFT JOIN leads l ON l.id = fc.lead_id
       LEFT JOIN lead_statuses ls ON ls.code = l.status_code
       LEFT JOIN LATERAL (
         SELECT message, created_at FROM lead_logs WHERE lead_id = fc.lead_id AND message NOT LIKE '${FEEDBACK_PENDING_LOG_PREFIX}%' ORDER BY created_at DESC LIMIT 1
       ) ll ON fc.lead_id IS NOT NULL
       WHERE fc.status != 'COMPLETED'
         -- An inactive user's calls are no one's task; they come back if the user is reactivated.
         AND u.status = 'ACTIVE'
         AND (l.id IS NULL OR l.status_code = ANY($1::text[]))
         -- Connected + Unqualified Data Calling leads are out of the follow-up workflow.
         AND NOT (l.call_status IS NOT DISTINCT FROM 'Connected' AND l.call_sub_status IS NOT DISTINCT FROM 'Unqualified')
         -- One task per lead: the same open call the Leads page's Next Call
         -- Date shows (taskDue.ts) — an older duplicate call adds no second task.
         AND (fc.lead_id IS NULL OR fc.id = (
           SELECT f.id FROM followup_calls f
           WHERE f.lead_id = fc.lead_id AND f.status <> 'COMPLETED'
           ORDER BY ${OPEN_CALL_ORDER_SQL("f")}
           LIMIT 1
         ))
         ${followupScopeClause}`,
      followupParams
    );

    const leadParams: unknown[] = [ACTIONABLE_LEAD_CODES];
    let leadScopeClause = "";
    if (scopedUserIds) {
      leadParams.push(scopedUserIds);
      leadScopeClause = `AND l.assigned_agent_id = ANY($${leadParams.length}::uuid[])`;
    }
    const { rows: leadRows } = await query<ActionableLeadRow>(
      `SELECT l.id, l.name, l.phone, l.email, l.status_code, ls.label AS status_label,
              l.assigned_at, l.created_at, ${slaStartSql("COALESCE(l.assigned_at, l.created_at)")} AS first_call_due_at,
              u.first_name || COALESCE(' ' || u.last_name, '') AS assigned_to_name,
              ll.message AS latest_log_message, ll.created_at AS latest_log_at,
              l.source = 'Bulk Upload' AS is_data_calling, l.call_status, l.call_sub_status, l.missed_task_count,
              ${REACHED_FOLLOWUP_OR_SITE_VISIT_SQL("l")} AS reached_stage
       FROM leads l
       JOIN lead_statuses ls ON ls.code = l.status_code
       JOIN users u ON u.id = l.assigned_agent_id
       LEFT JOIN LATERAL (
         -- "Call feedback pending" notes aren't the agent acting on the lead
         SELECT message, created_at FROM lead_logs WHERE lead_id = l.id AND message NOT LIKE '${FEEDBACK_PENDING_LOG_PREFIX}%' ORDER BY created_at DESC LIMIT 1
       ) ll ON true
       WHERE l.status_code = ANY($1::text[])
         AND u.status = 'ACTIVE'
         -- An uploaded Data Calling lead isn't due on its own — only once a call is booked for it (above).
         AND l.source IS DISTINCT FROM 'Bulk Upload'
         -- Connected + Unqualified Data Calling leads are out of the follow-up workflow.
         AND NOT (l.call_status IS NOT DISTINCT FROM 'Connected' AND l.call_sub_status IS NOT DISTINCT FROM 'Unqualified')
         -- The agent's latest action was a WhatsApp message: no next call is
         -- asked there, so the message itself never makes the lead due
         -- (Pending/Missed). It's a task again once it has a scheduled call
         -- or any other activity.
         AND (ll.message IS NULL OR ll.message NOT LIKE 'WhatsApp message outcome:%')
         -- A lead with an open follow-up is covered by that follow-up's own
         -- task (above), whatever its time.
         AND NOT EXISTS (
           SELECT 1 FROM followup_calls fc2
           WHERE fc2.lead_id = l.id AND fc2.status != 'COMPLETED'
         )
         ${leadScopeClause}`,
      leadParams
    );

    const tasks: PendingTaskRow[] = [];
    const showMissed = canSeeMissedTaskCount(req.user!);
    const missedCountOf = (n: number | null | undefined) => (showMissed ? Number(n ?? 0) : undefined);

    for (const r of followupRows) {
      const dueAt = r.scheduled_at;
      // Every open follow-up is a task: Upcoming before its time, then
      // Pending, then Missed — until it's rescheduled or closed (a new
      // schedule, a status change or a WhatsApp message closes it). The same
      // rule the Leads page's Next Call Date uses for "OVERDUE"
      // (frontend lib/followups.ts nextFollowupFor). Any lead activity after
      // the due time used to hide it here, so a lead could show OVERDUE there
      // yet be in neither Pending nor Missed.

      tasks.push({
        id: `fc-${r.id}`,
        leadId: r.lead_id ?? undefined,
        dueAt,
        forceMissed: r.status === "MISSED",
        name: r.lead_full_name || r.lead_name,
        phone: r.lead_phone || r.call_phone || "",
        email: r.lead_email || "",
        status: r.lead_status_label || r.call_type,
        feedback: r.latest_log_message || "No feedback yet",
        taskType: r.call_type,
        assignedTo: r.assigned_to_name || "",
        isDataCalling: r.is_data_calling === true,
        callStatus: r.call_status,
        callSubStatus: r.call_sub_status,
        missedCount: missedCountOf(r.missed_task_count),
        reachedStage: r.reached_stage === true
      });
    }

    for (const r of leadRows) {
      // Same rule as taskDue.ts TASK_DUE_AT_SQL (the Leads page's Next Call Date).
      const dueAt = ACTIONABLE_LEAD_CODES.includes(r.status_code) ? r.first_call_due_at : (r.latest_log_at || r.created_at);
      tasks.push({
        id: `lead-${r.id}`,
        leadId: r.id,
        dueAt,
        forceMissed: false,
        name: r.name,
        phone: r.phone,
        email: r.email || "",
        status: r.status_label,
        feedback: r.latest_log_message || "No feedback yet",
        taskType: r.status_label,
        assignedTo: r.assigned_to_name || "",
        isDataCalling: r.is_data_calling === true,
        callStatus: r.call_status,
        callSubStatus: r.call_sub_status,
        missedCount: missedCountOf(r.missed_task_count),
        reachedStage: r.reached_stage === true
      });
    }

    sendOk(res, tasks);
  })
);
