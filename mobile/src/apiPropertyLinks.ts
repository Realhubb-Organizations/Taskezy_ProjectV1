// Admin property links — same endpoints and bodies as the website's
// lib/apiClient.ts, used by components/properties/MetaCampaignLinker,
// GoogleCampaignLinker, SheetSourceLinker, RefreshCampaignsButton and
// WaitingLeadsPanel, plus the Properties table's Campaigns column.
import { request } from "./api";
import { apiListAllLeadRows, clearLeadRowsCache } from "./apiDataCalling";
import { isQualifiedCall, normalizeCallResult } from "./dataCalling";

export type LinkKind = "meta" | "google" | "sheet";

const linkPath: Record<LinkKind, string> = { meta: "meta-campaigns", google: "google-campaigns", sheet: "sheet-sources" };
const suggestionPath: Record<LinkKind, string> = {
  meta: "meta-campaign-suggestions",
  google: "google-campaign-suggestions",
  sheet: "sheet-source-suggestions"
};

/** GET /properties/:id/meta-campaigns | google-campaigns | sheet-sources */
export function apiGetPropertyLinks(kind: LinkKind, propertyId: string): Promise<string[]> {
  return request<string[]>(`/api/v1/properties/${propertyId}/${linkPath[kind]}`);
}

/** GET /properties/meta-campaign-suggestions | google-campaign-suggestions | sheet-source-suggestions */
export function apiGetLinkSuggestions(kind: LinkKind): Promise<string[]> {
  return request<string[]>(`/api/v1/properties/${suggestionPath[kind]}`);
}

/** PUT — body { campaignNames } for Meta / Google, { sheetSourceNames } for sheets. */
export function apiSetPropertyLinks(kind: LinkKind, propertyId: string, names: string[]): Promise<string[]> {
  const body = kind === "sheet" ? { sheetSourceNames: names } : { campaignNames: names };
  return request<string[]>(`/api/v1/properties/${propertyId}/${linkPath[kind]}`, { method: "PUT", body: JSON.stringify(body) });
}

export type CampaignListRefreshResult =
  | { refreshed: true; meta: number; google: number }
  | { refreshed: false; reason: "in-progress" | "cooldown" };

export function apiRefreshCampaignLists(): Promise<CampaignListRefreshResult> {
  return request<CampaignListRefreshResult>("/api/v1/properties/campaigns/refresh", { method: "POST" });
}

export interface ApiWaitingLead {
  id: string;
  name: string;
  phone: string;
  campaign: string | null;
  created_at: string;
  from_sheet: boolean;
  held_by: string;
}

export function apiGetLeadsWaitingForProperty(propertyId: string): Promise<{ leads: ApiWaitingLead[]; canAssign: boolean }> {
  return request<{ leads: ApiWaitingLead[]; canAssign: boolean }>(`/api/v1/properties/${propertyId}/waiting-leads`);
}

export function apiAssignLeadsWaitingForProperty(propertyId: string, leadIds: string[]): Promise<{ assigned: number; skipped: number }> {
  return request<{ assigned: number; skipped: number }>(`/api/v1/properties/${propertyId}/waiting-leads/assign`, {
    method: "POST",
    body: JSON.stringify({ leadIds })
  });
}

export function apiAutoAssignLeadsWaitingForProperty(propertyId: string): Promise<{ assigned: number; skipped: number; noTeam: boolean }> {
  return request<{ assigned: number; skipped: number; noTeam: boolean }>(`/api/v1/properties/${propertyId}/waiting-leads/auto-assign`, {
    method: "POST"
  });
}

// ---------- Campaigns column (website propertySourcePlatforms) ----------
// Which ad platform(s) actually sent leads for each property, read from the
// leads themselves (matched by property name), like the website — which
// works from the lead list it already holds. The phone has no such list, so
// it loads it once (Admin only) and keeps it for a few minutes — dropped
// early by pull-to-refresh or a property change.

export type AdPlatform = "Meta" | "Google";

// Website ContactIcons.tsx platformFromText (Meta / Google only here).
function platformFromText(text: string | null | undefined): AdPlatform | null {
  if (!text) return null;
  if (/meta|facebook|instagram/i.test(text)) return "Meta";
  if (/google/i.test(text)) return "Google";
  return null;
}

let cache: { at: number; map: Map<string, AdPlatform[]> } | null = null;
let inFlight: Promise<Map<string, AdPlatform[]>> | null = null;
const CACHE_MS = 5 * 60 * 1000;
// Bumped on sign-out, so a load still on its way for the old user isn't kept.
let cacheGeneration = 0;

/** Sign-out / session ended: forget the old user's list completely. */
export function resetPropertyPlatformsForSignOut() {
  cacheGeneration++;
  cache = null;
  inFlight = null;
}

/** Forget the kept list (pull-to-refresh / a live change), so the next load reads the leads again. */
export function clearPropertyPlatformsCache() {
  cache = null;
  clearLeadRowsCache();
}

/** property name → ["Meta", "Google"] (only those with leads). */
export function loadPropertyPlatforms(force = false): Promise<Map<string, AdPlatform[]>> {
  if (!force && cache && Date.now() - cache.at < CACHE_MS) return Promise.resolve(cache.map);
  if (inFlight) return inFlight;
  const generation = cacheGeneration;
  const p = apiListAllLeadRows({ force })
    .then(rows => {
      const sets = new Map<string, Set<AdPlatform>>();
      for (const l of rows) {
        // Website `leads` (AppContext): not Bulk Upload, and a Data Calling
        // lead only once Connected + Qualified or revived.
        const revived = !!(l as { revived_at?: string | null }).revived_at;
        if (l.source === "Bulk Upload") continue;
        if (l.sub_source && !revived && !isQualifiedCall(normalizeCallResult(l.call_status, l.call_sub_status))) continue;
        const property = l.property_name || l.data_calling_property_name;
        if (!property) continue;
        const platform = platformFromText(l.source || l.campaign);
        if (!platform) continue;
        if (!sets.has(property)) sets.set(property, new Set());
        sets.get(property)!.add(platform);
      }
      const map = new Map<string, AdPlatform[]>();
      sets.forEach((s, k) => map.set(k, (["Meta", "Google"] as AdPlatform[]).filter(x => s.has(x))));
      if (generation === cacheGeneration) cache = { at: Date.now(), map };
      return map;
    })
    .finally(() => { if (inFlight === p) inFlight = null; });
  inFlight = p;
  return p;
}
