// Loads what Data Calling Analytics counts (dataCallingAnalytics.ts), with the
// same people's leads the website used to download for it:
// - live leads: the Leads list's own scope (leads.service scopeForCaller) and
//   rows (an agent and a known status), as the website's full leads download;
// - deleted leads, salesperson history and call days: scoped like the
//   reports/data-calling/deleted-leads, agent-history and call-days lists.

import { query } from "../../db/pool";
import { BUSINESS_TIMEZONE } from "../../utils/businessDate";
import { isViewOnly } from "../../config/viewOnlyAccess";
import { scopeForCaller as leadScopeForCaller } from "../leads/leads.service";
import { callerScopeForCalls } from "../leads/leadScope";
import type { AccessTokenPayload } from "../../utils/tokens";
import { normalizeCallResult, type AnalyticsData, type CallDay, type AnalyticsLead, type AnalyticsViewer } from "./dataCallingAnalytics";

// A day (YYYY-MM-DD) in the business timezone ($1). Snapshot text that isn't a date gives no day.
const DAY = (ts: string) => `to_char((${ts}) AT TIME ZONE $1, 'YYYY-MM-DD')`;
const SNAPSHOT_DAY = (text: string) => `CASE WHEN ${text} ~ '^\\d{4}-\\d{2}-\\d{2}' THEN ${DAY(`(${text})::timestamptz`)} END`;

interface LiveRow {
  id: string; name: string; phone: string | null; source: string | null; sub_source: string; status_code: string;
  call_status: string | null; call_sub_status: string | null; call_status_at: Date | null; status_day: string | null;
  created_day: string; assigned_agent_id: string; agent_name: string;
}
interface DeletedRow {
  id: string; name: string | null; source: string | null; sub_source: string | null; status_code: string | null;
  call_status: string | null; call_sub_status: string | null; call_status_at: string | null; status_day: string | null;
  created_day: string | null; agent_id: string | null; agent_name: string | null;
}

/** Website-style name: first name, then " last name" when there is one. */
const userName = (first: string, last: string | null) => `${first}${last ? ` ${last}` : ""}`;

function leadOf(r: LiveRow | DeletedRow, phone: string, agentId: string | null, agentName: string | null, callStatusAt: string | null, deleted: boolean): AnalyticsLead {
  const createdDay = r.created_day ?? null;
  return {
    id: r.id,
    name: r.name ?? "—",
    phone,
    agentId,
    agentName: agentName || null,
    sub: r.sub_source || r.source || null,
    statusCode: r.status_code ?? "NEW_LEAD",
    ...normalizeCallResult(r.call_status, r.call_sub_status),
    callStatusAt,
    createdDay,
    resultDay: callStatusAt ? r.status_day : createdDay,
    deleted
  };
}

type Loaded = { data: AnalyticsData; viewer: AnalyticsViewer };

// Requests from one person arriving together (the tab's numbers and an open
// list, after the same live update) share one load. Nothing is kept after it.
const loading = new Map<string, Promise<Loaded>>();

export function loadAnalyticsData(caller: AccessTokenPayload): Promise<Loaded> {
  const key = JSON.stringify([caller.sub, caller.role, caller.department, caller.roleType]);
  const running = loading.get(key);
  if (running) return running;
  const load = loadFresh(caller).finally(() => loading.delete(key));
  loading.set(key, load);
  return load;
}

async function loadFresh(caller: AccessTokenPayload): Promise<Loaded> {
  const [leadScope, callScope] = await Promise.all([leadScopeForCaller(caller), callerScopeForCalls(caller)]);
  const withScope = (params: unknown[], scope: string[] | null | undefined, sql: (p: string) => string) =>
    scope ? sql(`$${params.push(scope)}::uuid[]`) : "";

  const liveParams: unknown[] = [BUSINESS_TIMEZONE];
  const liveScope = withScope(liveParams, leadScope, p => `AND l.assigned_agent_id = ANY(${p})`);
  // Data Calling leads, and leads taken off Data Calling that the Leads page lists
  // (not a bulk upload; revived, or Connected + Qualified).
  const live = () => query<LiveRow>(
    `SELECT l.id, l.name, l.phone, l.source, l.sub_source, l.status_code, l.call_status, l.call_sub_status,
            l.call_status_at, ${DAY("l.call_status_at")} AS status_day, ${DAY("l.created_at")} AS created_day,
            l.assigned_agent_id, u.first_name || COALESCE(' ' || u.last_name, '') AS agent_name
     FROM leads l
     JOIN users u ON u.id = l.assigned_agent_id
     JOIN lead_statuses ls ON ls.code = l.status_code
     WHERE l.sub_source IS NOT NULL AND l.sub_source <> ''
       AND (l.removed_from_data_calling_at IS NULL OR (COALESCE(l.source, '') <> 'Bulk Upload'
            AND (l.revived_at IS NOT NULL OR (l.call_status = 'Connected' AND l.call_sub_status = 'Qualified'))))
       ${liveScope}
     ORDER BY (l.removed_from_data_calling_at IS NOT NULL), l.assigned_at DESC NULLS LAST, l.id`,
    liveParams
  );

  const deletedParams: unknown[] = [BUSINESS_TIMEZONE];
  const deletedScope = withScope(deletedParams, callScope, p => `AND (a.lead_snapshot->>'assigned_agent_id')::uuid = ANY(${p})`);
  const deleted = () => query<DeletedRow>(
    `SELECT a.lead_id::text AS id, a.lead_snapshot->>'name' AS name, a.lead_snapshot->>'source' AS source,
            a.lead_snapshot->>'sub_source' AS sub_source, a.lead_snapshot->>'status_code' AS status_code,
            a.lead_snapshot->>'call_status' AS call_status, a.lead_snapshot->>'call_sub_status' AS call_sub_status,
            NULLIF(a.lead_snapshot->>'call_status_at', '') AS call_status_at,
            ${SNAPSHOT_DAY("NULLIF(a.lead_snapshot->>'call_status_at', '')")} AS status_day,
            ${SNAPSHOT_DAY("a.lead_snapshot->>'created_at'")} AS created_day,
            a.lead_snapshot->>'assigned_agent_id' AS agent_id,
            NULLIF(TRIM(u.first_name || COALESCE(' ' || u.last_name, '')), '') AS agent_name
     FROM lead_deletion_archive a
     LEFT JOIN users u ON u.id = (a.lead_snapshot->>'assigned_agent_id')::uuid
     WHERE a.restored_at IS NULL AND a.lead_snapshot->>'sub_source' IS NOT NULL ${deletedScope}
     ORDER BY a.deleted_at DESC, a.lead_id`,
    deletedParams
  );

  const historyParams: unknown[] = [BUSINESS_TIMEZONE];
  const historyScope = withScope(historyParams, callScope, p => `AND agent_id = ANY(${p})`);
  const assignments = () => query<{ lead_id: string; agent_id: string; day: string | null }>(
    `SELECT lead_id::text, agent_id::text, ${DAY("min(assigned_at)")} AS day
     FROM dc_assignment_history WHERE TRUE ${historyScope}
     GROUP BY lead_id, agent_id ORDER BY lead_id, agent_id`,
    historyParams
  );
  const results = () => query<{ lead_id: string; agent_id: string; call_status: string | null; call_sub_status: string | null; call_status_at: Date | null; status_day: string | null; status_code: string | null }>(
    `SELECT lead_id::text, agent_id::text, call_status, call_sub_status, call_status_at,
            ${DAY("call_status_at")} AS status_day, status_code
     FROM dc_agent_results WHERE call_status IS NOT NULL ${historyScope}
     ORDER BY lead_id, agent_id`,
    historyParams
  );

  // Call days: the reports/data-calling/call-days list. Its UNION is done below
  // (the database's own UNION here is slow: it misjudges the archive's size).
  const callParams: unknown[] = [BUSINESS_TIMEZONE];
  const callScopeSql = withScope(callParams, callScope, p => `AND ca.caller_user_id = ANY(${p})`);
  const archivedCallScopeSql = withScope(callParams, callScope, p => `AND (d->>0)::uuid = ANY(${p})`);
  const callDays = () => query<{ lead_id: string; caller_user_id: string; day: string }>(
    `SELECT DISTINCT ca.lead_id::text AS lead_id, ca.caller_user_id::text AS caller_user_id,
            (COALESCE(ca.started_at, ca.created_at) AT TIME ZONE $1)::date::text AS day
     FROM call_attempts ca
     JOIN leads l ON l.id = ca.lead_id
     WHERE ca.channel = 'CALL' AND l.sub_source IS NOT NULL ${callScopeSql}
     UNION ALL
     SELECT a.lead_id::text, d->>0, d->>1
     FROM lead_deletion_archive a, jsonb_array_elements(a.call_days_snapshot) d
     WHERE a.restored_at IS NULL AND a.lead_snapshot->>'sub_source' IS NOT NULL ${archivedCallScopeSql}`,
    callParams
  );

  // The website's user list: active users only.
  const users = () => query<{ id: string; first_name: string; last_name: string | null; manager_id: string | null }>(
    `SELECT id, first_name, last_name, manager_id FROM users WHERE status = 'ACTIVE'`
  );

  // Three at a time, so one person's load never holds most of the database connections.
  const [liveR, deletedR, callDaysR] = await Promise.all([live(), deleted(), callDays()]);
  const [assignmentsR, resultsR, usersR] = await Promise.all([assignments(), results(), users()]);
  const leads: AnalyticsLead[] = [
    ...liveR.rows.map(r => leadOf(r, r.phone ?? "", r.assigned_agent_id, r.agent_name, r.call_status_at?.toISOString() ?? null, false)),
    ...deletedR.rows.map(r => leadOf(r, "", r.agent_id, r.agent_name, r.call_status_at, true))
  ];
  const userNameById = new Map(usersR.rows.map(u => [u.id, userName(u.first_name, u.last_name)]));
  const self = usersR.rows.find(u => u.id === caller.sub);
  return {
    data: {
      leads,
      callDays: [...new Map(callDaysR.rows.map(r => [`${r.lead_id}|${r.caller_user_id}|${r.day}`, [r.lead_id, r.caller_user_id, r.day] as CallDay])).values()],
      assignments: assignmentsR.rows.map(r => ({ leadId: r.lead_id, agentId: r.agent_id, day: r.day })),
      results: resultsR.rows.map(r => ({
        leadId: r.lead_id, agentId: r.agent_id, callStatus: r.call_status, callSubStatus: r.call_sub_status,
        callStatusAt: r.call_status_at?.toISOString() ?? null, statusDay: r.status_day, statusCode: r.status_code
      })),
      userNameById
    },
    viewer: {
      isAdmin: caller.role === "ADMIN" || isViewOnly(caller),
      name: self ? userName(self.first_name, self.last_name) : "",
      teamNames: new Set(usersR.rows.filter(u => u.manager_id === caller.sub).map(u => userName(u.first_name, u.last_name)))
    }
  };
}
