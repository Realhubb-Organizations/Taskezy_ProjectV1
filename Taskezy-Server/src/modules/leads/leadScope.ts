import { isViewOnly } from "../../config/viewOnlyAccess";
import { findDirectReportIds } from "../users/users.repository";
import type { AccessTokenPayload } from "../../utils/tokens";

/**
 * Whose calls count for this person in Data Calling's call numbers (Calls
 * Made, call days): everyone (null) for anyone but a sales agent or HR's
 * view-only access, a manager's team, otherwise their own.
 */
export async function callerScopeForCalls(caller: AccessTokenPayload): Promise<string[] | null> {
  if (caller.role !== "AGENT" || isViewOnly(caller)) return null;
  if (caller.roleType === "MANAGER") return [caller.sub, ...(await findDirectReportIds(caller.sub))];
  return [caller.sub];
}

/**
 * Sees every lead, with no team limit: Admin, Finance, Marketing and HR, and
 * any agent who isn't a Sales member or manager. Everyone else sees their own
 * leads, and a manager also their direct reports' (scopeForCaller in
 * leads.service.ts, which uses this, so the two can never disagree).
 */
export function seesAllLeads(user: { role: string; department: string | null; roleType?: string | null; role_type?: string | null }): boolean {
  if (user.role !== "AGENT" || isViewOnly(user)) return true;
  const roleType = user.roleType ?? user.role_type ?? null;
  return roleType !== "MEMBER" && roleType !== "MANAGER";
}

export interface LeadAudiencePerson {
  id: string;
  role: string;
  role_type: string | null;
  department: string | null;
  manager_id: string | null;
}

/**
 * Who, of the people online, may see each changed lead: its agent, that
 * agent's manager, the agents in `alsoTell` (e.g. the one it was just taken
 * from) and their managers, and everyone who sees all leads. Returns each
 * person's leads, or null when a lead can't be found any more (deleted): then
 * everyone must be told. Someone online that `people` doesn't know is told too.
 */
export function pickLeadAudience(
  leadIds: string[],
  agentOfLead: Map<string, string | null>,
  alsoTell: string[],
  people: Map<string, LeadAudiencePerson>,
  online: string[]
): Map<string, string[]> | null {
  if (leadIds.some(id => !agentOfLead.has(id))) return null;
  const onlineSet = new Set(online);
  const seeAll = online.filter(id => {
    const p = people.get(id);
    return !p || seesAllLeads(p);
  });
  const audience = new Map<string, string[]>();
  const tell = (userId: string | null | undefined, leadId: string) => {
    if (!userId || !onlineSet.has(userId)) return;
    const leads = audience.get(userId) ?? [];
    if (!leads.includes(leadId)) audience.set(userId, [...leads, leadId]);
  };
  for (const leadId of leadIds) {
    for (const agentId of [agentOfLead.get(leadId), ...alsoTell]) {
      tell(agentId, leadId);
      if (agentId) tell(people.get(agentId)?.manager_id, leadId);
    }
    seeAll.forEach(userId => tell(userId, leadId));
  }
  return audience;
}
