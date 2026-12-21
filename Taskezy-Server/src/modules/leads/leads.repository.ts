import { PoolClient } from "pg";
import { TASK_DUE_AT_SQL, TASK_OVERDUE_SQL } from "../tasks/taskDue";
import { REACHED_FOLLOWUP_OR_SITE_VISIT_SQL } from "./leadStatusTransitions";
import { BOOKING_VALUE_SQL, CALL_NOT_QUALIFIED_SQL, CAMPAIGN_LEAD_SQL, ON_LEADS_PAGE_SQL, QUALIFIED_LEAD_SQL, RNR_PICKED_UP_SQL, UNQUALIFIED_LEAD_SQL } from "./qualifiedLeads";
import { pool, query, withTransaction } from "../../db/pool";
import { BUSINESS_TIMEZONE } from "../../utils/businessDate";
import { normalizeForeignPhone } from "../../utils/validation";
import { FOLLOWUP_EVER_MISSED_SQL, MISSED_BY_JOIN_SQL } from "../reports/siteVisitSql";
import { slaStartSql } from "../../config/workingHours";
import { AGENT_NAME_SQL, DC_CALL_RESULT_SQL, DC_PROPERTY_NAME_SQL, DC_RESULT_LABEL_SQL, DC_SUB_RESULT_SQL, ilikeContains } from "./dataCallingResult";

/**
 * Lead `l` is waiting Unassigned on an admin because its campaign/sheet isn't
 * linked to a property yet. Such a lead is nobody's miss: the 20-minute
 * missed-lead rule skips it until it's given to an agent (same rule as
 * jobs/missedLeadScheduler.ts). An Unassigned lead an agent holds still counts.
 */
const WAITING_ON_ADMIN_SQL = `(l.status_code = 'UNASSIGNED' AND EXISTS (
  SELECT 1 FROM users wa WHERE wa.id = l.assigned_agent_id AND wa.role = 'ADMIN'))`;

/** leads.phone is CHECK'd to a bare 10-digit Indian mobile or a "+<country code>" foreign number — strip formatting/country code before insert. Shared by every external lead-ingest source (Meta webhook, sheet import). */
/**
 * A lead's marketing source group, from leads.source — the same Meta /
 * Google / Data buckets as the Leads page's Source filter (frontend
 * ContactIcons.tsx platformFromText). Used by Marketing Reports.
 */
export const LEAD_SOURCE_BUCKET_SQL = `(CASE
    WHEN l.source ~* '^(data|bulk upload)$' THEN 'DATA'
    WHEN l.source ~* 'google' THEN 'GOOGLE'
    WHEN l.source ~* '(meta|facebook|instagram)' THEN 'META'
    ELSE 'OTHER'
  END)`;

export function normalizeIndianMobile(raw: string): string | undefined {
  const last10 = raw.replace(/\D/g, "").slice(-10);
  return /^[6-9][0-9]{9}$/.test(last10) ? last10 : undefined;
}

/**
 * Lead phone from an external feed: a foreign number with its + / 00 country
 * code is kept as "+<digits>" (checked first — the last 10 digits of
 * +44 7911 123456 would otherwise pass as an Indian mobile), anything else
 * goes through normalizeIndianMobile as before.
 */
export function normalizeLeadPhone(raw: string): string | undefined {
  return normalizeForeignPhone(raw) ?? normalizeIndianMobile(raw);
}

export interface LeadListRow {
  id: string;
  name: string;
  phone: string;
  email: string | null;
  status_code: string;
  status_label: string;
  lead_score: number | null;
  assigned_agent_id: string;
  assigned_agent_name: string;
  /** Agent the lead was last reassigned away from (null if never reassigned). */
  previous_agent_name: string | null;
  reassigned_at: string | null;
  notes: string | null;
  notes_updated_at: string | null;
  notes_updated_by_name: string | null;
  property_id: string | null;
  property_name: string | null;
  /** Data Calling's own property tag (migration 055) — separate from property_id. */
  data_calling_property_id: string | null;
  data_calling_property_name: string | null;
  assigned_at: string | null;
  first_response_at: string | null;
  created_at: string;
  source: string | null;
  campaign: string | null;
  meta_page_name: string | null;
  meta_form_id: string | null;
  // Real Meta ad id this lead's Lead Ad submission came from (written on
  // ingest, see meta/meta.lead-ingest.ts) — exposed here so the frontend
  // can compute real Qualified Leads per ad set/ad creative for Campaign
  // Deep Dive by matching against meta_ads.id, the same way it already
  // computes Qualified Leads per campaign, instead of duplicating that
  // "what counts as qualified" status logic in backend SQL too.
  meta_ad_id: string | null;
  // Free-text batch label an admin types at bulk-upload time (e.g. "Kashmiri
  // Data") — distinct from `source`, which is fixed to "Bulk Upload" for
  // every lead created that way. Lets one upload batch be filtered,
  // reassigned, and reshuffled as a group later. null for every other
  // ingestion path (Meta, sheet import, manual Add Lead).
  sub_source: string | null;
  /** Hidden from the Data Calling list while kept in Leads (migration 065). */
  removed_from_data_calling_at: string | null;
  // Which admin ran the bulk upload (migration 036) — null for every
  // other ingestion path, and for leads uploaded before this column
  // existed (no audit trail to recover that retroactively).
  uploaded_by_name: string | null;
  // Data Calling's own, independent field (migrations 030, 068) — Connected /
  // Call Back / RNR / Not Reachable, completely separate from status_code.
  // null until the lead has been called at least once.
  call_status: string | null;
  // Connected: Qualified / Unqualified; Not Reachable: Switch Off / Invalid
  // Number / Never Responded / Out of Service (callResults.ts).
  call_sub_status: string | null;
  /** RNR leads only: calls the current agent has made to this lead (NC count). */
  rnr_call_count: string | null;
  /** When the call status was last set (migration 059); null = before that was recorded. */
  call_status_at: string | null;
  // Distinct business-calendar days this lead has a real phone call logged
  // (call_attempts, channel = 'CALL') — lets the frontend disable the Dead
  // Lead status option until leadStatusTransitions.ts's
  // DEAD_LEAD_MIN_CALL_DAYS threshold is met, instead of only finding out
  // on a rejected save.
  dead_lead_call_days: string;
  /** Reached Followup / Site Visit at some point — can't go back to RNR, Dead Lead or Call Back. */
  reached_followup_or_site_visit: boolean;
  // Permanent counter (migration 047), incremented by the SLA scheduler
  // (jobs/followupScheduler.ts) every time a follow-up tied to this lead
  // is flagged MISSED — survives that follow-up row later being
  // superseded/completed, unlike reading status='MISSED' live. The
  // controller strips this for Agent/Member callers (manager/admin-only).
  missed_task_count: number;
  /** When a repeat enquiry last revived this lead (migration 054). NULL = never. */
  revived_at: string | null;
  /** How many times the lead has been revived (migration 054). */
  revival_count: number;
  /** Task time — see tasks/taskDue.ts. NULL = no task. */
  task_due_at: string | null;
  logs: { message: string; timestamp: string; user: string }[];
}

/** Filter fields shared by findMany (the paginated list) and getStats (the dashboard aggregate) — kept as one interface so the two can never silently drift onto different WHERE clauses for "the same filters". */
export interface LeadFilterConditions {
  /** Multi-select — admin CRM lets admins check multiple statuses at once. */
  statusCodes?: string[];
  /** Multi-select, ANDed with scopedToAgentIds when both are set (see findMany). */
  assignedAgentId?: string[];
  /** Matches lead.campaign || lead.source, mirroring the frontend's client-side filter. */
  campaign?: string[];
  /** Not exposed on GET /leads or /leads/stats today — only the Leads Analytics tab's aggregate (getAnalyticsStatsByAgent) takes this, to mirror that tab's Property toolbar filter. */
  propertyId?: string[];
  /** Also match leads with no property (the "Not set" filter option) — ORed with propertyId. */
  noProperty?: boolean;
  /** Inclusive calendar-date bounds (YYYY-MM-DD) on created_at. */
  dateFrom?: string;
  dateTo?: string;
  search?: string;
  /** Leave out Data Calling leads, except Connected + Qualified (or revived) ones — ON_LEADS_PAGE_SQL. */
  excludeBulkUpload?: boolean;
  /** Leave out every Data Calling lead, qualified or not (Campaigns page) — CAMPAIGN_LEAD_SQL. */
  campaignLeadsOnly?: boolean;
  /** Marketing source groups (Meta / Google / Data) — see LEAD_SOURCE_BUCKET_SQL. */
  sourceBucket?: string[];
  /** Match `campaign` case-insensitively (Marketing Reports — names also come from ad accounts). */
  campaignIgnoreCase?: boolean;
  /** Only Data Calling leads (any sub_source — same split as the Data Calling page). */
  dataCallingOnly?: boolean;
  /** Only leads that have a salesperson. */
  assignedOnly?: boolean;
  /** Data Calling batch labels (leads.sub_source). */
  subSource?: string[];
  /** Data Calling call status (Connected / Call Back / RNR / Not Reachable). */
  callStatus?: string[];
  /** Qualified / Unqualified — only set on Connected calls. */
  callSubStatus?: string[];
  /** Leads these agents called with the Call button (call_attempts), on calledFrom..calledTo (call's business day). */
  calledBy?: string[];
  calledFrom?: string;
  calledTo?: string;
  /** Data Calling result set on resultFrom..resultTo (business days; COALESCE(call_status_at, created_at)). */
  resultFrom?: string;
  resultTo?: string;
  /** Data Calling "Not Qualified": called but not Connected + Qualified (CALL_NOT_QUALIFIED_SQL). */
  callNotQualified?: boolean;
  /** Only qualified / only unqualified leads (qualifiedLeads.ts). */
  qualifiedOnly?: boolean;
  unqualifiedOnly?: boolean;
  /** Date column sort; left out = most recently assigned first. */
  sortDir?: "asc" | "desc";
  /** Which date sortDir sorts by — created_at (default) or assigned_at. */
  sortField?: "created" | "assigned";
  /** When set (a sales Member or Manager caller — see leads.service.ts's scopeForCaller), results are hard-restricted to these agent ids: just the caller for a Member, the caller plus their direct reports for a Manager. Always ANDed with assignedAgentId, never overridden by it — this is a security boundary, the client's own filter choice is not allowed to widen it. */
  scopedToAgentIds?: string[];
  /** Live-clock SLA check — same predicate getAgentReportStats's missed_leads FILTER already uses, applied as a row filter instead of a conditional count. Requires slaMinutes below when true. */
  missedOnly?: boolean;
  /** Required when missedOnly is true — reuse leads.service.ts's REPORT_SLA_MINUTES, don't invent a second source of truth. */
  slaMinutes?: number;
  /** Leads the missed-lead scheduler flagged (missed_notified_at) on this business day. */
  missedOn?: string;
  /** With missedOn: only those flagged at or before this instant. */
  missedUntil?: string;
  /** Only leads flagged missed at or after this instant. */
  missedFrom?: string;
  /** Only leads whose Next Call Date has passed (TASK_OVERDUE_SQL) — the red OVERDUE. */
  overdueOnly?: boolean;
  /** Only these leads (a notification about several leads). */
  leadIds?: string[];
  /** Data Calling page filters, read the way the page shows them (dataCallingResult.ts); "—" / "Not set" = none. */
  dcCallResult?: string[];
  dcQualification?: string[];
  dcResultLabel?: string[];
  dcProperty?: string[];
  /** Salesperson's name, as the list shows it. */
  agentName?: string[];
  /** What `search` looks in: "name" only, or "nameAgent" (name, phone, salesperson). Left out = name or phone. */
  searchIn?: "name" | "nameAgent";
  /** Leads called with the Call button on calledFrom..calledTo, by anyone (or by calledBy when given). */
  calledAny?: boolean;
}

export interface LeadListFilter extends LeadFilterConditions {
  page: number;
  pageSize: number;
}

/** Builds the `WHERE ...` clause (or "" if no filters apply) plus its positional params, shared by findMany and getStats so "pass the same filters to both endpoints" actually means the same SQL predicate both times. */
export function buildLeadWhereClause(filter: LeadFilterConditions): { whereClause: string; params: unknown[] } {
  const conditions: string[] = [];
  const params: unknown[] = [];

  if (filter.scopedToAgentIds && filter.scopedToAgentIds.length > 0) {
    params.push(filter.scopedToAgentIds);
    conditions.push(`l.assigned_agent_id = ANY($${params.length}::uuid[])`);
  }

  if (filter.assignedAgentId && filter.assignedAgentId.length > 0) {
    if (filter.assignedAgentId.length === 1) {
      params.push(filter.assignedAgentId[0]);
      conditions.push(`l.assigned_agent_id = $${params.length}`);
    } else {
      params.push(filter.assignedAgentId);
      conditions.push(`l.assigned_agent_id = ANY($${params.length}::uuid[])`);
    }
  }

  if (filter.statusCodes && filter.statusCodes.length > 0) {
    // A lead waiting UNASSIGNED (its campaign isn't linked yet) shows as "New
    // Lead" everywhere, so a New Lead filter includes it too; keeps the New
    // Leads card, its list and the table's Status filter in agreement.
    const statusCodes = filter.statusCodes.includes("NEW_LEAD") && !filter.statusCodes.includes("UNASSIGNED")
      ? [...filter.statusCodes, "UNASSIGNED"]
      : filter.statusCodes;
    if (statusCodes.length === 1) {
      params.push(statusCodes[0]);
      conditions.push(`l.status_code = $${params.length}`);
    } else {
      params.push(statusCodes);
      conditions.push(`l.status_code = ANY($${params.length}::text[])`);
    }
  }

  if (filter.excludeBulkUpload) {
    conditions.push(ON_LEADS_PAGE_SQL("l"));
  }
  if (filter.campaignLeadsOnly) {
    conditions.push(CAMPAIGN_LEAD_SQL("l"));
  }

  if (filter.campaign && filter.campaign.length > 0) {
    if (filter.campaignIgnoreCase) {
      params.push(filter.campaign.map(c => c.toLowerCase()));
      conditions.push(`LOWER(COALESCE(l.campaign, l.source)) = ANY($${params.length}::text[])`);
    } else {
      params.push(filter.campaign);
      conditions.push(`COALESCE(l.campaign, l.source) = ANY($${params.length}::text[])`);
    }
  }

  if (filter.dataCallingOnly) {
    // Removed from Data Calling but kept in Leads (migration 065) — not listed here.
    // An empty sub-source isn't a Data Calling lead either (the page's own rule).
    conditions.push(`l.sub_source IS NOT NULL AND l.sub_source <> '' AND l.removed_from_data_calling_at IS NULL`);
  }
  const dcIn = (column: string, values?: string[]) => {
    if (values && values.length > 0) conditions.push(`${column} = ANY($${params.push(values)}::text[])`);
  };
  dcIn(DC_CALL_RESULT_SQL("l"), filter.dcCallResult);
  dcIn(DC_SUB_RESULT_SQL("l"), filter.dcQualification);
  dcIn(DC_RESULT_LABEL_SQL("l"), filter.dcResultLabel);
  dcIn(DC_PROPERTY_NAME_SQL("l"), filter.dcProperty);
  dcIn(AGENT_NAME_SQL("l"), filter.agentName);
  if (filter.assignedOnly) {
    conditions.push(`l.assigned_agent_id IS NOT NULL`);
  }
  if (filter.subSource && filter.subSource.length > 0) {
    params.push(filter.subSource);
    conditions.push(`l.sub_source = ANY($${params.length}::text[])`);
  }
  if (filter.callStatus && filter.callStatus.length > 0) {
    params.push(filter.callStatus);
    conditions.push(`l.call_status = ANY($${params.length}::text[])`);
  }
  if (filter.qualifiedOnly) conditions.push(QUALIFIED_LEAD_SQL("l"));
  if (filter.unqualifiedOnly) conditions.push(UNQUALIFIED_LEAD_SQL("l"));
  if ((filter.calledBy && filter.calledBy.length > 0) || filter.calledAny) {
    const callConds = [`ca.lead_id = l.id`, `ca.channel = 'CALL'`];
    if (filter.calledBy && filter.calledBy.length > 0) callConds.push(`ca.caller_user_id = ANY($${params.push(filter.calledBy)}::uuid[])`);
    let day = "";
    if (filter.calledFrom || filter.calledTo) {
      params.push(BUSINESS_TIMEZONE);
      day = `(COALESCE(ca.started_at, ca.created_at) AT TIME ZONE $${params.length})::date`;
    }
    if (filter.calledFrom) { params.push(filter.calledFrom); callConds.push(`${day} >= $${params.length}::date`); }
    if (filter.calledTo) { params.push(filter.calledTo); callConds.push(`${day} <= $${params.length}::date`); }
    conditions.push(`EXISTS (SELECT 1 FROM call_attempts ca WHERE ${callConds.join(" AND ")})`);
  }
  if (filter.callSubStatus && filter.callSubStatus.length > 0) {
    params.push(filter.callSubStatus);
    conditions.push(`l.call_status = 'Connected' AND l.call_sub_status = ANY($${params.length}::text[])`);
  }
  if (filter.callNotQualified) conditions.push(CALL_NOT_QUALIFIED_SQL("l"));
  // Data Calling result day (Team report drill-downs), business-calendar bounds like dateFrom/dateTo below.
  if (filter.resultFrom) {
    params.push(filter.resultFrom, BUSINESS_TIMEZONE);
    conditions.push(`COALESCE(l.call_status_at, l.created_at) >= ($${params.length - 1}::date::timestamp AT TIME ZONE $${params.length})`);
  }
  if (filter.resultTo) {
    params.push(filter.resultTo, BUSINESS_TIMEZONE);
    conditions.push(`COALESCE(l.call_status_at, l.created_at) < (($${params.length - 1}::date + 1)::timestamp AT TIME ZONE $${params.length})`);
  }

  if (filter.sourceBucket && filter.sourceBucket.length > 0) {
    params.push(filter.sourceBucket);
    conditions.push(`${LEAD_SOURCE_BUCKET_SQL} = ANY($${params.length}::text[])`);
  }

  const hasPropertyIds = !!filter.propertyId && filter.propertyId.length > 0;
  if (hasPropertyIds) {
    params.push(filter.propertyId);
    conditions.push(filter.noProperty
      ? `(l.property_id = ANY($${params.length}::uuid[]) OR l.property_id IS NULL)`
      : `l.property_id = ANY($${params.length}::uuid[])`);
  } else if (filter.noProperty) {
    conditions.push(`l.property_id IS NULL`);
  }

  // dateFrom/dateTo are business-calendar days, so each bound is midnight in
  // BUSINESS_TIMEZONE, not midnight UTC (05:30 IST).
  if (filter.dateFrom) {
    params.push(filter.dateFrom, BUSINESS_TIMEZONE);
    conditions.push(`l.created_at >= ($${params.length - 1}::date::timestamp AT TIME ZONE $${params.length})`);
  }

  if (filter.dateTo) {
    params.push(filter.dateTo, BUSINESS_TIMEZONE);
    conditions.push(`l.created_at < (($${params.length - 1}::date + 1)::timestamp AT TIME ZONE $${params.length})`);
  }

  if (filter.search && filter.searchIn) {
    const q = `$${params.push(ilikeContains(filter.search))}`;
    conditions.push(filter.searchIn === "name" ? `l.name ILIKE ${q}` : `(l.name ILIKE ${q} OR l.phone ILIKE ${q} OR ${AGENT_NAME_SQL("l")} ILIKE ${q})`);
  } else if (filter.search) {
    params.push(`%${filter.search}%`);
    conditions.push(`(l.name ILIKE $${params.length} OR l.phone ILIKE $${params.length})`);
  }

  if (filter.missedOnly) {
    params.push(filter.slaMinutes);
    const slaParam = params.length;
    conditions.push(`l.source <> 'Bulk Upload' AND NOT ${WAITING_ON_ADMIN_SQL} AND l.assigned_at IS NOT NULL AND (
      (l.first_response_at IS NOT NULL AND EXTRACT(EPOCH FROM (l.first_response_at - ${slaStartSql("l.assigned_at")})) / 60 > $${slaParam}::numeric)
      OR (l.first_response_at IS NULL AND EXTRACT(EPOCH FROM (now() - ${slaStartSql("l.assigned_at")})) / 60 > $${slaParam}::numeric)
    )`);
  }

  if (filter.missedOn) {
    params.push(filter.missedOn, BUSINESS_TIMEZONE);
    conditions.push(`(l.missed_notified_at AT TIME ZONE $${params.length})::date = $${params.length - 1}::date`);
  }

  if (filter.missedUntil) {
    params.push(filter.missedUntil);
    conditions.push(`l.missed_notified_at <= $${params.length}::timestamptz`);
  }

  if (filter.missedFrom) {
    params.push(filter.missedFrom);
    conditions.push(`l.missed_notified_at >= $${params.length}::timestamptz`);
  }

  if (filter.overdueOnly) {
    conditions.push(TASK_OVERDUE_SQL);
  }

  if (filter.leadIds && filter.leadIds.length > 0) {
    params.push(filter.leadIds);
    conditions.push(`l.id = ANY($${params.length}::uuid[])`);
  }

  return { whereClause: conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "", params };
}

const LIST_SELECT = `
  SELECT
    l.id, l.name, l.phone, l.email, l.status_code, ls.label AS status_label,
    l.lead_score, l.assigned_agent_id,
    u.first_name || COALESCE(' ' || u.last_name, '') AS assigned_agent_name,
    COALESCE(pu.first_name || COALESCE(' ' || pu.last_name, ''), l.previous_agent_name) AS previous_agent_name, l.reassigned_at,
    l.notes, l.notes_updated_at,
    nu.first_name || COALESCE(' ' || nu.last_name, '') AS notes_updated_by_name,
    bu.first_name || COALESCE(' ' || bu.last_name, '') AS uploaded_by_name,
    l.property_id, p.name AS property_name,
    l.data_calling_property_id, dcp.name AS data_calling_property_name,
    l.assigned_at, l.first_response_at, l.created_at,
    l.source, l.sub_source, l.removed_from_data_calling_at, l.call_status, l.call_sub_status, l.call_status_at, l.campaign, l.meta_page_name, l.meta_form_id, l.meta_ad_id,
    (SELECT count(DISTINCT (ca.created_at AT TIME ZONE '${BUSINESS_TIMEZONE}')::date)
     FROM call_attempts ca WHERE ca.lead_id = l.id AND ca.channel = 'CALL') AS dead_lead_call_days,
    -- RNR leads: calls the current agent has made to this lead (shown as NC1, NC2…).
    CASE WHEN l.call_status = 'RNR' THEN (SELECT count(*) FROM call_attempts ca
      WHERE ca.lead_id = l.id AND ca.channel = 'CALL' AND ca.caller_user_id = l.assigned_agent_id) END AS rnr_call_count,
    ${REACHED_FOLLOWUP_OR_SITE_VISIT_SQL("l")} AS reached_followup_or_site_visit,
    l.missed_task_count,
    l.revived_at, l.revival_count,
    -- The lead's task time: Pending Tasks' date and the Next Call Date column (tasks/taskDue.ts)
    ${TASK_DUE_AT_SQL} AS task_due_at,
    COALESCE(
      (SELECT json_agg(json_build_object('message', ll.message, 'timestamp', ll.created_at, 'user', ll.user_name_snapshot) ORDER BY ll.created_at)
       FROM lead_logs ll
       WHERE ll.lead_id = l.id),
      '[]'
    ) AS logs
  FROM leads l
  JOIN users u ON u.id = l.assigned_agent_id
  LEFT JOIN users pu ON pu.id = l.previous_agent_id
  LEFT JOIN users nu ON nu.id = l.notes_updated_by
  LEFT JOIN users bu ON bu.id = l.uploaded_by_user_id
  JOIN lead_statuses ls ON ls.code = l.status_code
  LEFT JOIN properties p ON p.id = l.property_id
  LEFT JOIN properties dcp ON dcp.id = l.data_calling_property_id
`;

export async function findMany(filter: LeadListFilter): Promise<{ rows: LeadListRow[]; totalCount: number }> {
  const { whereClause, params } = buildLeadWhereClause(filter);

  const countResult = await query<{ count: string }>(
    `SELECT count(*) FROM leads l ${whereClause}`,
    params
  );

  const offset = (filter.page - 1) * filter.pageSize;
  params.push(filter.pageSize, offset);
  const dataResult = await query<LeadListRow>(
    // l.id breaks ties so a lead never shows on two pages (bulk uploads share one assigned_at).
    // Same dates keep the normal order (most recently assigned first), as the website's own date sort does.
    `${LIST_SELECT} ${whereClause} ORDER BY ${filter.sortDir ? `${filter.sortField === "assigned" ? "l.assigned_at" : "l.created_at"} ${filter.sortDir === "asc" ? "ASC" : "DESC"} NULLS LAST${filter.sortField === "assigned" ? "" : ", l.assigned_at DESC NULLS LAST"}` : "l.assigned_at DESC NULLS LAST"}, l.id LIMIT $${params.length - 1} OFFSET $${params.length}`,
    params
  );

  return { rows: dataResult.rows, totalCount: Number(countResult.rows[0]?.count ?? 0) };
}

/** Ids of every lead matching `filter` (the Data Calling page's Delete All), up to `limit`, plus how many match. */
export async function findIds(filter: LeadFilterConditions, limit: number): Promise<{ ids: string[]; totalCount: number }> {
  const { whereClause, params } = buildLeadWhereClause(filter);
  const countResult = await query<{ count: string }>(`SELECT count(*) FROM leads l ${whereClause}`, params);
  const totalCount = Number(countResult.rows[0]?.count ?? 0);
  if (totalCount > limit) return { ids: [], totalCount };
  const { rows } = await query<{ id: string }>(`SELECT l.id FROM leads l ${whereClause}`, params);
  return { ids: rows.map(r => r.id), totalCount };
}

export interface DataCallingFilterOptions {
  callResults: string[];
  qualifications: string[];
  resultLabels: string[];
  agents: string[];
  properties: string[];
  subSources: string[];
}

/** The different values the Data Calling page's filters can pick among the leads matching `filter`. */
export async function findDataCallingFilterOptions(filter: LeadFilterConditions): Promise<DataCallingFilterOptions> {
  const { whereClause, params } = buildLeadWhereClause(filter);
  const values = (column: string) => `COALESCE(array_agg(DISTINCT ${column}) FILTER (WHERE ${column} IS NOT NULL AND ${column} <> ''), '{}')`;
  // Each lead's values worked out once (joins, not a lookup per value), then the different ones.
  const { rows } = await query<DataCallingFilterOptions>(
    `SELECT ${values("result")} AS "callResults",
            ${values("sub")} AS "qualifications",
            ${values("label")} AS "resultLabels",
            ${values("agent")} AS "agents",
            ${values("property")} AS "properties",
            ${values("source")} AS "subSources"
       FROM (
         SELECT ${DC_CALL_RESULT_SQL("l")} AS result,
                ${DC_SUB_RESULT_SQL("l")} AS sub,
                ${DC_RESULT_LABEL_SQL("l")} AS label,
                o_agent.first_name || COALESCE(' ' || o_agent.last_name, '') AS agent,
                COALESCE(NULLIF(o_dcp.name, ''), NULLIF(o_p.name, ''), 'Not set') AS property,
                COALESCE(NULLIF(l.sub_source, ''), l.source) AS source
           FROM leads l
           LEFT JOIN users o_agent ON o_agent.id = l.assigned_agent_id
           LEFT JOIN properties o_dcp ON o_dcp.id = l.data_calling_property_id
           LEFT JOIN properties o_p ON o_p.id = l.property_id
           ${whereClause}
       ) v`,
    params
  );
  return rows[0];
}

export interface LeadExportRow {
  name: string;
  phone: string;
  email: string | null;
  status_label: string;
  assigned_agent_name: string;
  property_name: string | null;
  source: string | null;
  campaign: string | null;
  created_at: Date;
  notes: string | null;
}

/**
 * Leads export (leadExport.ts): the same filters and scoping as findMany, but
 * every matching row (up to `limit`) and only the columns that go in the file.
 * Lean on purpose: findMany's LIST_SELECT pulls every lead's logs.
 * Over `limit`, no rows are read and only totalCount comes back.
 */
export async function findForExport(
  filter: LeadFilterConditions,
  limit: number
): Promise<{ rows: LeadExportRow[]; totalCount: number }> {
  const { whereClause, params } = buildLeadWhereClause(filter);
  const countResult = await query<{ count: string }>(`SELECT count(*) FROM leads l ${whereClause}`, params);
  const totalCount = Number(countResult.rows[0]?.count ?? 0);
  if (totalCount > limit) return { rows: [], totalCount };
  params.push(limit);
  const order = filter.sortDir
    ? `${filter.sortField === "assigned" ? "l.assigned_at" : "l.created_at"} ${filter.sortDir === "asc" ? "ASC" : "DESC"} NULLS LAST`
    : "l.assigned_at DESC NULLS LAST";
  const { rows } = await query<LeadExportRow>(
    `SELECT l.name, l.phone, l.email, ls.label AS status_label,
            u.first_name || COALESCE(' ' || u.last_name, '') AS assigned_agent_name,
            p.name AS property_name, l.source, l.campaign, l.created_at, l.notes
       FROM leads l
       JOIN users u ON u.id = l.assigned_agent_id
       JOIN lead_statuses ls ON ls.code = l.status_code
       LEFT JOIN properties p ON p.id = l.property_id
       ${whereClause}
      ORDER BY ${order}, l.id
      LIMIT $${params.length}`,
    params
  );
  return { rows, totalCount };
}

export interface StatusCodeCount {
  status_code: string;
  count: string;
}

/**
 * Backend aggregate for the admin CRM Leads tab's 7 stat cards (Total,
 * New, RNR, Call Backs, Follow Ups, Site Visit Scheduled, Site Visit
 * Done) — a dedicated `GROUP BY status_code` instead of fetching any
 * actual lead rows, since the paginated list (findMany) only ever holds
 * one page in memory now. Uses the exact same WHERE-building as findMany
 * (via buildLeadWhereClause) so a caller passing identical filter query
 * params to GET /leads and GET /leads/stats gets numbers that agree with
 * each other. The service layer sums/picks specific status_codes out of
 * the grouped result into the 7 named buckets.
 */
export async function getStats(filter: LeadFilterConditions): Promise<StatusCodeCount[]> {
  const { whereClause, params } = buildLeadWhereClause(filter);
  const { rows } = await query<StatusCodeCount>(
    `SELECT l.status_code, count(*) FROM leads l ${whereClause} GROUP BY l.status_code`,
    params
  );
  return rows;
}

export interface LeadBreakdownRow {
  day: string;
  property_id: string | null;
  property_name: string | null;
  status_code: string;
  source_bucket: string;
  count: string;
}

/** Lead counts per created day (business calendar), property, status and source group — the Marketing Dashboard. */
export async function getLeadBreakdown(filter: LeadFilterConditions): Promise<LeadBreakdownRow[]> {
  const { whereClause, params } = buildLeadWhereClause(filter);
  params.push(BUSINESS_TIMEZONE);
  const { rows } = await query<LeadBreakdownRow>(
    `SELECT to_char(l.created_at AT TIME ZONE $${params.length}, 'YYYY-MM-DD') AS day,
            l.property_id, p.name AS property_name, l.status_code, ${LEAD_SOURCE_BUCKET_SQL} AS source_bucket, count(*)
     FROM leads l
     LEFT JOIN properties p ON p.id = l.property_id
     ${whereClause}
     GROUP BY 1, 2, 3, 4, 5
     ORDER BY 1`,
    params
  );
  return rows;
}

/**
 * Distinct campaign names for a drill-down panel's Campaign filter dropdown
 * — same COALESCE(campaign, source) key buildLeadWhereClause's own campaign
 * filter already matches against, scoped by whatever filter the caller
 * passes (same scopedToAgentIds boundary as every other leads query).
 */
export async function getDistinctCampaigns(filter: LeadFilterConditions): Promise<string[]> {
  const { whereClause, params } = buildLeadWhereClause(filter);
  const conditions = whereClause ? `${whereClause} AND COALESCE(l.campaign, l.source) IS NOT NULL` : `WHERE COALESCE(l.campaign, l.source) IS NOT NULL`;
  const { rows } = await query<{ campaign: string }>(
    `SELECT DISTINCT COALESCE(l.campaign, l.source) AS campaign FROM leads l ${conditions} ORDER BY 1`,
    params
  );
  return rows.map(r => r.campaign);
}

export interface AgentAnalyticsRow {
  assigned_agent_id: string;
  total: string;
  qualified: string;
  unqualified: string;
  site_visits: string;
}

/**
 * Backend aggregate for the Leads Analytics tab (LeadDashboard.tsx's
 * computeLeadStats/adminManagerRows) — one row per agent instead of the
 * full lead list, same buildLeadWhereClause as findMany/getStats so this
 * tab's Property/Campaign/Date filters produce numbers consistent with the
 * plain Leads tab's. `unqualified`/`siteVisits` use Postgres's FILTER
 * clause rather than two separate GROUP BY buckets, since a Site Visit
 * Done lead must count toward both `total` and `siteVisits` at once (it's
 * never "unqualified" — the two sets don't overlap, see unqualifiedCodes/
 * siteVisitCodes in leads.service.ts). qualified = total - unqualified is
 * computed in the service layer, matching the frontend's own computeLeadStats.
 */
/** Leads Analytics' property card — same numbers as getAnalyticsStatsByAgent, one row per property (null = no property). */
export interface PropertyAnalyticsRow {
  property_id: string | null;
  total: string;
  qualified: string;
  unqualified: string;
  site_visits: string;
}

export async function getAnalyticsStatsByProperty(filter: LeadFilterConditions, siteVisitCodes: string[]): Promise<PropertyAnalyticsRow[]> {
  const { whereClause, params } = buildLeadWhereClause(filter);
  params.push(siteVisitCodes);
  const { rows } = await query<PropertyAnalyticsRow>(
    `SELECT l.property_id,
            count(*) AS total,
            count(*) FILTER (WHERE ${QUALIFIED_LEAD_SQL("l")}) AS qualified,
            count(*) FILTER (WHERE ${UNQUALIFIED_LEAD_SQL("l")}) AS unqualified,
            count(*) FILTER (WHERE l.status_code = ANY($${params.length}::text[])) AS site_visits
     FROM leads l
     ${whereClause}
     GROUP BY l.property_id`,
    params
  );
  return rows;
}

/**
 * Leads Analytics' RNR Analysis averages, from the Call button's records
 * (call_attempts, CALL), for the leads in the filters:
 *   per_lead_day  = calls made per RNR lead per day it was called
 *   before_dead   = calls made per Dead Lead before it was marked dead
 * NULL when there's nothing to average.
 */
export async function getRnrCallAverages(filter: LeadFilterConditions): Promise<{ per_lead_day: number | null; before_dead: number | null }> {
  const { whereClause, params } = buildLeadWhereClause(filter);
  params.push(BUSINESS_TIMEZONE);
  const tz = `$${params.length}`;
  const andOr = whereClause ? `${whereClause} AND` : "WHERE";
  const { rows } = await query<{ per_lead_day: string | null; before_dead: string | null }>(
    `WITH rnr AS (SELECT l.id FROM leads l ${andOr} l.status_code = 'RNR'),
          dead AS (
            SELECT l.id, (SELECT max(dl.created_at) FROM lead_logs dl
                          WHERE dl.lead_id = l.id AND dl.message = 'Status changed to "DEAD_LEAD"') AS dead_at
            FROM leads l ${andOr} l.status_code = 'DEAD_LEAD'
          )
     SELECT
       (SELECT count(*)::numeric / NULLIF(count(DISTINCT (ca.lead_id, (COALESCE(ca.started_at, ca.created_at) AT TIME ZONE ${tz})::date)), 0)
        FROM call_attempts ca JOIN rnr ON rnr.id = ca.lead_id WHERE ca.channel = 'CALL') AS per_lead_day,
       (SELECT avg(c) FROM (
          SELECT (SELECT count(*) FROM call_attempts ca
                  WHERE ca.lead_id = dead.id AND ca.channel = 'CALL'
                    AND (dead.dead_at IS NULL OR COALESCE(ca.started_at, ca.created_at) <= dead.dead_at)) AS c
          FROM dead) x) AS before_dead`,
    params
  );
  const r = rows[0];
  return {
    per_lead_day: r?.per_lead_day == null ? null : Number(r.per_lead_day),
    before_dead: r?.before_dead == null ? null : Number(r.before_dead)
  };
}

export async function getAnalyticsStatsByAgent(
  filter: LeadFilterConditions,
  siteVisitCodes: string[]
): Promise<AgentAnalyticsRow[]> {
  const { whereClause, params } = buildLeadWhereClause(filter);
  params.push(siteVisitCodes);
  const siteVisitParam = params.length;
  const { rows } = await query<AgentAnalyticsRow>(
    `SELECT l.assigned_agent_id,
            count(*) AS total,
            -- The one qualified / unqualified rule (qualifiedLeads.ts).
            count(*) FILTER (WHERE ${QUALIFIED_LEAD_SQL("l")}) AS qualified,
            count(*) FILTER (WHERE ${UNQUALIFIED_LEAD_SQL("l")}) AS unqualified,
            count(*) FILTER (WHERE l.status_code = ANY($${siteVisitParam}::text[])) AS site_visits
     FROM leads l
     ${whereClause}
     GROUP BY l.assigned_agent_id`,
    params
  );
  return rows;
}

export interface AgentReportRow {
  assigned: string;
  contacted: string;
  qualified: string;
  site_visits: string;
  booking_value: string;
  booking_count: string;
  allocated_spend: string;
  missed_leads: string;
  // Sum of missed_task_count (migration 047) across leads matching this
  // same filter — a lifetime-per-lead counter, not itself date-stamped,
  // so this is "total misses on leads in this result set", not strictly
  // "misses that happened in this date range". Manager/Admin-only in the
  // UI, same boundary as leadForCaller's missed_task_count stripping.
  total_missed_tasks: string;
}

/**
 * Backend aggregate for the Agent report tab (AgentReports.tsx's
 * computeAgentFunnel/computeBookingValue/computeBookingCount/
 * computeCampaignAttributedSpend/isMissedLead) — a single aggregate row
 * (the caller passes one agent's id via filter.assignedAgentId, same
 * scopedToAgentIds security boundary as every other leads endpoint; a
 * Member/Manager requesting another agent's id gets zero rows, not that
 * agent's data, since scopedToAgentIds is always ANDed in). No GROUP BY
 * needed — unlike getAnalyticsStatsByAgent, this never returns more than
 * one agent's numbers per call.
 *
 * allocated_spend mirrors computeCampaignAttributedSpend's exact
 * same-string campaign match (l.campaign = ad_spend_records.account_name,
 * case-sensitive, no COALESCE-to-source fallback) — a deliberately
 * stricter rule than campaign-lead-stats' LOWER(COALESCE(...)) join,
 * since that's what the frontend function it replaces always did.
 *
 * missed_leads is computed at query time (now() for a lead with no
 * response yet), not cached — a still-unanswered lead becomes "missed"
 * purely by time passing, same live-clock rule reportMetrics.ts's
 * getMissedInfo always used client-side.
 */
export async function getAgentReportStats(
  filter: LeadFilterConditions,
  qualifiedCodes: string[],
  siteVisitCodes: string[],
  slaMinutes: number
): Promise<AgentReportRow> {
  const { whereClause, params } = buildLeadWhereClause(filter);
  params.push(qualifiedCodes, siteVisitCodes, filter.dateFrom ?? null, filter.dateTo ?? null, slaMinutes);
  const qualifiedParam = params.length - 4;
  const siteVisitParam = params.length - 3;
  const dateFromParam = params.length - 2;
  const dateToParam = params.length - 1;
  const slaParam = params.length;
  const { rows } = await query<AgentReportRow>(
    `WITH campaign_cpl AS (
       SELECT account_name, SUM(spend) / NULLIF(SUM(leads_generated), 0) AS spend_per_lead
       FROM ad_spend_records
       WHERE ($${dateFromParam}::date IS NULL OR spend_date >= $${dateFromParam}::date)
         AND ($${dateToParam}::date IS NULL OR spend_date <= $${dateToParam}::date)
       GROUP BY account_name
     )
     SELECT count(*) AS assigned,
            -- A Revived Lead (migration 054) is waiting for a fresh first call, like a New Lead.
            count(*) FILTER (WHERE l.status_code NOT IN ('NEW_LEAD', 'REVIVED')) AS contacted,
            count(*) FILTER (WHERE l.status_code = ANY($${qualifiedParam}::text[]) OR ${RNR_PICKED_UP_SQL("l")}) AS qualified,
            count(*) FILTER (WHERE l.status_code = ANY($${siteVisitParam}::text[])) AS site_visits,
            COALESCE(SUM(${BOOKING_VALUE_SQL("l")}), 0) AS booking_value,
            count(*) FILTER (WHERE l.status_code = 'BOOKED') AS booking_count,
            COALESCE(SUM(c.spend_per_lead), 0) AS allocated_spend,
            count(*) FILTER (
              WHERE l.source <> 'Bulk Upload' AND NOT ${WAITING_ON_ADMIN_SQL} AND l.assigned_at IS NOT NULL AND (
                (l.first_response_at IS NOT NULL AND EXTRACT(EPOCH FROM (l.first_response_at - ${slaStartSql("l.assigned_at")})) / 60 > $${slaParam}::numeric)
                OR (l.first_response_at IS NULL AND EXTRACT(EPOCH FROM (now() - ${slaStartSql("l.assigned_at")})) / 60 > $${slaParam}::numeric)
              )
            ) AS missed_leads,
            COALESCE(SUM(l.missed_task_count), 0) AS total_missed_tasks
     FROM leads l
     LEFT JOIN campaign_cpl c ON c.account_name = l.campaign
     ${whereClause}`,
    params
  );
  return rows[0];
}

/**
 * The Agent report's "Missed Follow-ups" KPI count — follow_up_calls isn't
 * otherwise part of this repository, but this stat is tightly coupled to
 * getAgentReportStats above (same report, same one-agent/date-range shape),
 * so it lives here rather than a one-function followups.repository.ts.
 * Mirrors reportMetrics.ts's filterFollowupsByRange + `f.status === "Missed"`
 * — scheduled_at is the same date field FollowupCall.date maps from.
 *
 * scopedToAgentIds is the same hard security boundary buildLeadWhereClause
 * applies to the leads side — ANDed with assignedToId, never overridden by
 * it, so a Member/Manager requesting an id outside their own scope gets 0,
 * not that agent's real count.
 */
export async function getMissedFollowupCount(
  assignedToId: string | undefined,
  scopedToAgentIds: string[] | undefined,
  dateFrom?: string,
  dateTo?: string
): Promise<number> {
  // Every call the agent ever missed — still counted after it's later
  // handled or closed on reassignment, and always against the agent who
  // missed it (r.agent_id), never whoever has the lead now.
  const conditions: string[] = [FOLLOWUP_EVER_MISSED_SQL];
  const params: unknown[] = [];
  if (assignedToId) {
    params.push(assignedToId);
    conditions.push(`r.agent_id = $${params.length}`);
  }
  if (scopedToAgentIds) {
    params.push(scopedToAgentIds);
    conditions.push(`r.agent_id = ANY($${params.length}::uuid[])`);
  }
  // Whole business (IST) days, same as the follow-ups list.
  if (dateFrom) {
    params.push(dateFrom, BUSINESS_TIMEZONE);
    conditions.push(`fc.scheduled_at >= ($${params.length - 1}::date::timestamp AT TIME ZONE $${params.length})`);
  }
  if (dateTo) {
    params.push(dateTo, BUSINESS_TIMEZONE);
    conditions.push(`fc.scheduled_at < (($${params.length - 1}::date + 1)::timestamp AT TIME ZONE $${params.length})`);
  }
  const { rows } = await query<{ count: string }>(
    `SELECT count(*) FROM followup_calls fc ${MISSED_BY_JOIN_SQL} WHERE ${conditions.join(" AND ")}`,
    params
  );
  return Number(rows[0]?.count ?? 0);
}

export interface ManagerReportRow {
  assigned_agent_id: string;
  leads_count: string;
  spend: string;
  booking_value: string;
  missed_count: string;
  missed_followups: string;
}

/**
 * Backend aggregate for the Manager report tab (ManagerReports.tsx) — one
 * row per agent (manager or direct report alike), same shape precedent as
 * getAnalyticsStatsByAgent: the Individual/Team/Combined split and the
 * per-member breakdown both stay client-side, summing each manager's own
 * row with their direct reports' rows (same "sum small per-agent rows"
 * pattern LeadDashboard.tsx's adminManagerRows already uses) — only the
 * per-agent numbers themselves move here. spend/missed_count mirror
 * getAgentReportStats' own campaign_cpl join and live-clock missed rule;
 * missed_followups is a separate grouped query against follow-up_calls
 * (different table, different scope column) left-joined on by agent id.
 */
export async function getManagerReportStatsByAgent(
  filter: LeadFilterConditions,
  slaMinutes: number
): Promise<ManagerReportRow[]> {
  const { whereClause, params } = buildLeadWhereClause(filter);
  params.push(filter.dateFrom ?? null, filter.dateTo ?? null, slaMinutes);
  const dateFromParam = params.length - 2;
  const dateToParam = params.length - 1;
  const slaParam = params.length;

  // Continues the SAME params array (not a fresh one) — this subquery's
  // placeholders are interpolated into the one query string below, so
  // they must count on from where the leads-side params left off.
  let followupScopeClause = "";
  if (filter.scopedToAgentIds) {
    params.push(filter.scopedToAgentIds);
    followupScopeClause = `AND r.agent_id = ANY($${params.length}::uuid[])`;
  }
  let followupDateClause = "";
  // Whole business (IST) days, same as the follow-ups list.
  if (filter.dateFrom) {
    params.push(filter.dateFrom, BUSINESS_TIMEZONE);
    followupDateClause += ` AND fc.scheduled_at >= ($${params.length - 1}::date::timestamp AT TIME ZONE $${params.length})`;
  }
  if (filter.dateTo) {
    params.push(filter.dateTo, BUSINESS_TIMEZONE);
    followupDateClause += ` AND fc.scheduled_at < (($${params.length - 1}::date + 1)::timestamp AT TIME ZONE $${params.length})`;
  }
  // Source / Property filters apply to missed follow-ups too, through the
  // follow-up's lead — otherwise picking "Google" would still count every
  // missed call. (The subquery's own alias is `l`, as the bucket SQL expects.)
  const leadConds: string[] = [];
  if (filter.sourceBucket && filter.sourceBucket.length > 0) {
    params.push(filter.sourceBucket);
    leadConds.push(`${LEAD_SOURCE_BUCKET_SQL} = ANY($${params.length}::text[])`);
  }
  const followupPropertyIds = filter.propertyId ?? [];
  if (followupPropertyIds.length > 0 || filter.noProperty) {
    params.push(followupPropertyIds);
    leadConds.push(`(l.property_id = ANY($${params.length}::uuid[])${filter.noProperty ? " OR l.property_id IS NULL" : ""})`);
  }
  if (leadConds.length > 0) {
    followupDateClause += ` AND fc.lead_id IN (SELECT l.id FROM leads l WHERE ${leadConds.join(" AND ")})`;
  }

  const { rows } = await query<ManagerReportRow>(
    `WITH campaign_cpl AS (
       SELECT account_name, SUM(spend) / NULLIF(SUM(leads_generated), 0) AS spend_per_lead
       FROM ad_spend_records
       WHERE ($${dateFromParam}::date IS NULL OR spend_date >= $${dateFromParam}::date)
         AND ($${dateToParam}::date IS NULL OR spend_date <= $${dateToParam}::date)
       GROUP BY account_name
     ),
     -- Against the agent who missed each call (r.agent_id), not the lead's current owner.
     followup_stats AS (
       SELECT r.agent_id AS assigned_to_id, count(*) AS missed_followups
       FROM followup_calls fc
       ${MISSED_BY_JOIN_SQL}
       WHERE ${FOLLOWUP_EVER_MISSED_SQL} ${followupScopeClause} ${followupDateClause}
       GROUP BY r.agent_id
     )
     SELECT l.assigned_agent_id,
            count(*) AS leads_count,
            COALESCE(SUM(c.spend_per_lead), 0) AS spend,
            COALESCE(SUM(${BOOKING_VALUE_SQL("l")}), 0) AS booking_value,
            count(*) FILTER (
              WHERE l.source <> 'Bulk Upload' AND NOT ${WAITING_ON_ADMIN_SQL} AND l.assigned_at IS NOT NULL AND (
                (l.first_response_at IS NOT NULL AND EXTRACT(EPOCH FROM (l.first_response_at - ${slaStartSql("l.assigned_at")})) / 60 > $${slaParam}::numeric)
                OR (l.first_response_at IS NULL AND EXTRACT(EPOCH FROM (now() - ${slaStartSql("l.assigned_at")})) / 60 > $${slaParam}::numeric)
              )
            ) AS missed_count,
            COALESCE(MAX(fs.missed_followups), 0) AS missed_followups
     FROM leads l
     LEFT JOIN campaign_cpl c ON c.account_name = l.campaign
     LEFT JOIN followup_stats fs ON fs.assigned_to_id = l.assigned_agent_id
     ${whereClause}
     GROUP BY l.assigned_agent_id`,
    params
  );
  return rows;
}

export async function findById(id: string, scopedToAgentIds?: string[]): Promise<LeadListRow | undefined> {
  const params: unknown[] = [id];
  let whereExtra = "";
  if (scopedToAgentIds && scopedToAgentIds.length > 0) {
    params.push(scopedToAgentIds);
    whereExtra = `AND l.assigned_agent_id = ANY($2::uuid[])`;
  }
  const { rows } = await query<LeadListRow>(`${LIST_SELECT} WHERE l.id = $1 ${whereExtra}`, params);
  return rows[0];
}

/** Exact-match bulk lookup (Admin-only Leads page feature: paste/upload many phone numbers at once) — not routed through buildLeadWhereClause's paginated filter machinery since this always wants every match in one shot, not a page. */
export async function findManyByPhones(phones: string[]): Promise<LeadListRow[]> {
  if (phones.length === 0) return [];
  const { rows } = await query<LeadListRow>(
    `${LIST_SELECT} WHERE l.phone = ANY($1::text[]) ORDER BY l.assigned_at DESC NULLS LAST`,
    [phones]
  );
  return rows;
}

export async function findByPhone(phone: string): Promise<{ id: string } | undefined> {
  const { rows } = await query<{ id: string }>(`SELECT id FROM leads WHERE phone = $1 ORDER BY (data_calling_lead_id IS NULL) DESC LIMIT 1`, [phone]);
  return rows[0];
}

export interface CreateLeadInput {
  name: string;
  phone: string;
  email?: string;
  source?: string;
  campaign?: string;
  propertyId?: string;
  assignedAgentId: string;
  statusCode?: string;
}

export async function create(input: CreateLeadInput): Promise<LeadListRow> {
  const now = new Date();
  const { rows } = await pool.query(
    `INSERT INTO leads (name, phone, email, source, campaign, property_id, assigned_agent_id, status_code, assigned_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $9, $8)
     RETURNING id`,
    [input.name, input.phone, input.email ?? null, input.source ?? null, input.campaign ?? null, input.propertyId ?? null, input.assignedAgentId, now, input.statusCode ?? "NEW_LEAD"]
  );
  const created = await findById(rows[0].id);
  return created!;
}

export interface BulkCreateLeadRow {
  name: string;
  phone: string;
  email: string | null;
  assignedAgentId: string;
  /** Unlike create() (always 'NEW_LEAD'), bulk import's Property-wise mode can fall
   * back to 'UNASSIGNED' when the property has no assignable team, same
   * convention as sheet-import. */
  statusCode: string;
  /** Data Calling: the lead this row is a salesperson's copy of (migration 074); null starts a new one. */
  dataCallingLeadId?: string | null;
}

/**
 * Inserts up to a few thousand rows in ONE round trip via an unnest-backed
 * multi-row INSERT, instead of one INSERT per row — a 100k-row bulk upload
 * at one query per row would mean 100k sequential round trips to RDS (many
 * minutes, almost certainly past any reasonable request timeout); chunked
 * this way it's ~100k/chunkSize round trips. source/subSource/propertyId
 * are the same for every row in one upload batch, passed once rather than
 * repeated per row. The statement itself is atomic (Postgres guarantees
 * this for any single SQL statement) and ON CONFLICT (phone) DO NOTHING
 * skips both rows that already exist in the table AND duplicate phones
 * within the same chunk in one pass — the caller diffs the returned phones
 * against the attempted ones to know what didn't make it in, rather than
 * needing a try/catch per row.
 */
export async function createBulkLeadsChunk(
  rows: BulkCreateLeadRow[],
  common: { source: string; subSource: string | null; propertyId: string | null; dataCallingPropertyId: string | null; uploadedByUserId: string }
): Promise<Map<string, string>> {
  if (rows.length === 0) return new Map();
  const names = rows.map(r => r.name);
  const phones = rows.map(r => r.phone);
  const emails = rows.map(r => r.email);
  const agentIds = rows.map(r => r.assignedAgentId);
  const statusCodes = rows.map(r => r.statusCode);
  const dcLeadIds = rows.map(r => r.dataCallingLeadId ?? null);

  // Ordinary leads: a phone already on an ordinary lead is skipped. Data
  // Calling copies (sub_source set) may share a phone — the caller already
  // dropped any salesperson who has that lead.
  const { rows: inserted } = await pool.query<{ id: string; phone: string; assigned_agent_id: string }>(
    `INSERT INTO leads (name, phone, email, source, sub_source, property_id, data_calling_property_id, assigned_agent_id, status_code, assigned_at, uploaded_by_user_id, data_calling_lead_id)
     SELECT n, p, e, $1, $2, $3, $10, a, s, now(), $9, d
     FROM unnest($4::text[], $5::text[], $6::text[], $7::uuid[], $8::text[], $11::uuid[]) AS t(n, p, e, a, s, d)
     ${common.subSource ? "" : "ON CONFLICT (phone) WHERE data_calling_lead_id IS NULL DO NOTHING"}
     RETURNING id, phone, assigned_agent_id`,
    [common.source, common.subSource, common.propertyId, names, phones, emails, agentIds, statusCodes, common.uploadedByUserId, common.dataCallingPropertyId, dcLeadIds]
  );
  return new Map(inserted.map(r => [bulkRowKey(r.phone, r.assigned_agent_id), r.id]));
}

/** One uploaded row = one phone for one salesperson. */
export const bulkRowKey = (phone: string, agentId: string) => `${phone}|${agentId}`;

/**
 * Data Calling copies already holding these phones: per phone, the Data
 * Calling lead they belong to and the salespeople who have it.
 */
export async function findDataCallingCopiesByPhones(phones: string[]): Promise<Map<string, { dataCallingLeadId: string; agentIds: Set<string> }>> {
  const out = new Map<string, { dataCallingLeadId: string; agentIds: Set<string> }>();
  if (phones.length === 0) return out;
  const { rows } = await pool.query<{ phone: string; data_calling_lead_id: string; assigned_agent_id: string }>(
    `SELECT phone, data_calling_lead_id, assigned_agent_id FROM leads
     WHERE phone = ANY($1::text[]) AND data_calling_lead_id IS NOT NULL
     ORDER BY created_at`,
    [phones]
  );
  for (const r of rows) {
    const g = out.get(r.phone) ?? { dataCallingLeadId: r.data_calling_lead_id, agentIds: new Set<string>() };
    g.agentIds.add(r.assigned_agent_id);
    out.set(r.phone, g);
  }
  return out;
}

/** How many of the given phones already belong to an active lead — informational count for bulk-import's precheck, never gates the real import. */
export async function countLeadsByPhones(phones: string[]): Promise<number> {
  if (phones.length === 0) return 0;
  const { rows } = await pool.query<{ count: string }>(`SELECT count(*) FROM leads WHERE phone = ANY($1::text[])`, [phones]);
  return Number(rows[0]?.count ?? 0);
}

export interface ArchivedLeadMatch {
  name: string;
  deletedAt: string;
  deletedByName: string;
  logs: unknown[];
}

/**
 * Most-recent `lead_deletion_archive` row per phone, for the given list —
 * used by bulk-import's "this phone was previously deleted" check (see
 * leads.service.ts's precheckBulkImportLeads/bulkImportLeads). Reads only
 * (the archive table deliberately has no UPDATE/DELETE grant for the app
 * role — see migration 020/021's comments) — nothing here ever marks or
 * mutates an archive row, it's purely a lookup.
 */
export async function findArchivedMatchesByPhones(phones: string[]): Promise<Map<string, ArchivedLeadMatch>> {
  if (phones.length === 0) return new Map();
  const { rows } = await pool.query<{ phone: string; name: string; deleted_at: string; deleted_by_name_snapshot: string; logs_snapshot: unknown[] }>(
    `SELECT DISTINCT ON (lead_snapshot->>'phone')
       lead_snapshot->>'phone' AS phone, lead_snapshot->>'name' AS name,
       deleted_at, deleted_by_name_snapshot, logs_snapshot
     FROM lead_deletion_archive
     WHERE lead_snapshot->>'phone' = ANY($1::text[])
     ORDER BY lead_snapshot->>'phone', deleted_at DESC`,
    [phones]
  );
  return new Map(
    rows.map(r => [r.phone, { name: r.name, deletedAt: r.deleted_at, deletedByName: r.deleted_by_name_snapshot, logs: r.logs_snapshot }])
  );
}

/**
 * Re-attaches archived call/note history onto newly (re-)created leads —
 * one unnest-backed multi-row INSERT for every log line across every lead
 * in this chunk, same pattern as scripts/importMigration4050.ts's own
 * bulk note-history insert. Each log's real original user_id/
 * user_name_snapshot/created_at come straight from the archived snapshot
 * (to_jsonb of the real lead_logs row), not substituted.
 */
export async function insertRestoredLeadLogsChunk(rows: { newLeadId: string; logs: unknown[] }[]): Promise<void> {
  const leadIds: string[] = [];
  const userIds: string[] = [];
  const userNames: string[] = [];
  const messages: string[] = [];
  const timestamps: string[] = [];
  for (const row of rows) {
    for (const log of row.logs as { user_id: string; user_name_snapshot: string; message: string; created_at: string }[]) {
      leadIds.push(row.newLeadId);
      userIds.push(log.user_id);
      userNames.push(log.user_name_snapshot);
      messages.push(log.message);
      timestamps.push(log.created_at);
    }
  }
  if (leadIds.length === 0) return;
  await pool.query(
    `INSERT INTO lead_logs (lead_id, user_id, user_name_snapshot, message, created_at)
     SELECT * FROM unnest($1::uuid[], $2::uuid[], $3::text[], $4::text[], $5::timestamptz[])`,
    [leadIds, userIds, userNames, messages, timestamps]
  );
}

/** Must run inside the same transaction as insertLeadLog (see leads.service.ts). */
export async function updateStatus(
  client: PoolClient,
  leadId: string,
  statusCode: string,
  stampFirstResponse: boolean
): Promise<void> {
  await client.query(
    `UPDATE leads
     SET status_code = $1,
         first_response_at = CASE WHEN $2 AND first_response_at IS NULL THEN now() ELSE first_response_at END
     WHERE id = $3`,
    [statusCode, stampFirstResponse, leadId]
  );
}

/**
 * Data Calling's own field (migration 030) — independent of status_code.
 * Must run inside the same transaction as insertLeadLog (see
 * leads.service.ts's updateCallStatus).
 */
export async function updateCallStatus(
  client: PoolClient,
  leadId: string,
  callStatus: string,
  callSubStatus: string | null,
  // Set only when this exact update is the Connected + Qualified promotion —
  // flips source off "Bulk Upload" (graduating the lead out of Data Calling
  // into the main CRM leads list, see AppContext.tsx's leads/dataCallingLeads
  // split), resets status_code to NEW_LEAD and restarts assigned_at (and the
  // missed-lead check), so it
  // enters the real pipeline fresh: its 20-minute first-response clock and
  // New Lead task start now, not from its Data Calling upload date. Left
  // undefined for every ordinary call-status update, which leaves all three
  // untouched.
  promotion: { source: string; statusCode: string } | undefined,
  // The reverse: an already-promoted lead whose result is no longer
  // Connected + Qualified goes back to "Bulk Upload", out of the main Leads
  // list, Pending Tasks and Missed. status_code and the SLA fields are left
  // as they are.
  demote = false
): Promise<void> {
  await client.query(
    `UPDATE leads
     SET call_status = $1,
         call_sub_status = $5,
         -- The day this result counts on in Data Calling reports (migration 059):
         -- only an actual change moves it; re-saving the same result keeps its day.
         call_status_at = CASE WHEN call_status IS DISTINCT FROM $1 OR call_sub_status IS DISTINCT FROM $5
                               THEN now() ELSE call_status_at END,
         source = CASE WHEN $6::boolean THEN 'Bulk Upload' ELSE COALESCE($2, source) END,
         -- Back in Data Calling (no longer qualified): listed there again (migration 065).
         removed_from_data_calling_at = CASE WHEN $6::boolean THEN NULL ELSE removed_from_data_calling_at END,
         status_code = COALESCE($3, status_code),
         assigned_at = CASE WHEN $2::text IS NOT NULL THEN now() ELSE assigned_at END,
         first_response_at = CASE WHEN $2::text IS NOT NULL THEN NULL ELSE first_response_at END,
         -- Fresh 20-minute missed-lead check too (jobs/missedLeadScheduler.ts),
         -- even if an earlier promotion of this lead already fired one.
         missed_notified_at = CASE WHEN $2::text IS NOT NULL THEN NULL ELSE missed_notified_at END
     WHERE id = $4`,
    [callStatus, promotion?.source ?? null, promotion?.statusCode ?? null, leadId, callSubStatus, demote]
  );
}

/** Must run inside the same transaction as insertLeadLog. */
export async function setNote(client: PoolClient, leadId: string, note: string, userId: string): Promise<void> {
  await client.query(
    `UPDATE leads SET notes = $1, notes_updated_at = now(), notes_updated_by = $2 WHERE id = $3`,
    [note, userId, leadId]
  );
}

/**
 * A lead carries two independent property fields: the main one (property_id,
 * a "Leads" property with its team and campaigns) and Data Calling's own
 * (data_calling_property_id, a "Data Calling" property — migration 055).
 * The set-property paths below work on either; neither ever picks an agent.
 */
export type LeadPropertyKind = "MAIN" | "DATA_CALLING";
export const LEAD_PROPERTY_FIELDS: Record<LeadPropertyKind, { column: string; table: string; label: string }> = {
  MAIN: { column: "property_id", table: "properties", label: "Property" },
  DATA_CALLING: { column: "data_calling_property_id", table: "properties", label: "Data Calling property" }
};

export async function setPropertyId(client: PoolClient, leadId: string, propertyId: string | null, kind: LeadPropertyKind = "MAIN"): Promise<void> {
  await client.query(`UPDATE leads SET ${LEAD_PROPERTY_FIELDS[kind].column} = $1 WHERE id = $2`, [propertyId, leadId]);
}

export interface SetLeadPropertyChunkResult {
  updated: string[];
  skipped: string[]; // already has this property
  notFound: string[]; // doesn't exist, or outside the caller's scope (indistinguishable from the caller's point of view, matching findById's own scoped-filter behavior)
}

/**
 * Batched version of setLeadProperty for bulk property changes — one
 * transaction per chunk, one set-based query per step instead of ~5
 * queries x N leads (each lead was previously re-validated and re-fetched
 * through the full single-lead path, including a redundant findById
 * fetched 3 times over for the same row).
 */
export async function setLeadPropertyChunk(
  ids: string[],
  propertyId: string | null,
  newPropertyName: string | undefined,
  scopedToAgentIds: string[] | undefined,
  note: string | undefined,
  actor: { userId: string; name: string },
  kind: LeadPropertyKind = "MAIN"
): Promise<SetLeadPropertyChunkResult> {
  if (ids.length === 0) return { updated: [], skipped: [], notFound: [] };
  const { column, table, label } = LEAD_PROPERTY_FIELDS[kind];

  return withTransaction(async (client) => {
    const { rows: existingRows } = await client.query<{ id: string; assigned_agent_id: string; property_id: string | null; property_name: string | null }>(
      `SELECT l.id, l.assigned_agent_id, l.${column} AS property_id, p.name AS property_name
       FROM leads l LEFT JOIN ${table} p ON p.id = l.${column}
       WHERE l.id = ANY($1::uuid[]) FOR UPDATE OF l`,
      [ids]
    );
    const foundIds = new Set(existingRows.map(r => r.id));
    const notFound = ids.filter(id => !foundIds.has(id));

    const skipped: string[] = [];
    const candidates: { id: string; beforeName: string | null }[] = [];
    for (const row of existingRows) {
      // Same outcome as the single-lead path's scoped findById: a lead
      // outside the caller's scope is reported identically to "doesn't exist".
      if (scopedToAgentIds && !scopedToAgentIds.includes(row.assigned_agent_id)) { notFound.push(row.id); continue; }
      if ((row.property_id ?? null) === propertyId) { skipped.push(row.id); continue; }
      candidates.push({ id: row.id, beforeName: row.property_name });
    }
    if (candidates.length === 0) return { updated: [], skipped, notFound };

    const candidateIds = candidates.map(c => c.id);
    await client.query(`UPDATE leads SET ${column} = $1 WHERE id = ANY($2::uuid[])`, [propertyId, candidateIds]);
    // A Data Calling property change keeps each lead's own note; the note goes in its history only.
    if (note && kind !== "DATA_CALLING") {
      await client.query(
        `UPDATE leads SET notes = $1, notes_updated_at = now(), notes_updated_by = $2 WHERE id = ANY($3::uuid[])`,
        [note, actor.userId, candidateIds]
      );
    }

    const logLeadIds: string[] = [];
    const logUserIds: string[] = [];
    const logUserNames: string[] = [];
    const logMessages: string[] = [];
    for (const c of candidates) {
      const message = !newPropertyName
        ? `${label} removed (was "${c.beforeName}")`
        : c.beforeName
          ? `${label} changed from "${c.beforeName}" to "${newPropertyName}"`
          : `${label} set to "${newPropertyName}"`;
      logLeadIds.push(c.id);
      logUserIds.push(actor.userId);
      logUserNames.push(actor.name);
      logMessages.push(note ? `${message}. Note: ${note}` : message);
    }
    await client.query(
      `INSERT INTO lead_logs (lead_id, user_id, user_name_snapshot, message) SELECT * FROM unnest($1::uuid[], $2::uuid[], $3::text[], $4::text[])`,
      [logLeadIds, logUserIds, logUserNames, logMessages]
    );

    return { updated: candidateIds, skipped, notFound };
  });
}

/** Locks and returns every lead held by `agentId`, oldest first (for handing them over before the agent is deleted). */
export async function lockLeadIdsForAgent(client: PoolClient, agentId: string): Promise<string[]> {
  const { rows } = await client.query<{ id: string }>(
    `SELECT id FROM leads WHERE assigned_agent_id = $1 ORDER BY created_at, id FOR UPDATE`,
    [agentId]
  );
  return rows.map(r => r.id);
}

/**
 * Moves follow-ups assigned to `fromUserId` to the current owner of their
 * lead (run after that user's leads were handed over). Returns how many
 * follow-ups are still assigned to them (e.g. ones with no lead).
 */
export async function moveFollowupsToLeadOwners(client: PoolClient, fromUserId: string): Promise<number> {
  await client.query(
    `UPDATE followup_calls fc SET assigned_to_id = l.assigned_agent_id
     FROM leads l
     WHERE fc.lead_id = l.id AND fc.assigned_to_id = $1 AND l.assigned_agent_id IS NOT NULL AND l.assigned_agent_id <> $1`,
    [fromUserId]
  );
  const { rows } = await client.query<{ count: string }>(`SELECT count(*) FROM followup_calls WHERE assigned_to_id = $1`, [fromUserId]);
  return Number(rows[0]?.count ?? 0);
}

/** Leads currently held by `agentId`. */
export async function countLeadsForAgent(agentId: string): Promise<number> {
  const { rows } = await query<{ count: string }>(`SELECT count(*) FROM leads WHERE assigned_agent_id = $1`, [agentId]);
  return Number(rows[0]?.count ?? 0);
}

export async function insertLeadLog(client: PoolClient, leadId: string, userId: string, userName: string, message: string): Promise<void> {
  await client.query(
    `INSERT INTO lead_logs (lead_id, user_id, user_name_snapshot, message) VALUES ($1, $2, $3, $4)`,
    [leadId, userId, userName, message]
  );
}

export interface UnassignedSheetLead {
  id: string;
  property_id: string | null;
  assigned_agent_id: string;
  campaign: string | null;
}

/** Sheet-imported leads that fell back to an admin at ingest time — see modules/sheet-import — because no property match and/or no configured team pool was found yet. Re-checked by reassignUnassignedSheetLeads once that's fixed. */
export async function findUnassignedSheetLeads(): Promise<UnassignedSheetLead[]> {
  const { rows } = await query<UnassignedSheetLead>(
    `SELECT id, property_id, assigned_agent_id, campaign FROM leads WHERE sheet_lead_key IS NOT NULL AND status_code = 'UNASSIGNED'`
  );
  return rows;
}

const IMPORTED_SHEET_NAME_RE = /^Imported from Google Ads lead-form sheet \(([^)]+)\)/;

/**
 * Atomically claims a lead waiting Unassigned on an admin (flips it to
 * NEW_LEAD in one statement), so two assign runs at the same moment can
 * never both move it: only the run whose UPDATE matched continues.
 */
export async function claimWaitingLead(leadId: string): Promise<boolean> {
  const { rowCount } = await pool.query(
    `UPDATE leads l SET status_code = 'NEW_LEAD'
     FROM users u
     WHERE l.id = $1 AND u.id = l.assigned_agent_id AND u.role = 'ADMIN' AND l.status_code = 'UNASSIGNED'`,
    [leadId]
  );
  return (rowCount ?? 0) > 0;
}

/** Undoes claimWaitingLead when the lead couldn't be handed to an agent after all, so it stays waiting. */
export async function releaseWaitingLead(leadId: string): Promise<void> {
  await pool.query(
    `UPDATE leads l SET status_code = 'UNASSIGNED'
     FROM users u
     WHERE l.id = $1 AND u.id = l.assigned_agent_id AND u.role = 'ADMIN' AND l.status_code = 'NEW_LEAD'`,
    [leadId]
  );
}

export interface WaitingLeadRow {
  id: string;
  name: string;
  phone: string;
  campaign: string | null;
  created_at: string;
  from_sheet: boolean;
  held_by: string;
}

/**
 * Leads that landed on an admin only because their Meta campaign or Google
 * sheet tab wasn't linked to this property yet — offered to the admin as a
 * preview to assign (never moved automatically). Every condition is a
 * safeguard:
 *  - still UNASSIGNED and held by an admin, so nobody has reassigned or
 *    worked it yet;
 *  - its Meta campaign / Google campaign / sheet tab is linked to THIS
 *    property, by exact name (the same match a new lead gets);
 *  - Meta campaigns only pick Meta leads; Google campaigns and sheet tabs
 *    only pick Google sheet leads;
 *  - created in the last 30 days, so old history is left alone;
 *  - not already filed under a different property.
 */
export async function findLeadsWaitingForProperty(propertyId: string): Promise<WaitingLeadRow[]> {
  const { rows } = await query<WaitingLeadRow>(
    `SELECT l.id, l.name, l.phone, l.campaign, l.created_at, (l.sheet_lead_key IS NOT NULL) AS from_sheet,
            u.first_name || COALESCE(' ' || u.last_name, '') AS held_by
     FROM leads l
     JOIN users u ON u.id = l.assigned_agent_id
     WHERE l.status_code = 'UNASSIGNED'
       AND u.role = 'ADMIN'
       AND l.created_at > now() - interval '30 days'
       AND (l.property_id IS NULL OR l.property_id = $1)
       AND (
         (l.source = 'Meta Ads' AND l.sheet_lead_key IS NULL
          AND l.campaign IN (SELECT campaign_name FROM property_meta_campaigns WHERE property_id = $1))
         OR
         (l.sheet_lead_key IS NOT NULL
          AND l.campaign IN (SELECT campaign_name FROM property_google_campaigns WHERE property_id = $1))
         OR
         (l.sheet_lead_key IS NOT NULL
          AND (SELECT substring(g.message from $2) FROM lead_logs g
               WHERE g.lead_id = l.id AND g.message LIKE 'Imported from Google Ads lead-form sheet (%'
               ORDER BY g.created_at ASC LIMIT 1)
              IN (SELECT sheet_source_name FROM property_sheet_sources WHERE property_id = $1))
       )
     ORDER BY l.created_at
     LIMIT 500`,
    [propertyId, IMPORTED_SHEET_NAME_RE.source]
  );
  return rows;
}

/** Recovers the sheet's per-project tab name from a lead's own first import log entry, for leads that had no property_id set at ingest time (name didn't match a property yet). */
export async function findImportedSourceSheetName(leadId: string): Promise<string | undefined> {
  const { rows } = await query<{ message: string }>(
    `SELECT message FROM lead_logs WHERE lead_id = $1 AND message LIKE 'Imported from Google Ads lead-form sheet (%' ORDER BY created_at ASC LIMIT 1`,
    [leadId]
  );
  const match = rows[0]?.message.match(IMPORTED_SHEET_NAME_RE);
  const name = match?.[1];
  return name && name !== "unknown project" ? name : undefined;
}

export async function setLeadPropertyId(leadId: string, propertyId: string): Promise<void> {
  await pool.query(`UPDATE leads SET property_id = $1 WHERE id = $2`, [propertyId, leadId]);
}

/** Flips UNASSIGNED -> NEW once a real agent has actually been resolved for a previously-fallback-assigned lead — matches the status a successful auto-assignment would have set at ingest time. */
export async function markLeadNewIfUnassigned(leadId: string): Promise<void> {
  await pool.query(`UPDATE leads SET status_code = 'NEW_LEAD' WHERE id = $1 AND status_code = 'UNASSIGNED'`, [leadId]);
}

export interface SheetLeadForTimestampFix {
  id: string;
  created_at: string;
}

/** Every sheet-imported lead, for the one-time created_at backfill (see leads.service.fixSheetLeadTimestamps) — this INSERT started setting created_at correctly itself, so this is only relevant for leads imported before that fix shipped. */
export async function findAllSheetLeads(): Promise<SheetLeadForTimestampFix[]> {
  const { rows } = await query<SheetLeadForTimestampFix>(
    `SELECT id, created_at FROM leads WHERE sheet_lead_key IS NOT NULL`
  );
  return rows;
}

const IMPORTED_TIMESTAMP_RE = /Original sheet timestamp: (.+)$/;

/** Recovers the sheet's own Timestamp column value from a lead's first import log entry — leads imported before ingestSheetLead started setting created_at directly had it silently default to whenever the sync happened to run. */
export async function findImportedOriginalTimestamp(leadId: string): Promise<Date | undefined> {
  const { rows } = await query<{ message: string }>(
    `SELECT message FROM lead_logs WHERE lead_id = $1 AND message LIKE 'Imported from Google Ads lead-form sheet (%' ORDER BY created_at ASC LIMIT 1`,
    [leadId]
  );
  const match = rows[0]?.message.match(IMPORTED_TIMESTAMP_RE);
  if (!match) return undefined;
  const parsed = new Date(match[1].trim());
  return isNaN(parsed.getTime()) ? undefined : parsed;
}

export async function setLeadCreatedAt(leadId: string, createdAt: Date): Promise<void> {
  await pool.query(`UPDATE leads SET created_at = $1 WHERE id = $2`, [createdAt, leadId]);
}

export interface EditLeadInput {
  name?: string;
  email?: string;
  source?: string;
  campaign?: string;
  propertyId?: string | null;
  leadScore?: number;
}

// Only touches columns actually present in the input — COALESCE would wrongly
// keep the old value when someone deliberately clears a field to empty/null,
// so this builds the SET list dynamically instead.
export async function update(id: string, input: EditLeadInput): Promise<void> {
  const sets: string[] = [];
  const params: unknown[] = [];

  if (input.name !== undefined) { params.push(input.name); sets.push(`name = $${params.length}`); }
  if (input.email !== undefined) { params.push(input.email || null); sets.push(`email = $${params.length}`); }
  if (input.source !== undefined) { params.push(input.source); sets.push(`source = $${params.length}`); }
  if (input.campaign !== undefined) { params.push(input.campaign); sets.push(`campaign = $${params.length}`); }
  if (input.propertyId !== undefined) { params.push(input.propertyId); sets.push(`property_id = $${params.length}`); }
  if (input.leadScore !== undefined) { params.push(input.leadScore); sets.push(`lead_score = $${params.length}`); }

  if (sets.length === 0) return;
  params.push(id);
  await pool.query(`UPDATE leads SET ${sets.join(", ")} WHERE id = $${params.length}`, params);
}

export async function getAssignedAgentId(id: string): Promise<string | undefined> {
  const { rows } = await query<{ assigned_agent_id: string }>(`SELECT assigned_agent_id FROM leads WHERE id = $1`, [id]);
  return rows[0]?.assigned_agent_id;
}

/** A call whose feedback was still owed when its lead went to another agent. */
export interface ClosedCallAttempt {
  id: string;
  callerUserId: string;
  callerName: string;
  leadId: string;
}

/** History line for a call closed by closeCallFeedbackOnReassign. */
export const closedCallFeedbackLog = (callerName: string) =>
  `${callerName}'s call feedback is no longer needed — the lead was reassigned.`;

/**
 * When leads go to another agent, call feedback the previous owner still owes
 * on them (an open or held feedback form) is closed: the lead isn't theirs any
 * more, so they couldn't update it anyway, and the popup would otherwise block
 * their app. Anyone else's calls (a manager's, the new owner's) are left alone.
 * Runs inside the reassignment's transaction BEFORE the leads change owner
 * (it reads the current owner); the caller tells each agent's app
 * (call-attempt-resolved) after it commits.
 */
async function closeCallFeedbackOnReassign(client: PoolClient, leadIds: string[], newAgentId: string): Promise<ClosedCallAttempt[]> {
  const { rows } = await client.query<{ id: string; caller_user_id: string; caller_name: string; lead_id: string }>(
    `UPDATE call_attempts ca SET status = 'COMPLETED', outcome = 'Not needed — lead reassigned'
     FROM leads l, users u
     WHERE l.id = ca.lead_id AND u.id = ca.caller_user_id
       AND ca.lead_id = ANY($1::uuid[]) AND ca.status <> 'COMPLETED'
       AND ca.caller_user_id = l.assigned_agent_id AND l.assigned_agent_id <> $2
     RETURNING ca.id, ca.caller_user_id, ca.lead_id, u.first_name || COALESCE(' ' || u.last_name, '') AS caller_name`,
    [leadIds, newAgentId]
  );
  return rows.map(r => ({ id: r.id, callerUserId: r.caller_user_id, callerName: r.caller_name, leadId: r.lead_id }));
}

/** Must run inside the same transaction as insertLeadLog. Restarts the SLA clock, matching the frontend's reassignLead. */
/**
 * Returns how many of the previous agent's open follow-ups (missed +
 * upcoming) it closed, and the call feedback it closed (see
 * closeCallFeedbackOnReassign).
 */
export async function reassign(
  client: PoolClient,
  leadId: string,
  previousAgentId: string,
  newAgentId: string
): Promise<{ closedFollowups: number; closedAttempts: ClosedCallAttempt[] }> {
  const closedAttempts = await closeCallFeedbackOnReassign(client, [leadId], newAgentId);
  await client.query(
    // previous_agent_name keeps the previous owner's name on the lead, so
    // "Reassigned From" survives that user being deleted (migration 032).
    `UPDATE leads
     SET previous_agent_id = $1,
         previous_agent_name = (SELECT first_name || COALESCE(' ' || last_name, '') FROM users WHERE id = $1),
         assigned_agent_id = $2, reassigned_at = now(), assigned_at = now(), first_response_at = NULL,
         -- The previous agent's missed tasks don't follow the lead to the new one.
         missed_task_count = 0
     WHERE id = $3`,
    [previousAgentId, newAgentId, leadId]
  );
  // The previous agent's open calls — missed and upcoming — are closed, not
  // handed over: they stay assigned to that agent (missed ones also in
  // missed_lead_records), and the new agent starts with a fresh timeline.
  const closed = await client.query(
    `UPDATE followup_calls SET status = 'COMPLETED' WHERE lead_id = $1 AND status <> 'COMPLETED'`,
    [leadId]
  );
  return { closedFollowups: closed.rowCount ?? 0, closedAttempts };
}

export interface ReassignLeadsChunkResult {
  moved: string[];
  skipped: string[]; // already assigned to the new agent
  notFound: string[];
  outOfScope: string[]; // exists, but outside a Manager caller's own team — a distinct, named reason, unlike setLeadPropertyChunk's "indistinguishable from not found"
  /** Call feedback closed because its lead was reassigned (see closeCallFeedbackOnReassign). */
  closedAttempts: ClosedCallAttempt[];
}

/**
 * Batched version of reassign for bulk reassignment — one transaction per
 * chunk, one set-based query per step instead of ~8 sequential queries x N
 * leads (each lead previously re-ran the ENTIRE single-lead reassignLead
 * path, including re-fetching the caller's team scope from the DB on every
 * iteration even though it never changes within one bulk job).
 */
export async function reassignLeadsChunk(
  ids: string[],
  newAgentId: string,
  newAgentName: string,
  scopedToAgentIds: string[] | undefined,
  note: string | undefined,
  actor: { userId: string; name: string }
): Promise<ReassignLeadsChunkResult> {
  if (ids.length === 0) return { moved: [], skipped: [], notFound: [], outOfScope: [], closedAttempts: [] };

  return withTransaction(async (client) => {
    const { rows: existingRows } = await client.query<{ id: string; assigned_agent_id: string }>(
      `SELECT id, assigned_agent_id FROM leads WHERE id = ANY($1::uuid[]) FOR UPDATE`,
      [ids]
    );
    const foundIds = new Set(existingRows.map(r => r.id));
    const notFound = ids.filter(id => !foundIds.has(id));

    const outOfScope: string[] = [];
    const skipped: string[] = [];
    const candidateIds: string[] = [];
    for (const row of existingRows) {
      if (scopedToAgentIds && !scopedToAgentIds.includes(row.assigned_agent_id)) { outOfScope.push(row.id); continue; }
      if (row.assigned_agent_id === newAgentId) { skipped.push(row.id); continue; }
      candidateIds.push(row.id);
    }
    if (candidateIds.length === 0) return { moved: [], skipped, notFound, outOfScope, closedAttempts: [] };

    // Open follow-ups each candidate will close, counted before the UPDATE
    // below changes them — same count the single-lead path's closedFollowupsLog uses.
    const { rows: closedCountRows } = await client.query<{ lead_id: string; closed: string }>(
      `SELECT lead_id, count(*) AS closed FROM followup_calls WHERE lead_id = ANY($1::uuid[]) AND status <> 'COMPLETED' GROUP BY lead_id`,
      [candidateIds]
    );
    const closedCountByLead = new Map(closedCountRows.map(r => [r.lead_id, Number(r.closed)]));

    const closedAttempts = await closeCallFeedbackOnReassign(client, candidateIds, newAgentId);

    // All SET expressions below see each row's pre-update values (standard
    // Postgres UPDATE semantics), so previous_agent_id/previous_agent_name
    // correctly capture the OLD owner even though assigned_agent_id is
    // overwritten in the very same statement — matches reassign()'s per-row version exactly.
    await client.query(
      `UPDATE leads
       SET previous_agent_id = assigned_agent_id,
           previous_agent_name = (SELECT first_name || COALESCE(' ' || last_name, '') FROM users WHERE id = leads.assigned_agent_id),
           assigned_agent_id = $2, reassigned_at = now(), assigned_at = now(), first_response_at = NULL,
           missed_task_count = 0,
           status_code = CASE WHEN status_code = 'UNASSIGNED' THEN 'NEW_LEAD' ELSE status_code END
       WHERE id = ANY($1::uuid[])`,
      [candidateIds, newAgentId]
    );
    await client.query(
      `UPDATE followup_calls SET status = 'COMPLETED' WHERE lead_id = ANY($1::uuid[]) AND status <> 'COMPLETED'`,
      [candidateIds]
    );
    if (note) {
      await client.query(
        `UPDATE leads SET notes = $1, notes_updated_at = now(), notes_updated_by = $2 WHERE id = ANY($3::uuid[])`,
        [note, actor.userId, candidateIds]
      );
    }

    const logLeadIds: string[] = [];
    const logUserIds: string[] = [];
    const logUserNames: string[] = [];
    const logMessages: string[] = [];
    for (const id of candidateIds) {
      logLeadIds.push(id);
      logUserIds.push(actor.userId);
      logUserNames.push(actor.name);
      logMessages.push(note ? `Reassigned to ${newAgentName}. Note: ${note}` : `Reassigned to ${newAgentName}`);
      const closed = closedCountByLead.get(id) ?? 0;
      if (closed > 0) {
        logLeadIds.push(id);
        logUserIds.push(actor.userId);
        logUserNames.push(actor.name);
        logMessages.push(`${closed} open follow-up${closed === 1 ? "" : "s"} from the previous agent closed on reassignment.`);
      }
    }
    for (const a of closedAttempts) {
      logLeadIds.push(a.leadId);
      logUserIds.push(actor.userId);
      logUserNames.push(actor.name);
      logMessages.push(closedCallFeedbackLog(a.callerName));
    }
    await client.query(
      `INSERT INTO lead_logs (lead_id, user_id, user_name_snapshot, message) SELECT * FROM unnest($1::uuid[], $2::uuid[], $3::text[], $4::text[])`,
      [logLeadIds, logUserIds, logUserNames, logMessages]
    );

    return { moved: candidateIds, skipped, notFound, outOfScope, closedAttempts };
  });
}

/**
 * Before a user is deleted: leads that list them as "Reassigned From" keep
 * their name (previous_agent_name) and drop the link to the soon-deleted
 * user row, so the delete can't fail on it and the history stays readable.
 */
export async function detachPreviousAgent(client: PoolClient, userId: string, userName: string): Promise<void> {
  await client.query(
    `UPDATE leads SET previous_agent_name = COALESCE(previous_agent_name, $2), previous_agent_id = NULL WHERE previous_agent_id = $1`,
    [userId, userName]
  );
}

/**
 * Snapshots the lead and its lead_logs into lead_deletion_archive, then deletes
 * the lead — all in one transaction (withTransaction rolls back on any error,
 * so a failed step leaves both the lead and the archive untouched). Returns
 * false if the lead no longer exists. Errors are rethrown unchanged so the
 * service's FK-violation mapping still applies.
 */
/**
 * Of `ids`, the Data Calling leads that are also in Leads (promoted when
 * Connected + Qualified: no longer "Bulk Upload") — Delete on the Data Calling
 * page only hides these from that list (migration 065).
 */
export async function findDataCallingLeadsInLeads(ids: string[]): Promise<string[]> {
  if (ids.length === 0) return [];
  const { rows } = await query<{ id: string }>(
    `SELECT id FROM leads WHERE id = ANY($1::uuid[]) AND sub_source IS NOT NULL AND source IS DISTINCT FROM 'Bulk Upload'`,
    [ids]
  );
  return rows.map(r => r.id);
}

/** Hides these leads from the Data Calling list (kept in Leads), with a history line each. Returns the ids hidden. */
export async function removeFromDataCalling(ids: string[], actor: { userId: string; name: string }): Promise<string[]> {
  if (ids.length === 0) return [];
  return withTransaction(async (client) => {
    const { rows } = await client.query<{ id: string }>(
      `UPDATE leads SET removed_from_data_calling_at = now()
       WHERE id = ANY($1::uuid[]) AND sub_source IS NOT NULL AND source IS DISTINCT FROM 'Bulk Upload'
         AND removed_from_data_calling_at IS NULL
       RETURNING id`,
      [ids]
    );
    const hidden = rows.map(r => r.id);
    if (hidden.length > 0) {
      await client.query(
        `INSERT INTO lead_logs (lead_id, user_id, user_name_snapshot, message)
         SELECT id, $2, $3, 'Removed from Data Calling — still in Leads' FROM unnest($1::uuid[]) AS id`,
        [hidden, actor.userId, actor.name]
      );
    }
    return hidden;
  });
}

/**
 * Keeps a deleted lead's call days in its archive row (migration 066): its
 * call_attempts go with the lead, and the Data Calling analytics count Calls
 * Made from these [caller, day] pairs. Runs before the lead is deleted.
 */
async function snapshotCallDays(client: PoolClient, archiveIds: string[]): Promise<void> {
  if (archiveIds.length === 0) return;
  await client.query(
    `UPDATE lead_deletion_archive a
     SET call_days_snapshot = s.days
     FROM (
       SELECT ca.lead_id,
              jsonb_agg(DISTINCT jsonb_build_array(ca.caller_user_id::text,
                ((COALESCE(ca.started_at, ca.created_at) AT TIME ZONE $2)::date)::text)) AS days
       FROM call_attempts ca
       WHERE ca.channel = 'CALL'
         AND ca.lead_id IN (SELECT lead_id FROM lead_deletion_archive WHERE id = ANY($1::uuid[]))
       GROUP BY ca.lead_id
     ) s
     WHERE a.id = ANY($1::uuid[]) AND a.lead_id = s.lead_id`,
    [archiveIds, BUSINESS_TIMEZONE]
  );
}

export async function archiveAndRemove(id: string, actor: { userId: string; name: string }): Promise<boolean> {
  return withTransaction(async (client) => {
    const { rows: leadRows } = await client.query<{ lead: unknown }>(
      `SELECT to_jsonb(l) AS lead FROM leads l WHERE l.id = $1 FOR UPDATE`,
      [id]
    );
    if (leadRows.length === 0) return false;

    const { rows: logRows } = await client.query<{ logs: unknown }>(
      `SELECT coalesce(jsonb_agg(to_jsonb(lg) ORDER BY lg.created_at), '[]'::jsonb) AS logs
       FROM lead_logs lg WHERE lg.lead_id = $1`,
      [id]
    );

    // Stringified explicitly: node-pg would turn a JS array param into a Postgres array literal, not JSON.
    const { rows: archived } = await client.query<{ id: string }>(
      `INSERT INTO lead_deletion_archive (lead_id, lead_snapshot, logs_snapshot, deleted_by_user_id, deleted_by_name_snapshot)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING id`,
      [id, JSON.stringify(leadRows[0].lead), JSON.stringify(logRows[0].logs), actor.userId, actor.name]
    );
    await snapshotCallDays(client, archived.map(a => a.id));

    const { rowCount } = await client.query(`DELETE FROM leads WHERE id = $1`, [id]);
    return (rowCount ?? 0) > 0;
  });
}

export interface ArchiveAndRemoveChunkResult {
  deleted: string[];
  notFound: string[];
  blocked: { id: string; reason: string }[];
}

/**
 * Batched version of archiveAndRemove for bulk delete — same archive-then-
 * delete guarantee, but one chunk (not one lead) per transaction and one
 * set-based query per step instead of 4 queries × N leads.
 *
 * A lead with an invoice can't be deleted (FK restrict) — archiveAndRemove
 * catches that per-row via a thrown exception, which a single batched
 * DELETE can't offer (one bad row fails the whole statement). This instead
 * excludes blocked ids from the chunk up front via one query, so the rest
 * of the chunk is unaffected — same per-lead isolation guarantee, just
 * resolved before the delete instead of after.
 */
export async function archiveAndRemoveChunk(ids: string[], actor: { userId: string; name: string }): Promise<ArchiveAndRemoveChunkResult> {
  if (ids.length === 0) return { deleted: [], notFound: [], blocked: [] };

  return withTransaction(async (client) => {
    const { rows: blockedRows } = await client.query<{ lead_id: string }>(
      `SELECT DISTINCT lead_id FROM invoices WHERE lead_id = ANY($1::uuid[])`,
      [ids]
    );
    const blockedIds = new Set(blockedRows.map(r => r.lead_id));
    const blocked = blockedRows.map(r => ({ id: r.lead_id, reason: "Has an associated invoice; delete the invoice first" }));
    const candidateIds = ids.filter(id => !blockedIds.has(id));
    if (candidateIds.length === 0) return { deleted: [], notFound: ids.filter(id => !blockedIds.has(id)), blocked };

    const { rows: leadRows } = await client.query<{ id: string; lead: unknown }>(
      `SELECT l.id, to_jsonb(l) AS lead FROM leads l WHERE l.id = ANY($1::uuid[]) FOR UPDATE`,
      [candidateIds]
    );
    const foundIds = leadRows.map(r => r.id);
    const notFound = candidateIds.filter(id => !foundIds.includes(id));
    if (foundIds.length === 0) return { deleted: [], notFound, blocked };

    const { rows: logRows } = await client.query<{ lead_id: string; logs: unknown }>(
      `SELECT lg.lead_id, coalesce(jsonb_agg(to_jsonb(lg) ORDER BY lg.created_at), '[]'::jsonb) AS logs
       FROM lead_logs lg WHERE lg.lead_id = ANY($1::uuid[]) GROUP BY lg.lead_id`,
      [foundIds]
    );
    const logsByLeadId = new Map(logRows.map(r => [r.lead_id, r.logs]));

    const leadSnapshots = leadRows.map(r => JSON.stringify(r.lead));
    const logSnapshots = leadRows.map(r => JSON.stringify(logsByLeadId.get(r.id) ?? []));
    const deletedByUserIds = leadRows.map(() => actor.userId);
    const deletedByNames = leadRows.map(() => actor.name);

    const { rows: archived } = await client.query<{ id: string }>(
      `INSERT INTO lead_deletion_archive (lead_id, lead_snapshot, logs_snapshot, deleted_by_user_id, deleted_by_name_snapshot)
       SELECT * FROM unnest($1::uuid[], $2::jsonb[], $3::jsonb[], $4::uuid[], $5::text[])
       RETURNING id`,
      [foundIds, leadSnapshots, logSnapshots, deletedByUserIds, deletedByNames]
    );
    await snapshotCallDays(client, archived.map(a => a.id));

    await client.query(`DELETE FROM leads WHERE id = ANY($1::uuid[])`, [foundIds]);

    return { deleted: foundIds, notFound, blocked };
  });
}

export async function setKycVerified(id: string): Promise<boolean> {
  const { rowCount } = await pool.query(`UPDATE leads SET kyc_verified = true WHERE id = $1`, [id]);
  return (rowCount ?? 0) > 0;
}
