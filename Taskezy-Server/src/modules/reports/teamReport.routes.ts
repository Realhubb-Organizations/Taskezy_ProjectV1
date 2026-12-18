import { Router } from "express";
import { z } from "zod";
import { requireAuth, requireRole } from "../../middleware/auth";
import { validate } from "../../middleware/validate";
import { asyncHandler } from "../../utils/asyncHandler";
import { sendOk, sendPaginated } from "../../utils/apiResponse";
import { query } from "../../db/pool";
import { BUSINESS_TIMEZONE } from "../../utils/businessDate";
import { AccessTokenPayload } from "../../utils/tokens";
import { isViewOnly } from "../../config/viewOnlyAccess";
import { findDirectReportIds } from "../users/users.repository";
import { requireCampaignAccessForCampaignFilter } from "./campaignAccess";
import { LEAD_SOURCE_BUCKET_SQL } from "../leads/leads.repository";
import { ON_LEADS_PAGE_SQL } from "../leads/qualifiedLeads";
import { canSeeMissedTaskCount } from "../leads/leads.handover";
import { scopeForCaller as leadScopeForCaller } from "../leads/leads.service";
import { MISSED_BY_JOIN_SQL } from "./siteVisitSql";
import { CALL_NOT_QUALIFIED_SQL, QUALIFIED_LEAD_SQL } from "../leads/qualifiedLeads";
import { FOLLOWUP_EVER_MISSED_SQL, IS_SITE_VISIT_FOLLOWUP_SQL, SITE_VISIT_DONE_LOG } from "./siteVisitSql";

// Reports → Team Reports (frontend TeamReports.tsx): KPI cards, the
// Salesperson Leads Report (one row per salesperson), the Salesperson Site
// Visit Report (one row per lead with a site visit) and the Salesperson
// Missed Task / Data Calling Reports (paged lists).
//
// Dates: lead numbers are for leads created in the range (same as every
// other report); tasks and site visits are dated by when they were due.
// Scope: an Admin sees everyone, a Manager themselves + their direct
// reports, a Member only themselves — same rule as GET /leads.

export const teamReportRouter = Router();
teamReportRouter.use(requireAuth);
teamReportRouter.use(requireRole("ADMIN", "AGENT"));
// Campaign filter only for users with campaign access (campaignAccess.ts).
teamReportRouter.use(requireCampaignAccessForCampaignFilter);

// Same "qualified" statuses as Marketing Reports (ad-spend.routes.ts BUYER_CODES).
// Team Reports (Leads): Qualified follows the one rule (leads/qualifiedLeads.ts).
const CALL_BACK_CODES = ["CALL_BACK", "LOW_BUDGET"]; // Low Budget counts as a Call Back

const toArray = z.union([z.string(), z.array(z.string())])
  .optional()
  .transform(v => v === undefined ? undefined : (Array.isArray(v) ? v : [v]));
const uuidArray = z.union([z.string().uuid(), z.array(z.string().uuid())])
  .optional()
  .transform(v => v === undefined ? undefined : (Array.isArray(v) ? v : [v]));
const SOURCES = ["META", "GOOGLE", "DATA"] as const;

const teamReportQuerySchema = z.object({
  // LEADS = the Leads page's leads (not the Data Calling pool);
  // DATA_CALLING = the Data Calling page's leads (any sub-source).
  mode: z.enum(["LEADS", "DATA_CALLING"]).default("LEADS"),
  dateFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "dateFrom must be YYYY-MM-DD").optional(),
  dateTo: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "dateTo must be YYYY-MM-DD").optional(),
  campaign: toArray,
  propertyId: uuidArray,
  noProperty: z.enum(["true", "false"]).optional().transform(v => v === "true"),
  // Salespeople (Team / Salesperson filters) — always narrowed to the caller's scope.
  assignedAgentId: uuidArray,
  // Leads mode only.
  source: z.union([z.enum(SOURCES), z.array(z.enum(SOURCES))])
    .optional()
    .transform(v => v === undefined ? undefined : (Array.isArray(v) ? v : [v])),
  // Data Calling mode only: batch labels (leads.sub_source).
  subSource: toArray
});
type TeamReportQuery = z.infer<typeof teamReportQuerySchema>;

async function scopeForCaller(caller: AccessTokenPayload): Promise<string[] | null> {
  if (caller.role !== "AGENT" || isViewOnly(caller)) return null;
  if (caller.roleType === "MANAGER") return [caller.sub, ...(await findDirectReportIds(caller.sub))];
  return [caller.sub];
}

/** `column`'s business-calendar day inside the report's date range ("TRUE" when there is no range). */
function dayInRange(column: string, q: TeamReportQuery, params: unknown[]): string {
  const p = (v: unknown) => `$${params.push(v)}`;
  const c: string[] = [];
  if (q.dateFrom) c.push(`(${column} AT TIME ZONE ${p(BUSINESS_TIMEZONE)})::date >= ${p(q.dateFrom)}::date`);
  if (q.dateTo) c.push(`(${column} AT TIME ZONE ${p(BUSINESS_TIMEZONE)})::date <= ${p(q.dateTo)}::date`);
  return c.length ? `(${c.join(" AND ")})` : "TRUE";
}

/**
 * Data Calling results (Connected / Qualified / Unqualified / RNR) count on
 * the day the call status was set (leads.call_status_at, migration 059), not
 * the day the lead was uploaded; a lead from before that was recorded falls
 * back to its upload day.
 */
const CALL_RESULT_AT_SQL = "COALESCE(l.call_status_at, l.created_at)";

/**
 * WHERE conditions for leads (alias `l`), pushing their values onto
 * `params`. noDate leaves out the created-date bounds (tasks and site
 * visits use their own dates); agentColumn is the salesperson column the
 * scope and salesperson filter apply to.
 */
function leadConditions(
  q: TeamReportQuery,
  scope: string[] | null,
  params: unknown[],
  opts: { noDate?: boolean; agentColumn?: string } = {}
): string {
  const p = (v: unknown) => `$${params.push(v)}`;
  const agentColumn = opts.agentColumn ?? "l.assigned_agent_id";
  const c: string[] = [];
  if (scope) c.push(`${agentColumn} = ANY(${p(scope)}::uuid[])`);
  if (q.assignedAgentId?.length) c.push(`${agentColumn} = ANY(${p(q.assignedAgentId)}::uuid[])`);
  if (!opts.noDate) c.push(dayInRange("l.created_at", q, params));
  if (q.campaign?.length) c.push(`LOWER(COALESCE(l.campaign, l.source)) = ANY(${p(q.campaign.map(x => x.toLowerCase()))}::text[])`);
  if (q.propertyId?.length || q.noProperty) {
    c.push(`(l.property_id = ANY(${p(q.propertyId ?? [])}::uuid[])${q.noProperty ? " OR l.property_id IS NULL" : ""})`);
  }
  if (q.mode === "DATA_CALLING") {
    c.push(`l.sub_source IS NOT NULL`);
    if (q.subSource?.length) c.push(`l.sub_source = ANY(${p(q.subSource)}::text[])`);
  } else {
    // Same leads as the Leads page: Data Calling ones only once Connected + Qualified.
    c.push(ON_LEADS_PAGE_SQL("l"));
    if (q.source?.length) c.push(`${LEAD_SOURCE_BUCKET_SQL} = ANY(${p(q.source)}::text[])`);
  }
  return c.join(" AND ");
}

/** Due-date bounds on followup_calls.scheduled_at (business calendar days). */
function dueConditions(q: TeamReportQuery, params: unknown[]): string {
  const p = (v: unknown) => `$${params.push(v)}`;
  const c = ["TRUE"];
  if (q.dateFrom) c.push(`(fc.scheduled_at AT TIME ZONE ${p(BUSINESS_TIMEZONE)})::date >= ${p(q.dateFrom)}::date`);
  if (q.dateTo) c.push(`(fc.scheduled_at AT TIME ZONE ${p(BUSINESS_TIMEZONE)})::date <= ${p(q.dateTo)}::date`);
  return c.join(" AND ");
}

/**
 * A call made with the Call button (call_attempts, channel CALL) — the day
 * it was made (business calendar), alias `ca`. "Calls Made" = different
 * leads each agent called that day, counted for the agent who called.
 */
const CALL_DAY_SQL = (tz: string) => `(COALESCE(ca.started_at, ca.created_at) AT TIME ZONE ${tz})::date`;

/** Date bounds on the call's own day (not the lead's created date). */
function callDayConditions(q: TeamReportQuery, params: unknown[]): string {
  const p = (v: unknown) => `$${params.push(v)}`;
  const c = [`ca.channel = 'CALL'`];
  if (q.dateFrom) c.push(`${CALL_DAY_SQL(p(BUSINESS_TIMEZONE))} >= ${p(q.dateFrom)}::date`);
  if (q.dateTo) c.push(`${CALL_DAY_SQL(p(BUSINESS_TIMEZONE))} <= ${p(q.dateTo)}::date`);
  return c.join(" AND ");
}

const userName = (alias: string) => `NULLIF(TRIM(${alias}.first_name || COALESCE(' ' || ${alias}.last_name, '')), '')`;

teamReportRouter.get(
  "/team",
  validate({ query: teamReportQuerySchema }),
  asyncHandler(async (req, res) => {
    const q = req.query as unknown as TeamReportQuery;
    const scope = await scopeForCaller(req.user!);
    const dataCalling = q.mode === "DATA_CALLING";
    // Data Calling counts calls the way the Data Calling page does: Qualified /
    // Not Qualified = a Connected call's sub-status, RNR = the RNR call result.
    const qualifiedSql = dataCalling ? `(l.call_status = 'Connected' AND l.call_sub_status = 'Qualified')` : QUALIFIED_LEAD_SQL("l");
    const rnrSql = dataCalling ? `l.call_status = 'RNR'` : `l.status_code = 'RNR'`;
    // Data Calling: every called lead that isn't Connected + Qualified
    // (Connected-Unqualified, Call Back, RNR, Not Reachable);
    // leads not called yet aren't counted. Leads mode keeps its old rule.
    const notQualifiedSql = dataCalling ? CALL_NOT_QUALIFIED_SQL("l") : `(l.call_status = 'Connected' AND l.call_sub_status = 'Unqualified')`;

    // Leads mode: everything counts on the lead's created day, as before.
    // Data Calling: lead totals stay on the upload day; call results count on
    // the day the call status was set (CALL_RESULT_AT_SQL).
    const leadParams: unknown[] = [];
    const uploaded = dataCalling ? dayInRange("l.created_at", q, leadParams) : "TRUE";
    const resultSet = dataCalling ? dayInRange(CALL_RESULT_AT_SQL, q, leadParams) : "TRUE";
    const leadWhere = dataCalling
      ? `${leadConditions(q, scope, leadParams, { noDate: true })} AND (${uploaded} OR ${resultSet})`
      : leadConditions(q, scope, leadParams);

    const taskParams: unknown[] = [];
    const taskWhere = `${FOLLOWUP_EVER_MISSED_SQL} AND ${dueConditions(q, taskParams)} AND ${leadConditions(q, scope, taskParams, { noDate: true, agentColumn: "r.agent_id" })}`;

    // Site visits: leads with a visit due in the range, then every visit
    // those leads ever had (for the first date, reschedules and misses).
    const svParams: unknown[] = [];
    const svPickWhere = `${IS_SITE_VISIT_FOLLOWUP_SQL} AND ${dueConditions(q, svParams)} AND ${leadConditions(q, scope, svParams, { noDate: true })}`;
    const doneLogParam = `$${svParams.push(SITE_VISIT_DONE_LOG)}`;
    // A visit inside the date range (the lead may also have visits outside it).
    const svInRange = dueConditions(q, svParams);

    const subSourceParams: unknown[] = [];
    const subSourceScope = scope ? `AND l.assigned_agent_id = ANY($${subSourceParams.push(scope)}::uuid[])` : "";

    // Calls Made (Data Calling): from the Call button, against who called —
    // reshuffling a lead or changing its status never adds to it.
    const callParams: unknown[] = [];
    const callWhere = `${callDayConditions(q, callParams)} AND ${leadConditions(q, scope, callParams, { noDate: true, agentColumn: "ca.caller_user_id" })}`;
    const callTz = `$${callParams.push(BUSINESS_TIMEZONE)}`;

    const [byAgentResult, missedResult, svResult, subSourceResult, callsResult] = await Promise.all([
      query<Record<string, string | null>>(
        `SELECT l.assigned_agent_id AS agent_id, ${userName("u")} AS agent_name,
                count(*) FILTER (WHERE ${uploaded}) AS total,
                count(*) FILTER (WHERE l.assigned_agent_id IS NOT NULL AND ${uploaded}) AS assigned,
                count(*) FILTER (WHERE ${qualifiedSql} AND ${resultSet}) AS qualified,
                count(*) FILTER (WHERE ${notQualifiedSql} AND ${resultSet}) AS not_qualified,
                count(*) FILTER (WHERE l.call_status IS NOT NULL AND ${resultSet}) AS calls_made,
                count(*) FILTER (WHERE l.call_status = 'Connected' AND ${resultSet}) AS connected,
                count(*) FILTER (WHERE l.status_code IN ('SITE_VISIT_SCHEDULED', 'SITE_VISIT_DONE') AND ${uploaded}) AS site_visits,
                count(*) FILTER (WHERE ${rnrSql} AND ${resultSet}) AS rnr,
                count(*) FILTER (WHERE l.status_code = 'FOLLOWUP' AND ${uploaded}) AS follow_ups,
                count(*) FILTER (WHERE l.status_code = ANY('{${CALL_BACK_CODES.join(",")}}'::text[]) AND ${uploaded}) AS call_backs
         FROM leads l
         LEFT JOIN users u ON u.id = l.assigned_agent_id
         WHERE ${leadWhere}
         GROUP BY l.assigned_agent_id, u.first_name, u.last_name`,
        leadParams
      ),
      // Missed Tasks = follow-up tasks (any type) that went missed, counted
      // against the agent the task belonged to when it was missed — never
      // whoever has the lead now. A removed agent (no user row) keeps their
      // misses under their saved name.
      query<{ agent_id: string | null; agent_name: string | null; missed: string }>(
        `SELECT r.agent_id, COALESCE(max(${userName("u")}), max(r.agent_name)) AS agent_name, count(*) AS missed
         FROM followup_calls fc
         ${MISSED_BY_JOIN_SQL}
         JOIN leads l ON l.id = fc.lead_id
         LEFT JOIN users u ON u.id = r.agent_id
         WHERE ${taskWhere}
         GROUP BY r.agent_id, CASE WHEN r.agent_id IS NULL THEN r.agent_name END`,
        taskParams
      ),
      query<{
        lead_id: string; name: string; phone: string; status_code: string; agent_id: string | null; agent_name: string | null;
        property_name: string | null; missed_task_count: number; sv_count: string; missed_count: string; range_missed: string; range_upcoming: string; first_at: string;
        last_at: string; reason: string | null; done_at: string | null; all_missed: string; next_call_at: string | null;
      }>(
        `WITH picked AS (
           SELECT DISTINCT fc.lead_id
           FROM followup_calls fc
           JOIN leads l ON l.id = fc.lead_id
           WHERE ${svPickWhere}
         ),
         ev AS (
           SELECT fc.lead_id, fc.scheduled_at, fc.created_at, fc.reschedule_reason, ${FOLLOWUP_EVER_MISSED_SQL} AS missed,
                  fc.status, (${svInRange}) AS in_range
           FROM followup_calls fc
           JOIN picked p ON p.lead_id = fc.lead_id
           WHERE ${IS_SITE_VISIT_FOLLOWUP_SQL}
         ),
         per_lead AS (
           SELECT lead_id,
                  count(*) AS sv_count,
                  count(*) FILTER (WHERE missed) AS missed_count,
                  count(*) FILTER (WHERE missed AND in_range) AS range_missed,
                  count(*) FILTER (WHERE status = 'UPCOMING' AND in_range) AS range_upcoming,
                  (array_agg(scheduled_at ORDER BY created_at))[1] AS first_at,
                  (array_agg(scheduled_at ORDER BY created_at DESC))[1] AS last_at,
                  (array_agg(reschedule_reason ORDER BY created_at DESC) FILTER (WHERE reschedule_reason IS NOT NULL))[1] AS reason
           FROM ev
           GROUP BY lead_id
         )
         SELECT pl.lead_id, l.name, l.phone, l.status_code, l.assigned_agent_id AS agent_id, ${userName("u")} AS agent_name,
                pr.name AS property_name, l.missed_task_count, pl.sv_count, pl.missed_count, pl.range_missed, pl.range_upcoming, pl.first_at, pl.last_at, pl.reason,
                (SELECT max(ll.created_at) FROM lead_logs ll WHERE ll.lead_id = l.id AND ll.message = ${doneLogParam}) AS done_at,
                -- every missed task for the lead, calls included
                (SELECT count(*) FROM followup_calls fc WHERE fc.lead_id = l.id AND ${FOLLOWUP_EVER_MISSED_SQL}) AS all_missed,
                (SELECT min(fc.scheduled_at) FROM followup_calls fc WHERE fc.lead_id = l.id AND fc.status = 'UPCOMING') AS next_call_at
         FROM per_lead pl
         JOIN leads l ON l.id = pl.lead_id
         LEFT JOIN users u ON u.id = l.assigned_agent_id
         LEFT JOIN properties pr ON pr.id = l.property_id
         ORDER BY pl.last_at DESC`,
        svParams
      ),
      dataCalling
        ? query<{ sub_source: string }>(
          `SELECT DISTINCT l.sub_source FROM leads l WHERE l.sub_source IS NOT NULL ${subSourceScope} ORDER BY l.sub_source`,
          subSourceParams
        )
        : Promise.resolve({ rows: [] as { sub_source: string }[] }),
      dataCalling
        ? query<{ agent_id: string; agent_name: string | null; calls: string }>(
          `SELECT ca.caller_user_id AS agent_id, max(${userName("u")}) AS agent_name,
                  count(DISTINCT (ca.lead_id, ${CALL_DAY_SQL(callTz)})) AS calls
           FROM call_attempts ca
           JOIN leads l ON l.id = ca.lead_id
           LEFT JOIN users u ON u.id = ca.caller_user_id
           WHERE ${callWhere}
           GROUP BY ca.caller_user_id`,
          callParams
        )
        : Promise.resolve({ rows: [] as { agent_id: string; agent_name: string | null; calls: string }[] })
    ]);

    // One row per salesperson with leads or missed tasks in the filters;
    // the cards are the totals (unassigned leads count there, with no row).
    const zero = () => ({
      totalLeads: 0, assigned: 0, qualified: 0, notQualified: 0, callsMade: 0, connected: 0,
      siteVisits: 0, rnr: 0, followUps: 0, callBacks: 0, missedTasks: 0
    });
    type Counts = ReturnType<typeof zero>;
    const rows = new Map<string, Counts & { agentId: string; name: string }>();
    const rowFor = (id: string, name: string | null) => {
      let r = rows.get(id);
      if (!r) {
        r = { agentId: id, name: name ?? "Unknown", ...zero() };
        rows.set(id, r);
      }
      return r;
    };
    const kpis = zero();
    byAgentResult.rows.forEach(a => {
      const counts: Omit<Counts, "missedTasks"> = {
        totalLeads: Number(a.total), assigned: Number(a.assigned), qualified: Number(a.qualified), notQualified: Number(a.not_qualified),
        callsMade: Number(a.calls_made), connected: Number(a.connected), siteVisits: Number(a.site_visits),
        rnr: Number(a.rnr), followUps: Number(a.follow_ups), callBacks: Number(a.call_backs)
      };
      (Object.keys(counts) as (keyof typeof counts)[]).forEach(k => { kpis[k] += counts[k]; });
      if (a.agent_id) Object.assign(rowFor(a.agent_id, a.agent_name), counts);
    });
    if (dataCalling) {
      // Replaces the lead-based count above (leads now owned with a call status).
      kpis.callsMade = 0;
      rows.forEach(r => { r.callsMade = 0; });
      callsResult.rows.forEach(c => {
        kpis.callsMade += Number(c.calls);
        rowFor(c.agent_id, c.agent_name).callsMade = Number(c.calls);
      });
    }
    missedResult.rows.forEach(m => {
      kpis.missedTasks += Number(m.missed);
      // A removed agent has no id left — keyed by name ("removed:<name>"; the
      // page shows their count without a drill-down link).
      rowFor(m.agent_id ?? `removed:${m.agent_name ?? ""}`, m.agent_name).missedTasks = Number(m.missed);
    });

    const showMissedCount = canSeeMissedTaskCount(req.user!);
    const siteVisitLeads = svResult.rows.map(r => {
      const svCount = Number(r.sv_count);
      return {
        leadId: r.lead_id,
        name: r.name,
        phone: r.phone,
        status: r.status_code,
        salespersonId: r.agent_id,
        salesperson: r.agent_name,
        propertyName: r.property_name,
        missedTaskCount: showMissedCount ? r.missed_task_count : undefined,
        // First date the visit was booked for; the latest new date if it moved.
        scheduledAt: r.first_at,
        rescheduledAt: svCount > 1 ? r.last_at : null,
        rescheduleReason: svCount > 1 ? r.reason : null,
        rescheduleCount: svCount - 1,
        siteVisitCount: svCount,
        missedCount: Number(r.missed_count),
        // Visits inside the date range only: missed / still upcoming
        // (Marketing's "Lead SV Missed" / "SV Scheduled").
        rangeMissedCount: Number(r.range_missed),
        rangeUpcomingCount: Number(r.range_upcoming),
        allMissedCount: Number(r.all_missed),
        nextCallAt: r.next_call_at,
        doneAt: r.done_at,
        // Done also covers leads that went straight to Booked, or were marked
        // done before this was tracked (no date for those).
        done: !!r.done_at || r.status_code === "SITE_VISIT_DONE" || r.status_code === "BOOKED"
      };
    });

    sendOk(res, {
      kpis,
      salespeople: Array.from(rows.values()).sort((a, b) => b.totalLeads - a.totalLeads || a.name.localeCompare(b.name)),
      siteVisits: {
        kpis: {
          qualified: kpis.qualified,
          leads: siteVisitLeads.length,
          scheduled: siteVisitLeads.reduce((n, r) => n + r.siteVisitCount, 0),
          done: siteVisitLeads.filter(r => r.done).length,
          missedLeads: siteVisitLeads.filter(r => r.missedCount > 0).length,
          missedTasks: siteVisitLeads.reduce((n, r) => n + r.missedCount, 0),
          // Reschedules per lead, averaged over the leads in the table.
          avgReschedules: siteVisitLeads.length > 0 ? siteVisitLeads.reduce((n, r) => n + r.rescheduleCount, 0) / siteVisitLeads.length : 0
        },
        leads: siteVisitLeads
      },
      subSources: subSourceResult.rows.map(r => r.sub_source)
    });
  })
);

const pageSchema = {
  page: z.coerce.number().int().positive().default(1),
  pageSize: z.coerce.number().int().positive().max(500).default(10)
};
type Paged = TeamReportQuery & { page: number; pageSize: number };

// Salesperson Missed Task Report's Missed Followups tab (and the Missed
// Tasks card's list) — the same tasks the card counts, a page at a time,
// optionally narrowed by lead name and the lead's current status.
teamReportRouter.get(
  "/team/missed-tasks",
  validate({
    query: teamReportQuerySchema.extend({
      ...pageSchema,
      search: z.string().trim().max(200).optional(),
      leadStatus: toArray
    })
  }),
  asyncHandler(async (req, res) => {
    const q = req.query as unknown as Paged & { search?: string; leadStatus?: string[] };
    const scope = await scopeForCaller(req.user!);
    const params: unknown[] = [];
    let where = `${FOLLOWUP_EVER_MISSED_SQL} AND ${dueConditions(q, params)} AND ${leadConditions(q, scope, params, { noDate: true, agentColumn: "r.agent_id" })}`;
    if (q.search) where += ` AND l.name ILIKE $${params.push(`%${q.search}%`)}`;
    if (q.leadStatus?.length) where += ` AND l.status_code = ANY($${params.push(q.leadStatus)}::text[])`;
    const countResult = await query<{ count: string }>(
      `SELECT count(*) FROM followup_calls fc ${MISSED_BY_JOIN_SQL} JOIN leads l ON l.id = fc.lead_id WHERE ${where}`,
      params
    );
    const totalCount = Number(countResult.rows[0]?.count ?? 0);
    const pageParams = [...params, q.pageSize, (q.page - 1) * q.pageSize];
    const { rows } = await query<Record<string, unknown>>(
      `SELECT fc.id, fc.lead_id, l.name AS lead_name, l.phone, l.email, l.notes, l.assigned_agent_id, pr.name AS property_name,
              ${userName("la")} AS lead_agent_name, fc.scheduled_at, fc.status, l.status_code AS lead_status,
              CASE WHEN ${IS_SITE_VISIT_FOLLOWUP_SQL} THEN 'SITE_VISIT' ELSE fc.call_type END AS call_type,
              COALESCE(${userName("u")}, r.agent_name) AS assigned_to_name, l.missed_task_count,
              (SELECT min(nx.scheduled_at) FROM followup_calls nx WHERE nx.lead_id = l.id AND nx.status = 'UPCOMING') AS next_call_at
       FROM followup_calls fc
       ${MISSED_BY_JOIN_SQL}
       JOIN leads l ON l.id = fc.lead_id
       LEFT JOIN users u ON u.id = r.agent_id
       LEFT JOIN users la ON la.id = l.assigned_agent_id
       LEFT JOIN properties pr ON pr.id = l.property_id
       WHERE ${where}
       ORDER BY fc.scheduled_at DESC, fc.id
       LIMIT $${pageParams.length - 1} OFFSET $${pageParams.length}`,
      pageParams
    );
    if (!canSeeMissedTaskCount(req.user!)) rows.forEach(r => { delete r.missed_task_count; });
    sendPaginated(res, rows, { page: q.page, pageSize: q.pageSize, totalCount, totalPages: Math.max(1, Math.ceil(totalCount / q.pageSize)) });
  })
);

// Data Calling page's Calls Made: every (lead, agent who called, day) from
// the Call button, for Data Calling leads — one compact [leadId, agentId,
// "YYYY-MM-DD"] row each, scoped to who the caller may see. The page counts
// different leads called per day from these (reshuffles never add any).
teamReportRouter.get(
  "/data-calling/call-days",
  asyncHandler(async (req, res) => {
    const scope = await scopeForCaller(req.user!);
    const params: unknown[] = [BUSINESS_TIMEZONE];
    const scopeSql = scope ? `AND ca.caller_user_id = ANY($${params.push(scope)}::uuid[])` : "";
    // Deleted Data Calling leads' call days too (saved at delete, migration
    // 066), so deleting leads never changes the Data Calling analytics.
    const archivedScopeSql = scope ? `AND (d->>0)::uuid = ANY($${params.push(scope)}::uuid[])` : "";
    const { rows } = await query<{ lead_id: string; caller_user_id: string; day: string }>(
      `SELECT DISTINCT ca.lead_id::text AS lead_id, ca.caller_user_id::text AS caller_user_id, ${CALL_DAY_SQL("$1")}::text AS day
       FROM call_attempts ca
       JOIN leads l ON l.id = ca.lead_id
       WHERE ca.channel = 'CALL' AND l.sub_source IS NOT NULL ${scopeSql}
       UNION
       SELECT a.lead_id::text, d->>0, d->>1
       FROM lead_deletion_archive a, jsonb_array_elements(a.call_days_snapshot) d
       WHERE a.restored_at IS NULL AND a.lead_snapshot->>'sub_source' IS NOT NULL ${archivedScopeSql}`,
      params
    );
    sendOk(res, rows.map(r => [r.lead_id, r.caller_user_id, r.day]));
  })
);

// Data Calling page's 8 cards, counted here instead of in the browser from
// every lead. Same rules as the page (data-calling/page.tsx summaryMetrics):
// - the page's leads: a sub-source, not removed from Data Calling, and
//   the caller's own lead scope (the Leads list's scopeForCaller);
// - Total Leads Assigned by upload day; the call results by the day the result
//   was set (COALESCE(call_status_at, created_at), lib/dataCallingResults.ts);
// - call results read like normalizeCallResult (lib/callSubStatus.ts): old
//   "Called" = RNR, old "Wrong Number" = Not Reachable, anything else = not called;
// - Calls Made: different leads called per day among those leads, by the
//   callers call-days shows this person (scopeForCaller above), on the call's day.
const DC_CALLED_STATUSES = ["Connected", "Call Back", "RNR", "Not Reachable", "Called", "Wrong Number"];
const dataCallingSummaryQuerySchema = z.object({
  dateFrom: teamReportQuerySchema.shape.dateFrom,
  dateTo: teamReportQuerySchema.shape.dateTo
});
teamReportRouter.get(
  "/data-calling/summary",
  validate({ query: dataCallingSummaryQuerySchema }),
  asyncHandler(async (req, res) => {
    const q = req.query as unknown as { dateFrom?: string; dateTo?: string };
    const [leadScope, callerScope] = await Promise.all([leadScopeForCaller(req.user!), scopeForCaller(req.user!)]);
    const params: unknown[] = [BUSINESS_TIMEZONE];
    const p = (v: unknown) => `$${params.push(v)}`;
    const inRange = (day: string) => {
      const c: string[] = [];
      if (q.dateFrom) c.push(`${day} >= ${p(q.dateFrom)}::date`);
      if (q.dateTo) c.push(`${day} <= ${p(q.dateTo)}::date`);
      return c.length ? c.join(" AND ") : "TRUE";
    };
    const leadScopeSql = leadScope ? `AND l.assigned_agent_id = ANY(${p(leadScope)}::uuid[])` : "";
    const callerScopeSql = callerScope ? `AND ca.caller_user_id = ANY(${p(callerScope)}::uuid[])` : "";
    const called = p(DC_CALLED_STATUSES);
    const { rows } = await query<Record<string, string>>(
      `WITH dc AS (
         SELECT l.id, l.call_status AS s, l.call_sub_status AS sub,
                (l.created_at AT TIME ZONE $1)::date AS upload_day,
                (COALESCE(l.call_status_at, l.created_at) AT TIME ZONE $1)::date AS result_day,
                -- the list's assigned_agent_name is not empty
                (u.first_name || COALESCE(' ' || u.last_name, '')) <> '' AS has_agent
         FROM leads l
         JOIN users u ON u.id = l.assigned_agent_id
         JOIN lead_statuses ls ON ls.code = l.status_code
         WHERE l.sub_source IS NOT NULL AND l.sub_source <> '' AND l.removed_from_data_calling_at IS NULL ${leadScopeSql}
       ),
       calls AS (
         SELECT DISTINCT ca.lead_id, ${CALL_DAY_SQL("$1")} AS day
         FROM call_attempts ca JOIN dc ON dc.id = ca.lead_id
         WHERE ca.channel = 'CALL' ${callerScopeSql}
       )
       SELECT
         (SELECT count(*) FROM dc WHERE has_agent AND ${inRange("upload_day")}) AS total_assigned,
         (SELECT count(*) FROM calls WHERE ${inRange("day")}) AS calls_made,
         count(*) FILTER (WHERE s = 'Connected' AND sub = 'Qualified') AS qualified,
         count(*) FILTER (WHERE s = 'Call Back') AS call_back,
         count(*) FILTER (WHERE s IN ('RNR', 'Called')) AS rnr,
         count(*) FILTER (WHERE s IN ('Not Reachable', 'Wrong Number')) AS not_reachable,
         count(*) FILTER (WHERE s = 'Connected' AND sub = 'Unqualified') AS unqualified,
         count(*) FILTER (WHERE s = ANY(${called}::text[]) AND NOT (s = 'Connected' AND sub IS NOT DISTINCT FROM 'Qualified')) AS not_qualified
       FROM dc WHERE ${inRange("result_day")}`,
      params
    );
    const r = rows[0];
    sendOk(res, {
      totalAssigned: Number(r.total_assigned),
      callsMade: Number(r.calls_made),
      qualifiedLeads: Number(r.qualified),
      callBack: Number(r.call_back),
      rnr: Number(r.rnr),
      notReachable: Number(r.not_reachable),
      unqualified: Number(r.unqualified),
      notQualified: Number(r.not_qualified)
    });
  })
);

// Each salesperson's own Data Calling history (migration 070), for Data
// Calling Analytics' Salesperson Performance: who was given which lead and
// when (kept after reassigning or deleting), and each salesperson's own last
// result on each lead. Scoped like call-days (a manager: their team).
teamReportRouter.get(
  "/data-calling/agent-history",
  asyncHandler(async (req, res) => {
    const scope = await scopeForCaller(req.user!);
    const params: unknown[] = [];
    const scopeSql = scope ? `WHERE agent_id = ANY($${params.push(scope)}::uuid[])` : "";
    const [assignments, results] = await Promise.all([
      query<{ lead_id: string; agent_id: string; assigned_at: Date }>(
        `SELECT lead_id::text, agent_id::text, min(assigned_at) AS assigned_at
         FROM dc_assignment_history ${scopeSql}
         GROUP BY lead_id, agent_id`,
        params
      ),
      query<{ lead_id: string; agent_id: string; call_status: string; call_sub_status: string | null; call_status_at: Date | null; status_code: string | null }>(
        `SELECT lead_id::text, agent_id::text, call_status, call_sub_status, call_status_at, status_code
         FROM dc_agent_results ${scopeSql ? `${scopeSql} AND` : "WHERE"} call_status IS NOT NULL`,
        params
      )
    ]);
    sendOk(res, {
      assignments: assignments.rows.map(r => [r.lead_id, r.agent_id, r.assigned_at]),
      results: results.rows.map(r => [r.lead_id, r.agent_id, r.call_status, r.call_sub_status, r.call_status_at, r.status_code])
    });
  })
);

// Deleted Data Calling leads as they were when deleted (lead_deletion_archive,
// not restored) — the Data Calling page's analytics keep counting them, so
// deleting leads never changes those numbers. Scoped like the leads list.
teamReportRouter.get(
  "/data-calling/deleted-leads",
  asyncHandler(async (req, res) => {
    const scope = await scopeForCaller(req.user!);
    const params: unknown[] = [];
    const scopeSql = scope ? `AND (a.lead_snapshot->>'assigned_agent_id')::uuid = ANY($${params.push(scope)}::uuid[])` : "";
    const { rows } = await query<Record<string, string | null>>(
      `SELECT a.lead_id::text AS id, a.lead_snapshot->>'name' AS name,
              a.lead_snapshot->>'source' AS source, a.lead_snapshot->>'sub_source' AS sub_source,
              a.lead_snapshot->>'status_code' AS status_code,
              a.lead_snapshot->>'call_status' AS call_status, a.lead_snapshot->>'call_sub_status' AS call_sub_status,
              a.lead_snapshot->>'call_status_at' AS call_status_at, a.lead_snapshot->>'created_at' AS created_at,
              a.lead_snapshot->>'assigned_agent_id' AS assigned_agent_id,
              NULLIF(TRIM(u.first_name || COALESCE(' ' || u.last_name, '')), '') AS assigned_agent_name,
              a.deleted_at::text AS deleted_at
       FROM lead_deletion_archive a
       LEFT JOIN users u ON u.id = (a.lead_snapshot->>'assigned_agent_id')::uuid
       WHERE a.restored_at IS NULL AND a.lead_snapshot->>'sub_source' IS NOT NULL ${scopeSql}`,
      params
    );
    sendOk(res, rows);
  })
);

// Salesperson Data Calling Report — one row per Data Calling lead in the
// filters (uploaded in the range, or whose call status was set in it), a
// page at a time.
teamReportRouter.get(
  "/team/data-calling-leads",
  validate({ query: teamReportQuerySchema.extend({ ...pageSchema, search: z.string().trim().max(200).optional() }) }),
  asyncHandler(async (req, res) => {
    const q = { ...(req.query as unknown as Paged & { search?: string }), mode: "DATA_CALLING" as const };
    const scope = await scopeForCaller(req.user!);
    const params: unknown[] = [];
    let where = `${leadConditions(q, scope, params, { noDate: true })} AND (${dayInRange("l.created_at", q, params)} OR ${dayInRange(CALL_RESULT_AT_SQL, q, params)})`;
    if (q.search) where += ` AND l.name ILIKE $${params.push(`%${q.search}%`)}`;
    const countResult = await query<{ count: string }>(`SELECT count(*) FROM leads l WHERE ${where}`, params);
    const totalCount = Number(countResult.rows[0]?.count ?? 0);
    const pageParams = [...params, q.pageSize, (q.page - 1) * q.pageSize];
    const { rows } = await query<Record<string, unknown>>(
      `SELECT l.id AS lead_id, l.name AS lead_name, l.phone, l.sub_source, l.call_status, l.call_sub_status, l.status_code,
              ${userName("u")} AS assigned_to_name, l.missed_task_count,
              (SELECT max(ll.created_at) FROM lead_logs ll WHERE ll.lead_id = l.id AND ll.message LIKE 'Call status changed to %') AS last_called_at,
              (SELECT min(fc.scheduled_at) FROM followup_calls fc WHERE fc.lead_id = l.id AND fc.status = 'UPCOMING') AS next_call_at
       FROM leads l
       LEFT JOIN users u ON u.id = l.assigned_agent_id
       WHERE ${where}
       ORDER BY l.created_at DESC, l.id
       LIMIT $${pageParams.length - 1} OFFSET $${pageParams.length}`,
      pageParams
    );
    if (!canSeeMissedTaskCount(req.user!)) rows.forEach(r => { delete r.missed_task_count; });
    sendPaginated(res, rows, { page: q.page, pageSize: q.pageSize, totalCount, totalPages: Math.max(1, Math.ceil(totalCount / q.pageSize)) });
  })
);
