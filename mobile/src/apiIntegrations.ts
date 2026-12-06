// Settings → Connected Apps calls — the same endpoints as the website's
// apiClient.ts (Meta connect / disconnect / Page states / Sync). Admin only.
import { request } from "./api";
import { apiListAllLeadRows } from "./apiDataCalling";
import { isQualifiedCall, normalizeCallResult } from "./dataCalling";

/** connected = working; connection_lost = Meta no longer accepts it; ready = a saved login manages it but it isn't connected; disconnected = an admin turned it off. */
export type ApiMetaPageState = "connected" | "connection_lost" | "ready" | "disconnected";

export interface ApiMetaPageStatus {
  pageId: string;
  name: string;
  state: ApiMetaPageState;
  managedBy: string[];
  canSync: boolean;
}

export interface ApiMetaPageStatuses {
  pages: ApiMetaPageStatus[];
  lastSyncedAt: string | null;
  loginErrors: number;
}

export interface ApiMetaSyncResult {
  connected: string[];
  failed: string[];
  adAccountsAdded: number;
  loginErrors: number;
}

// Both ask Meta about every Page, so they get the website's longer wait.
const META_PAGE_SYNC_TIMEOUT_MS = 120_000;

export function apiGetMetaPageStatuses(): Promise<ApiMetaPageStatuses> {
  return request<ApiMetaPageStatuses>("/api/v1/meta/pages", { timeoutMs: META_PAGE_SYNC_TIMEOUT_MS });
}

/** No pageIds = Sync now; with pageIds = connect/reconnect just those. */
export function apiSyncMetaPages(pageIds?: string[]): Promise<ApiMetaSyncResult> {
  return request<ApiMetaSyncResult>("/api/v1/meta/pages/sync", {
    method: "POST",
    body: JSON.stringify(pageIds ? { pageIds } : {}),
    timeoutMs: META_PAGE_SYNC_TIMEOUT_MS
  });
}

/** The Facebook sign-in address; the caller opens it in the browser. */
export function apiGetMetaConnectUrl(): Promise<{ url: string }> {
  return request<{ url: string }>("/api/v1/meta/connect");
}

export function apiDisconnectMeta(connectionId: string): Promise<{ disconnected: boolean }> {
  return request<{ disconnected: boolean }>(`/api/v1/meta/connections/${connectionId}`, { method: "DELETE" });
}

const listNames = (names: string[]) => `${names.slice(0, 5).join(", ")}${names.length > 5 ? ` and ${names.length - 5} more` : ""}`;
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** Website MetaPageSync describeSyncResult — same wording. */
export function describeSyncResult(r: ApiMetaSyncResult): { kind: "success" | "error"; text: string } {
  const parts: string[] = [];
  if (r.connected.length) parts.push(`Connected ${plural(r.connected.length, "Page")}: ${listNames(r.connected)}.`);
  if (r.adAccountsAdded) parts.push(`Added ${plural(r.adAccountsAdded, "new ad account")}.`);
  if (r.failed.length) {
    parts.push(`Couldn't connect: ${listNames(r.failed)}. This usually means the Facebook account needs full access to ${r.failed.length === 1 ? "that Page" : "those Pages"}.`);
  }
  if (r.loginErrors) {
    parts.push(`${plural(r.loginErrors, "saved Facebook login")} couldn't be read (often an expired login), so some Pages may be missing. Use "Connect Another Page" to sign in again.`);
  }
  if (!parts.length) parts.push("Everything the saved Facebook logins manage is already connected.");
  return { kind: r.failed.length || r.loginErrors ? "error" : "success", text: parts.join(" ") };
}

export const loginErrorsText = (n: number) => `${plural(n, "saved Facebook login")} couldn't be read, so some Pages may be missing here.`;

// ---------- Meta / Google "View Details" numbers ----------
// The website works these out from the full lead list and ad-spend list it
// already holds (AppContext: apiListAllLeads + apiListAdSpend). The phone
// loads the same two lists, only when a details view opens.

/** The fields of GET /meta/connections the website's details page also reads (the server already sends them). */
export interface ApiMetaConnectionInfo {
  connected_by?: string | null;
  ad_account_id?: string | null;
}

/** Just what the Meta details numbers need from each lead (keeps memory small). */
export interface MetaLeadFact {
  pageName: string | null;
  source: string | null;
  createdAt: string | null;
}

/**
 * Every lead, paged through /api/v1/leads at the server's max page size (website apiListAllLeads),
 * kept to the website's `leads` list (AppContext) like Settings → Lead Sources: not Bulk Upload,
 * and a Data Calling lead only once revived or Connected + Qualified.
 */
export async function apiListMetaLeadFacts(): Promise<MetaLeadFact[]> {
  const rows = await apiListAllLeadRows();
  return rows
    .filter(r =>
      r.source !== "Bulk Upload" &&
      (!r.sub_source || !!(r as { revived_at?: string | null }).revived_at || isQualifiedCall(normalizeCallResult(r.call_status, r.call_sub_status))))
    .map(r => ({ pageName: r.meta_page_name || null, source: r.source || null, createdAt: r.created_at || null }));
}

/** GET /api/v1/ad-spend — the same rows the website's "Spend Synced" adds up. */
export { apiListAdSpend } from "./apiCampaigns";
