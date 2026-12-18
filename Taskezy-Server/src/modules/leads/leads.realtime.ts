import { query } from "../../db/pool";
import { logger } from "../../utils/logger";
import { connectedUserIds, publishToAll, publishToUser } from "../../utils/sseHub";
import { broadcastDataChanged, sendDataChangedTo, type DataTopic } from "../../utils/dataChanged";
import { pickLeadAudience, type LeadAudiencePerson } from "./leadScope";

const LEAD_TOPICS: DataTopic[] = ["leads", "tasks"];

export interface LeadChangeOptions {
  /** Agents to tell besides each lead's current one, e.g. the agent it was just taken from. */
  alsoTell?: (string | null | undefined)[];
  /** Areas that changed. Default: leads and tasks. */
  topics?: DataTopic[];
  /** Send `leads-changed` { leadId } so apps patch that lead in their full list. Default true. */
  patchLeads?: boolean;
}

/** One lead changed: only the people who can see it are told (leadScope.ts). */
export function broadcastLeadChanged(leadId: string, options: LeadChangeOptions = {}): void {
  broadcastLeadsChanged([leadId], options);
}

/**
 * These leads changed: only the people who can see them are told. If the
 * lookup fails or a lead is gone (deleted), everyone is told, as before —
 * a mistake can cost an extra refresh, never a missed one.
 */
export function broadcastLeadsChanged(leadIds: string[], options: LeadChangeOptions = {}): void {
  const ids = [...new Set(leadIds)];
  if (ids.length === 0) return;
  const topics = options.topics ?? LEAD_TOPICS;
  const patchLeads = options.patchLeads ?? true;
  const alsoTell = (options.alsoTell ?? []).filter((id): id is string => !!id);
  tellAudience(ids, alsoTell, topics, patchLeads).catch(err => {
    logger.warn({ err, leadCount: ids.length }, "Could not work out who sees the changed leads; telling everyone");
    tellEveryone(ids, topics, patchLeads);
  });
}

async function tellAudience(ids: string[], alsoTell: string[], topics: DataTopic[], patchLeads: boolean): Promise<void> {
  const online = connectedUserIds();
  if (online.length === 0) return;
  const { rows: leads } = await query<{ id: string; assigned_agent_id: string | null }>(
    `SELECT id, assigned_agent_id FROM leads WHERE id = ANY($1::uuid[])`,
    [ids]
  );
  const agentOfLead = new Map(leads.map(l => [l.id, l.assigned_agent_id]));
  const agentIds = [...leads.map(l => l.assigned_agent_id), ...alsoTell].filter((id): id is string => !!id);
  const { rows: people } = await query<LeadAudiencePerson>(
    `SELECT id, role, role_type, department, manager_id FROM users WHERE id = ANY($1::uuid[])`,
    [[...new Set([...online, ...agentIds])]]
  );
  // Who is online now, not before the lookups: someone who connected meanwhile
  // is unknown to `people` and so is told, to be safe.
  const audience = pickLeadAudience(ids, agentOfLead, alsoTell, new Map(people.map(p => [p.id, p])), connectedUserIds());
  if (!audience) {
    tellEveryone(ids, topics, patchLeads);
    return;
  }
  audience.forEach((leadIdsForUser, userId) => {
    if (patchLeads) leadIdsForUser.forEach(leadId => publishToUser(userId, "leads-changed", { leadId }));
    sendDataChangedTo([userId], ...topics);
  });
}

function tellEveryone(ids: string[], topics: DataTopic[], patchLeads: boolean): void {
  if (patchLeads) ids.forEach(leadId => publishToAll("leads-changed", { leadId }));
  broadcastDataChanged(...topics);
}

/** Many leads changed at once (bulk import) — clients reload their lead list once instead of per lead. Everyone is told. */
export function broadcastManyLeadsChanged(): void {
  publishToAll("leads-changed", { bulk: true });
  broadcastDataChanged("leads", "tasks");
}
