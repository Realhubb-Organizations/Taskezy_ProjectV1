import { query } from "../../db/pool";
import { BUSINESS_TIMEZONE } from "../../utils/businessDate";
import { AccessTokenPayload } from "../../utils/tokens";
import { buildLeadWhereClause, LeadFilterConditions } from "./leads.repository";
import { hiddenHistoryPrefix } from "./leads.handover";
import { scopeForCaller } from "./leads.service";
import type { LEAD_PAGE_COUNT_PARTS } from "./leads.schema";

/**
 * GET /leads/page-counts: the few numbers the website used to count from its
 * full lead download (Settings' Lead Source Breakdown, Connected Apps' Meta
 * numbers, Properties' Meta/Google icons, Leads' RNR Analysis, the CRM
 * Dashboard task chart's names). Counted over exactly the leads that download
 * held on the Leads page: the caller's own scope (scopeForCaller), the same
 * Leads-page rule (ON_LEADS_PAGE_SQL) and the list's joins. Raw source and
 * campaign text is returned as is: the website keeps its own labelling.
 */
export type LeadPageCountsPart = (typeof LEAD_PAGE_COUNT_PARTS)[number];

// The lead's source, else its campaign (the website's `source || campaign`).
const LABEL_SQL = `COALESCE(NULLIF(l.source, ''), NULLIF(l.campaign, ''))`;

function leadsOnLeadsPage(filter: LeadFilterConditions, extraJoins = "") {
  const { whereClause, params } = buildLeadWhereClause({ ...filter, excludeBulkUpload: true });
  return {
    from: `FROM leads l
      JOIN users u ON u.id = l.assigned_agent_id
      JOIN lead_statuses ls ON ls.code = l.status_code
      ${extraJoins}
      ${whereClause}`,
    and: whereClause ? "AND" : "WHERE",
    params
  };
}

async function sources(scope: string[] | undefined) {
  const { from, params } = leadsOnLeadsPage({ scopedToAgentIds: scope });
  // first: where the label first shows in the lead list's order, for equal counts.
  const { rows } = await query<{ label: string | null; count: number; first: number }>(
    `SELECT label, count(*)::int AS count, min(pos)::int AS first
     FROM (SELECT ${LABEL_SQL} AS label, row_number() OVER (ORDER BY l.assigned_at DESC NULLS LAST, l.id) AS pos ${from}) s
     GROUP BY label`,
    params
  );
  return rows;
}

async function meta(scope: string[] | undefined) {
  const q = leadsOnLeadsPage({ scopedToAgentIds: scope });
  const { rows: pages } = await query<{ page: string; last30: number; lastLeadAt: string }>(
    `SELECT l.meta_page_name AS page,
            count(*) FILTER (WHERE l.created_at >= now() - interval '30 days')::int AS last30,
            max(l.created_at) AS "lastLeadAt"
     ${q.from} ${q.and} l.meta_page_name IS NOT NULL
     GROUP BY 1`,
    q.params
  );
  const tz = `$${q.params.length + 1}`;
  const { rows: days } = await query<{ day: string; count: number }>(
    `SELECT to_char(l.created_at AT TIME ZONE ${tz}, 'YYYY-MM-DD') AS day, count(*)::int AS count
     ${q.from} ${q.and} (l.meta_page_name IS NOT NULL OR l.source = 'Meta Ads')
     GROUP BY 1`,
    [...q.params, BUSINESS_TIMEZONE]
  );
  return { pages, days };
}

async function properties(scope: string[] | undefined) {
  const property = `COALESCE(NULLIF(p.name, ''), NULLIF(dcp.name, ''))`;
  const q = leadsOnLeadsPage(
    { scopedToAgentIds: scope },
    `LEFT JOIN properties p ON p.id = l.property_id
     LEFT JOIN properties dcp ON dcp.id = l.data_calling_property_id`
  );
  // In the lead list's order (the icons' hover text names them in that order).
  const { rows } = await query<{ property: string; label: string }>(
    `SELECT property, label FROM (
       SELECT ${property} AS property, ${LABEL_SQL} AS label, row_number() OVER (ORDER BY l.assigned_at DESC NULLS LAST, l.id) AS pos
       ${q.from} ${q.and} ${property} IS NOT NULL AND ${LABEL_SQL} IS NOT NULL) s
     GROUP BY property, label
     ORDER BY min(pos)`,
    q.params
  );
  return rows;
}

// activeHoldersOnly: a Manager's RNR Analysis has always counted only leads
// held by active people (the page matched its team by the active users list),
// not those still held by a deactivated team member.
async function rnr(scope: string[] | undefined, search: string | undefined, hidePrefix: string | null, activeHoldersOnly: boolean) {
  const q = leadsOnLeadsPage({ scopedToAgentIds: scope, statusCodes: ["RNR"], search: search || undefined, searchIn: "name" });
  const prefix = `$${q.params.length + 1}::text`;
  // Each lead's latest history entry this person can see, else when it came in.
  const { rows } = await query<{ total: number; latestAt: string | null }>(
    `SELECT count(*)::int AS total,
            max(COALESCE((SELECT max(ll.created_at) FROM lead_logs ll
                          WHERE ll.lead_id = l.id AND (${prefix} IS NULL OR left(ll.message, char_length(${prefix})) <> ${prefix})),
                         l.created_at)) AS "latestAt"
     ${q.from} ${activeHoldersOnly ? `${q.and} u.status = 'ACTIVE'` : ""}`,
    [...q.params, hidePrefix]
  );
  return rows[0];
}

async function agents(scope: string[] | undefined) {
  const q = leadsOnLeadsPage({ scopedToAgentIds: scope });
  const { rows } = await query<{ name: string | null }>(
    `SELECT DISTINCT u.first_name || COALESCE(' ' || u.last_name, '') AS name ${q.from}`,
    q.params
  );
  return rows.map(r => r.name).filter((n): n is string => !!n);
}

export async function getLeadPageCounts(caller: AccessTokenPayload, part: LeadPageCountsPart, search?: string) {
  const scope = await scopeForCaller(caller);
  switch (part) {
    case "sources": return sources(scope);
    case "meta": return meta(scope);
    case "properties": return properties(scope);
    case "rnr": return rnr(scope, search, hiddenHistoryPrefix(caller), !!scope && caller.roleType === "MANAGER");
    case "agents": return agents(scope);
  }
}
