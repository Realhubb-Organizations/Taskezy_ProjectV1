// Organization and Team Activity pages — the same endpoints the website's
// dashboard/organization and dashboard/team-activity pages read.
import { apiGetLeadStats, apiGetPresence, apiListUsers } from "./api";
import type { ApiPresenceRow } from "./api";
import { apiListPropertiesPage } from "./apiProperties";

export type { ApiPresenceRow };
export { apiGetPresence };

/** Website: useApp().users.length — the GET /api/v1/users directory. */
export function apiCountUsers(): Promise<number> {
  return apiListUsers().then(rows => rows.length);
}

/** Website: apiGetLeadStats().totalLeads ("Active Leads"). */
export function apiCountLeads(): Promise<number> {
  return apiGetLeadStats().then(s => s.totalLeads);
}

/**
 * Website: useApp().properties.length — it pages through GET /api/v1/properties.
 * Same endpoint and query; one row is enough to read the server's total.
 */
export function apiCountProperties(): Promise<number> {
  return apiListPropertiesPage(1, 1).then(r => r.totalCount);
}
